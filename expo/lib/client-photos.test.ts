import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
const STUDIO_JS_PATH = path.join(REPO_ROOT, "assets", "studio.js");
const FORWARD_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261227190100_harden_client_photos_storage.sql",
);
const OLD_MIGRATION_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261227_harden_client_photos_storage.sql",
);
const UNDO_SQL_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "rollbacks",
  "20261227190101_undo_harden_client_photos_storage.sql",
);
const UNDO_IN_MIGRATIONS_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261227190101_undo_harden_client_photos_storage.sql",
);

const SYNTHETIC_USER_ID = "00000000-0000-0000-0000-000000000001";
const SYNTHETIC_CLIENT_EMAIL = "client@example.com";

type FakeElement = {
  tagName: string;
  className: string;
  classList: {
    items: Set<string>;
    add: (cls: string) => void;
    contains: (cls: string) => boolean;
  };
  style: { cssText: string };
  src: string;
  alt: string;
  type: string;
  value: string;
  disabled: boolean;
  textContent: string;
  innerHTML: string;
  files?: Array<{ name: string; type: string; size: number }>;
  children: FakeElement[];
  listeners: Record<string, Array<(ev: { preventDefault: () => void }) => Promise<void> | void>>;
  onclick?: () => Promise<void> | void;
  append: (...nodes: FakeElement[]) => void;
  replaceChildren: (...nodes: FakeElement[]) => void;
  addEventListener: (event: string, fn: (ev: { preventDefault: () => void }) => Promise<void> | void) => void;
};

function makeElement(tagName: string): FakeElement {
  const items = new Set<string>();
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    className: "",
    classList: {
      items,
      add: (cls: string) => items.add(cls),
      contains: (cls: string) => items.has(cls),
    },
    style: { cssText: "" },
    src: "",
    alt: "",
    type: "",
    value: "",
    disabled: false,
    textContent: "",
    innerHTML: "",
    children: [],
    listeners: {},
    append(...nodes: FakeElement[]) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes: FakeElement[]) {
      this.children = [...nodes];
    },
    addEventListener(event, fn) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(fn);
    },
  };
  return el;
}

