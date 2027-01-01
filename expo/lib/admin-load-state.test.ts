import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { combineLoadState, type LoadSource, retryFailedSources } from "./admin-load-state";

function makeSource(over: Partial<LoadSource> = {}): LoadSource & { calls: number } {
  const source = {
    loading: false,
    failed: false,
    calls: 0,
    reload() {
      source.calls += 1;
    },
    ...over,
  };
  return source;
}

describe("combineLoadState", () => {
  test("returns unblocked ready state when all sources succeeded", () => {
    const local = makeSource();
    const admin = makeSource();
    expect(combineLoadState(local, admin)).toEqual({
      loading: false,
      failed: false,
      blocked: false,
    });
  });

  test("marks loading and blocked when either local or admin is loading", () => {
    expect(combineLoadState(makeSource({ loading: true }), makeSource())).toEqual({
      loading: true,
      failed: false,
      blocked: true,
    });
    expect(combineLoadState(makeSource(), makeSource({ loading: true }))).toEqual({
      loading: true,
      failed: false,
      blocked: true,
    });
  });

  test("marks failed and blocked on single-source local or admin failure", () => {
    expect(combineLoadState(makeSource({ failed: true }), makeSource())).toEqual({
      loading: false,
      failed: true,
      blocked: true,
    });
    expect(combineLoadState(makeSource(), makeSource({ failed: true }))).toEqual({
      loading: false,
      failed: true,
      blocked: true,
    });
  });

  test("marks failed and blocked on dual-source failure", () => {
    expect(combineLoadState(makeSource({ failed: true }), makeSource({ failed: true }))).toEqual({
      loading: false,
      failed: true,
      blocked: true,
    });
  });

  test("keeps loading, failed, and blocked accurate when one source is loading and another failed", () => {
    expect(combineLoadState(makeSource({ loading: true }), makeSource({ failed: true }))).toEqual({
      loading: true,
      failed: true,
      blocked: true,
    });
  });
});

describe("retryFailedSources", () => {
  test("reloads nothing when no sources have failed", () => {
    const local = makeSource();
    const admin = makeSource();
    expect(retryFailedSources(local, admin)).toBe(0);
    expect(local.calls).toBe(0);
    expect(admin.calls).toBe(0);
  });

  test("reloads only the local source when only local failed", () => {
    const local = makeSource({ failed: true });
    const admin = makeSource();
    expect(retryFailedSources(local, admin)).toBe(1);
    expect(local.calls).toBe(1);
    expect(admin.calls).toBe(0);
  });

  test("reloads only admin when only admin failed", () => {
    const local = makeSource();
    const admin = makeSource({ failed: true });
    expect(retryFailedSources(local, admin)).toBe(1);
    expect(local.calls).toBe(0);
    expect(admin.calls).toBe(1);
  });

  test("reloads both sources when both local and admin failed", () => {
    const local = makeSource({ failed: true });
    const admin = makeSource({ failed: true });
    expect(retryFailedSources(local, admin)).toBe(2);
    expect(local.calls).toBe(1);
    expect(admin.calls).toBe(1);
  });

  test("clears blocked state once Retry recovers admin without a full reload", () => {
    const local = makeSource();
    const admin = makeSource({
      failed: true,
      reload() {
        admin.calls += 1;
        admin.failed = false;
      },
    });

    expect(combineLoadState(local, admin)).toEqual({ loading: false, failed: true, blocked: true });
    expect(retryFailedSources(local, admin)).toBe(1);
    expect(combineLoadState(local, admin)).toEqual({ loading: false, failed: false, blocked: false });
  });
});

describe("admin photos and reviews screen gating", () => {
  const photosSrc = readFileSync(resolve(import.meta.dir, "../app/admin/photos.tsx"), "utf8");
  const reviewsSrc = readFileSync(resolve(import.meta.dir, "../app/admin/reviews.tsx"), "utf8");

  test("expo/app/admin/photos.tsx gates portfolio view, Retry, PillButton, and mutations on combined load state", () => {
    expect(photosSrc).toContain("combineLoadState(images, admin)");
    expect(photosSrc).toContain("retryFailedSources(images, admin)");
    expect(photosSrc).toContain("portfolioLoad.failed ?");
    expect(photosSrc).toContain("disabled={adding || !canPickPhoto || portfolioLoad.blocked}");
    expect(photosSrc).not.toMatch(/:\s*images\.failed\s*\?/);

    const persistBody = photosSrc.slice(photosSrc.indexOf("async function persist("), photosSrc.indexOf("async function add("));
    const addBody = photosSrc.slice(photosSrc.indexOf("async function add("), photosSrc.indexOf("async function setHidden("));
    expect(persistBody).toContain("if (portfolioLoad.blocked) return;");
    expect(addBody).toContain("if (portfolioLoad.blocked) return;");
  });

  test("expo/app/admin/reviews.tsx gates reviews view, Retry, setMeta, and chip counts on combined load state", () => {
    expect(reviewsSrc).toContain("combineLoadState(reviews, admin)");
    expect(reviewsSrc).toContain("retryFailedSources(reviews, admin)");
    expect(reviewsSrc).toContain("reviewsLoad.failed ?");
    expect(reviewsSrc).not.toMatch(/:\s*reviews\.failed\s*\?/);

    const setMetaBody = reviewsSrc.slice(reviewsSrc.indexOf("const setMeta ="), reviewsSrc.indexOf("return ("));
    expect(setMetaBody).toContain("if (reviewsLoad.blocked) return;");

    const chipsBlock = reviewsSrc.slice(reviewsSrc.indexOf("<Chips"), reviewsSrc.indexOf("{reviewsLoad.loading"));
    expect(chipsBlock).toContain("reviewsLoad.blocked");
  });
});