function extractFunctionSource(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start === -1) throw new Error(`Could not find signature: ${signature}`);
  const braceStart = source.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated block for signature: ${signature}`);
}

function extractPhotoSubmitHandler(source: string): string {
  const marker = "$('#client-photo-form')?.addEventListener('submit', async e => {";
  const start = source.indexOf(marker);
  if (start === -1) throw new Error("Could not find #client-photo-form submit handler");
  const braceStart = source.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        const closeParen = source.indexOf(");", i);
        return source.slice(start, closeParen + 2);
      }
    }
  }
  throw new Error("Unterminated #client-photo-form submit handler");
}

function createStudioPhotoHarness(options: {
  clientPhotoRows?: Array<Record<string, unknown>>;
  signedUrlImpl?: (storagePath: string, expiresIn: number) => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
  uploadImpl?: (storagePath: string, file: unknown, opts: unknown) => Promise<{ error: { message: string } | null }>;
  insertImpl?: (payload: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
}) {
  const source = readFileSync(STUDIO_JS_PATH, "utf8");
  const elements: Record<string, FakeElement> = {
    "#client-photo-grid": makeElement("div"),
    "#admin-client-photos-list": makeElement("div"),
    "#admin-client-photos-status": makeElement("p"),
    "#client-photo-form": makeElement("form"),
    "#client-upload-status": makeElement("p"),
    "#client-photo-file": makeElement("input"),
    "#client-photo-cat": makeElement("select"),
    "#client-photo-cap": makeElement("input"),
  };
  elements["#client-photo-cat"].value = "consultation";

  const calls = {
    signedUrls: [] as Array<{ bucket: string; path: string; expiresIn: number }>,
    publicUrlCalls: [] as Array<{ bucket: string; path: string }>,
    uploads: [] as Array<{ bucket: string; path: string; opts: unknown }>,
    inserts: [] as Array<Record<string, unknown>>,
    deletes: [] as Array<{ table: string; id: unknown }>,
    removes: [] as Array<{ bucket: string; paths: string[] }>,
  };

  const rows = options.clientPhotoRows ?? [];
  const sb = {
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(storagePath: string, expiresIn: number) {
            calls.signedUrls.push({ bucket, path: storagePath, expiresIn });
            if (options.signedUrlImpl) return options.signedUrlImpl(storagePath, expiresIn);
            return { data: { signedUrl: `https://signed.example.test/${storagePath}?exp=${expiresIn}` }, error: null };
          },
          getPublicUrl(storagePath: string) {
            calls.publicUrlCalls.push({ bucket, path: storagePath });
            return { data: { publicUrl: `https://public.example.test/${storagePath}` } };
          },
          async upload(storagePath: string, file: unknown, opts: unknown) {
            calls.uploads.push({ bucket, path: storagePath, opts });
            if (options.uploadImpl) return options.uploadImpl(storagePath, file, opts);
            return { error: null };
          },
          async remove(paths: string[]) {
            calls.removes.push({ bucket, paths });
            return { error: null };
          },
        };
      },
    },
    from(table: string) {
      return {
        select() {
          const query = {
            eq() {
              return query;
            },
            order() {
              return query;
            },
            limit() {
              return Promise.resolve({ data: rows, error: null });
            },
            then(resolve: (val: { data: unknown[]; error: null }) => void) {
              resolve({ data: rows, error: null });
            },
          };
          return query;
        },
        async insert(payload: Record<string, unknown>) {
          calls.inserts.push(payload);
          if (options.insertImpl) return options.insertImpl(payload);
          return { error: null };
        },
        delete() {
          return {
            async eq(_col: string, id: unknown) {
              calls.deletes.push({ table, id });
              return { error: null };
            },
          };
        },
      };
    },
  };

  const snippet = [
    "const MAX_CLIENT_PHOTO_BYTES = 10 * 1024 * 1024;",
    "let clientPhotosAdmin = [];",
    "const escapeHtml = (s) => String(s ?? '').replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]));",
    extractFunctionSource(source, "function isImageFile("),
    extractFunctionSource(source, "function safeFileExt("),
    extractFunctionSource(source, "async function getClientPhotoSignedUrl("),
    extractFunctionSource(source, "function renderClientPhotos("),
    extractFunctionSource(source, "async function loadClientPhotos("),
    extractFunctionSource(source, "async function loadAdminClientPhotos("),
    extractPhotoSubmitHandler(source),
    "this.__exports = { getClientPhotoSignedUrl, renderClientPhotos, loadClientPhotos, loadAdminClientPhotos };",
  ].join("\n\n");

  const context: Record<string, unknown> = {
    sb,
    session: { user: { id: SYNTHETIC_USER_ID, email: SYNTHETIC_CLIENT_EMAIL } },
    isAdminVerified: true,
    $: (sel: string) => elements[sel] ?? null,
    document: { createElement: (tag: string) => makeElement(tag) },
    Date,
    Math,
    Error,
    Promise,
    String,
  };

  vm.runInNewContext(snippet, context);
  const exportsObj = context.__exports as {
    getClientPhotoSignedUrl: (storagePath: string) => Promise<string>;
    renderClientPhotos: (items?: Array<Record<string, unknown>>, note?: string) => void;
    loadClientPhotos: () => Promise<void>;
    loadAdminClientPhotos: () => Promise<void>;
  };

  return { ...exportsObj, elements, calls };
}

describe("client-photos signed-URL loading and fallback behavior", () => {
  test("getClientPhotoSignedUrl returns a 300-second signed URL and isolates errors to empty string", async () => {
    const harness = createStudioPhotoHarness({
      signedUrlImpl: async (storagePath, expiresIn) => {
        if (storagePath.includes("error")) return { data: null, error: { message: "Object not found" } };
        if (storagePath.includes("throw")) throw new Error("Network failure");
        return { data: { signedUrl: `https://signed.example.test/${storagePath}?ttl=${expiresIn}` }, error: null };
      },
    });

    const okUrl = await harness.getClientPhotoSignedUrl(`${SYNTHETIC_USER_ID}/ok.jpg`);
    expect(okUrl).toBe(`https://signed.example.test/${SYNTHETIC_USER_ID}/ok.jpg?ttl=300`);
    expect(harness.calls.signedUrls[0]).toEqual({
      bucket: "client-photos",
      path: `${SYNTHETIC_USER_ID}/ok.jpg`,
      expiresIn: 300,
    });

    expect(await harness.getClientPhotoSignedUrl("")).toBe("");
    expect(await harness.getClientPhotoSignedUrl(`${SYNTHETIC_USER_ID}/error.jpg`)).toBe("");
    expect(await harness.getClientPhotoSignedUrl(`${SYNTHETIC_USER_ID}/throw.jpg`)).toBe("");
  });

  test("loadClientPhotos signs storage_path (ignoring legacy public_url) and renders per-item fallback on failure", async () => {
    const harness = createStudioPhotoHarness({
      clientPhotoRows: [
        {
          id: "photo-1",
          storage_path: `${SYNTHETIC_USER_ID}/first.jpg`,
          public_url: "https://legacy.example.test/should-not-be-used.jpg",
          category: "consultation",
          caption: "Front view",
        },
        {
          id: "photo-2",
          storage_path: `${SYNTHETIC_USER_ID}/missing.jpg`,
          public_url: "https://legacy.example.test/also-ignored.jpg",
          category: "inspo",
          caption: "Missing object",
        },
      ],
      signedUrlImpl: async (storagePath, expiresIn) => {
        if (storagePath.endsWith("missing.jpg")) {
          return { data: null, error: { message: "not found" } };
        }
        return { data: { signedUrl: `https://signed.example.test/${storagePath}?exp=${expiresIn}` }, error: null };
      },
    });

    await harness.loadClientPhotos();

    expect(harness.calls.publicUrlCalls).toHaveLength(0);
    expect(harness.calls.signedUrls).toHaveLength(2);
    const figures = harness.elements["#client-photo-grid"].children;
    expect(figures).toHaveLength(2);

    const firstMedia = figures[0].children[0];
    expect(firstMedia.tagName).toBe("IMG");
    expect(firstMedia.src).toBe(`https://signed.example.test/${SYNTHETIC_USER_ID}/first.jpg?exp=300`);
    expect(firstMedia.src).not.toContain("legacy.example.test");

    const secondMedia = figures[1].children[0];
    expect(secondMedia.tagName).toBe("DIV");
    expect(secondMedia.textContent).toBe("Photo unavailable");
  });

  test("loadAdminClientPhotos signs storage_path and renders fallback card without blocking other photos", async () => {
    const harness = createStudioPhotoHarness({
      clientPhotoRows: [
        {
          id: "admin-photo-1",
          user_email: SYNTHETIC_CLIENT_EMAIL,
          storage_path: `${SYNTHETIC_USER_ID}/admin-ok.png`,
          public_url: "https://legacy.example.test/admin-ignored.png",
          category: "current_locs",
          caption: "Crown",
        },
        {
          id: "admin-photo-2",
          user_email: SYNTHETIC_CLIENT_EMAIL,
          storage_path: `${SYNTHETIC_USER_ID}/admin-broken.png`,
          public_url: "https://legacy.example.test/admin-broken.png",
          category: "consultation",
          caption: "Broken",
        },
      ],
      signedUrlImpl: async (storagePath, expiresIn) => {
        if (storagePath.endsWith("admin-broken.png")) throw new Error("boom");
        return { data: { signedUrl: `https://signed.example.test/${storagePath}?exp=${expiresIn}` }, error: null };
      },
    });

    await harness.loadAdminClientPhotos();

    expect(harness.calls.publicUrlCalls).toHaveLength(0);
    const cards = harness.elements["#admin-client-photos-list"].children;
    expect(cards).toHaveLength(2);
    expect(cards[0].innerHTML).toContain(`https://signed.example.test/${SYNTHETIC_USER_ID}/admin-ok.png?exp=300`);
    expect(cards[0].innerHTML).not.toContain("legacy.example.test");
    expect(cards[1].innerHTML).toContain("Photo unavailable");
    expect(cards[1].innerHTML).not.toContain("<img");
  });

  test("Expo admin screens and API always use 300s signed URLs and never read public_url for client-photos", () => {
    const adminClient = readFileSync(path.join(REPO_ROOT, "expo", "app", "admin", "client.tsx"), "utf8");
    const adminPhotos = readFileSync(path.join(REPO_ROOT, "expo", "app", "admin", "photos.tsx"), "utf8");
    const accountScreen = readFileSync(path.join(REPO_ROOT, "expo", "app", "account.tsx"), "utf8");
    const apiTs = readFileSync(path.join(REPO_ROOT, "expo", "lib", "api.ts"), "utf8");

    expect(adminClient).toContain('displayUrl: await clientPhotoSignedUrl(r.storage_path).catch(() => "")');
    expect(adminClient).not.toContain("r.public_url");

    expect(adminPhotos).toContain('displayUrl: await clientPhotoSignedUrl(r.storage_path).catch(() => "")');
    expect(adminPhotos).not.toContain("r.public_url");

    expect(accountScreen).toContain('clientPhotoSignedUrl(r.storage_path).catch(() => "")');
    expect(apiTs).toContain('storage.from("client-photos").createSignedUrl(path, 300)');
    expect(apiTs).toContain('public_url: ""');
  });
});

describe("client-photos upload behavior", () => {
  test("uploads valid image to <userId>/..., skips getPublicUrl, and inserts public_url: ''", async () => {
    const harness = createStudioPhotoHarness({});
    harness.elements["#client-photo-file"].files = [
      { name: "consultation.jpg", type: "image/jpeg", size: 512_000 },
    ];
    harness.elements["#client-photo-cat"].value = "consultation";
    harness.elements["#client-photo-cap"].value = "Natural light";

    const submitHandler = harness.elements["#client-photo-form"].listeners.submit?.[0];
    expect(submitHandler).toBeDefined();
    await submitHandler!({ preventDefault() {} });

    expect(harness.calls.uploads).toHaveLength(1);
    expect(harness.calls.uploads[0].bucket).toBe("client-photos");
    expect(harness.calls.uploads[0].path.startsWith(`${SYNTHETIC_USER_ID}/`)).toBe(true);
    expect(harness.calls.uploads[0].path.endsWith(".jpg")).toBe(true);
    expect(harness.calls.uploads[0].opts).toEqual({ contentType: "image/jpeg", upsert: false });

    expect(harness.calls.publicUrlCalls).toHaveLength(0);
    expect(harness.calls.inserts).toHaveLength(1);
    expect(harness.calls.inserts[0]).toEqual({
      user_id: SYNTHETIC_USER_ID,
      user_email: SYNTHETIC_CLIENT_EMAIL,
      category: "consultation",
      caption: "Natural light",
      storage_path: harness.calls.uploads[0].path,
      public_url: "",
    });
    expect(harness.elements["#client-upload-status"].classList.contains("ok")).toBe(true);
  });

  test("rejects non-image files and oversized (>10 MB) files before uploading", async () => {
    const harness = createStudioPhotoHarness({});
    const submitHandler = harness.elements["#client-photo-form"].listeners.submit?.[0];
    expect(submitHandler).toBeDefined();

    harness.elements["#client-photo-file"].files = [
      { name: "document.pdf", type: "application/pdf", size: 1024 },
    ];
    await submitHandler!({ preventDefault() {} });
    expect(harness.calls.uploads).toHaveLength(0);
    expect(harness.calls.inserts).toHaveLength(0);
    expect(harness.elements["#client-upload-status"].classList.contains("err")).toBe(true);
    expect(harness.elements["#client-upload-status"].textContent).toContain("Images only");

    harness.elements["#client-photo-file"].files = [
      { name: "huge.png", type: "image/png", size: 10 * 1024 * 1024 + 1 },
    ];
    await submitHandler!({ preventDefault() {} });
    expect(harness.calls.uploads).toHaveLength(0);
    expect(harness.calls.inserts).toHaveLength(0);
    expect(harness.elements["#client-upload-status"].textContent).toContain("under 10 MB");
  });
});

describe("client-photos SQL migration and rollback static validation", () => {
  test("forward migration uses 14-digit timestamp and hardens bucket and RLS policies idempotently", () => {
    expect(existsSync(FORWARD_MIGRATION_PATH)).toBe(true);
    expect(existsSync(OLD_MIGRATION_PATH)).toBe(false);

    const sql = readFileSync(FORWARD_MIGRATION_PATH, "utf8");
    expect(sql).toMatch(/INSERT INTO storage\.buckets\s*\(\s*id,\s*name,\s*public,\s*file_size_limit,\s*allowed_mime_types\s*\)/i);
    expect(sql).toMatch(/ON CONFLICT\s*\(\s*id\s*\)\s*DO UPDATE/i);
    expect(sql).toMatch(/SET\s+public\s*=\s*false/i);
    expect(sql).toContain("10485760");
    for (const mime of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]) {
      expect(sql).toContain(`'${mime}'`);
    }

    expect(sql).toContain('DROP POLICY IF EXISTS "public read client-photos" ON storage.objects;');
    expect(sql).toContain('DROP POLICY IF EXISTS "client_photos_owner_admin_select" ON storage.objects;');
    expect(sql).toContain('CREATE POLICY "client_photos_owner_admin_select" ON storage.objects');
    expect(sql).toMatch(/CREATE POLICY "client_photos_owner_admin_select" ON storage\.objects\s+FOR SELECT TO authenticated/i);
    expect(sql).toContain('DROP POLICY IF EXISTS "client upload own client-photos" ON storage.objects;');
    expect(sql).toContain('CREATE POLICY "client upload own client-photos" ON storage.objects');
    expect(sql).toContain('DROP POLICY IF EXISTS "client delete own client-photos" ON storage.objects;');
    expect(sql).toContain('CREATE POLICY "client delete own client-photos" ON storage.objects');
    expect(sql).toContain("(storage.foldername(name))[1] = auth.uid()::text");
    expect(sql).toContain("public.is_studio_admin()");
  });

  test("undo SQL lives in supabase/rollbacks/ (not migrations/) with 14-digit timestamp and restores exact main state", () => {
    expect(existsSync(UNDO_SQL_PATH)).toBe(true);
    expect(existsSync(UNDO_IN_MIGRATIONS_PATH)).toBe(false);

    const sql = readFileSync(UNDO_SQL_PATH, "utf8");
    expect(sql).toMatch(/INSERT INTO storage\.buckets\s*\(\s*id,\s*name,\s*public,\s*file_size_limit,\s*allowed_mime_types\s*\)/i);
    expect(sql).toMatch(/ON CONFLICT\s*\(\s*id\s*\)\s*DO UPDATE/i);
    expect(sql).toMatch(/SET\s+public\s*=\s*true/i);
    expect(sql).toMatch(/file_size_limit\s*=\s*NULL/i);
    expect(sql).toMatch(/allowed_mime_types\s*=\s*NULL/i);

    expect(sql).toContain('DROP POLICY IF EXISTS "client_photos_owner_admin_select" ON storage.objects;');
    expect(sql).toContain('DROP POLICY IF EXISTS "public read client-photos" ON storage.objects;');
    expect(sql).toMatch(/CREATE POLICY "public read client-photos" ON storage\.objects\s+FOR SELECT\s+USING\s*\(\s*bucket_id\s*=\s*'client-photos'\s*\)/i);
    expect(sql).toContain('DROP POLICY IF EXISTS "client upload own client-photos" ON storage.objects;');
    expect(sql).toMatch(/CREATE POLICY "client upload own client-photos" ON storage\.objects\s+FOR INSERT TO authenticated/i);
    expect(sql).toContain('DROP POLICY IF EXISTS "client delete own client-photos" ON storage.objects;');
    expect(sql).toMatch(/CREATE POLICY "client delete own client-photos" ON storage\.objects\s+FOR DELETE TO authenticated/i);
  });
});
