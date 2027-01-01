import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Lightweight DOM shim sufficient to mount and exercise mountStudioDashboard
 * with real element trees, innerHTML parsing, isConnected tracking, and click dispatch.
 */
function createDomHarness({ includeToast = true } = {}) {
  const VOID_TAGS = new Set(['input', 'img', 'br', 'hr', 'meta', 'link']);

  function unescapeAttr(val) {
    return String(val ?? '')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function camelCase(str) {
    return str.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
  }

  function kebabCase(str) {
    return str.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this._textContent = '';
      this._value = '';
      this.hidden = false;
      this.disabled = false;
      this.onclick = null;
      this.oninput = null;
      this.onchange = null;

      this.dataset = new Proxy({}, {
        get: (_, prop) => {
          if (typeof prop !== 'string') return undefined;
          return this.attributes.get('data-' + kebabCase(prop));
        },
        set: (_, prop, val) => {
          if (typeof prop === 'string') {
            this.attributes.set('data-' + kebabCase(prop), String(val));
          }
          return true;
        },
      });
    }

    get id() {
      return this.attributes.get('id') || '';
    }
    set id(v) {
      this.attributes.set('id', String(v));
    }

    get className() {
      return this.attributes.get('class') || '';
    }
    set className(v) {
      this.attributes.set('class', String(v));
    }

    get value() {
      if (this.tagName === 'SELECT' && !this._value) {
        const firstOpt = this.querySelector('option');
        if (firstOpt) return firstOpt.attributes.get('value') || '';
      }
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? '');
    }

    get firstChild() {
      return this.children[0] || null;
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return [this._textContent, ...this.children.map((c) => c.textContent)].join('');
    }
    set textContent(v) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this._textContent = String(v ?? '');
    }

    get innerHTML() {
      return this._innerHTML || '';
    }
    set innerHTML(html) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this._textContent = '';
      this._innerHTML = String(html ?? '');
      parseFragmentInto(this, this._innerHTML);
    }

    setAttribute(name, val) {
      this.attributes.set(name, String(val));
      if (name === 'hidden') this.hidden = true;
      if (name === 'value') this._value = String(val);
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (typeof node === 'string') {
          this._textContent += node;
          continue;
        }
        if (node.parentNode) {
          const idx = node.parentNode.children.indexOf(node);
          if (idx !== -1) node.parentNode.children.splice(idx, 1);
        }
        node.parentNode = this;
        this.children.push(node);
      }
    }

    after(...nodes) {
      if (!this.parentNode) return;
      let idx = this.parentNode.children.indexOf(this);
      for (const node of nodes) {
        if (!node) continue;
        if (node.parentNode) {
          const oldIdx = node.parentNode.children.indexOf(node);
          if (oldIdx !== -1) node.parentNode.children.splice(oldIdx, 1);
          idx = this.parentNode.children.indexOf(this);
        }
        node.parentNode = this.parentNode;
        this.parentNode.children.splice(idx + 1, 0, node);
        idx++;
      }
    }

    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }

    insertAdjacentHTML(position, html) {
      const container = new FakeElement('div');
      parseFragmentInto(container, html);
      const nodes = [...container.children];
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (position === 'afterend') {
        for (let i = 0; i < nodes.length; i++) {
          nodes[i].parentNode = this.parentNode;
          this.parentNode.children.splice(idx + 1 + i, 0, nodes[i]);
        }
      } else if (position === 'beforebegin') {
        for (let i = 0; i < nodes.length; i++) {
          nodes[i].parentNode = this.parentNode;
          this.parentNode.children.splice(idx + i, 0, nodes[i]);
        }
      }
    }

    matches(selector) {
      const sel = selector.trim();
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        return this.className.split(/\s+/).includes(cls);
      }
      const attrExact = sel.match(/^\[([a-z0-9-]+)="([^"]*)"\]$/i);
      if (attrExact) {
        return this.attributes.get(attrExact[1]) === attrExact[2];
      }
      const attrPresence = sel.match(/^\[([a-z0-9-]+)\]$/i);
      if (attrPresence) {
        return this.attributes.has(attrPresence[1]);
      }
      return this.tagName === sel.toUpperCase();
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    querySelectorAll(selector) {
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    click() {
      const event = { target: this };
      if (typeof this.onclick === 'function') this.onclick(event);
      let cur = this;
      while (cur) {
        const handlers = cur.listeners.get('click') || [];
        for (const fn of handlers) {
          fn(event);
        }
        cur = cur.parentNode;
      }
    }
  }

  function parseFragmentInto(rootEl, html) {
    const stack = [rootEl];
    const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = tokenRe.exec(html)) !== null) {
      const [, isClose, rawTag, rawAttrs, text] = match;
      const parent = stack[stack.length - 1];
      if (text !== undefined) {
        parent._textContent += unescapeAttr(text);
        continue;
      }
      const tag = rawTag.toLowerCase();
      if (isClose) {
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tagName === tag.toUpperCase()) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const el = new FakeElement(tag);
      const selfClosing = rawAttrs.trim().endsWith('/') || VOID_TAGS.has(tag);
      const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let am;
      while ((am = attrRe.exec(rawAttrs)) !== null) {
        const attrName = am[1];
        if (attrName === '/') continue;
        const attrVal = am[2] ?? am[3] ?? am[4] ?? '';
        el.setAttribute(attrName, unescapeAttr(attrVal));
      }
      parent.append(el);
      if (!selfClosing) stack.push(el);
    }
  }

  const body = new FakeElement('body');
  const doc = {
    body,
    createElement: (tag) => new FakeElement(tag),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    getElementById: (id) => body.querySelector('#' + id),
  };

  // Seed minimal #admin DOM matching index.html
  const admin = doc.createElement('section');
  admin.id = 'admin';
  const tabs = doc.createElement('nav');
  tabs.id = 'admin-tabs';
  tabs.innerHTML =
    '<button type="button" class="admin-tab" data-admin-tab="home">Home</button>' +
    '<button type="button" class="admin-tab" data-admin-tab="services">Services</button>' +
    '<button type="button" class="admin-tab" data-admin-tab="photos">Photos</button>' +
    '<button type="button" class="admin-tab" data-admin-tab="reviews">Reviews</button>' +
    '<button type="button" class="admin-tab" data-admin-tab="setup">Setup</button>';
  const home = doc.createElement('div');
  home.id = 'admin-panel-home';
  home.className = 'admin-panel on';
  const setup = doc.createElement('div');
  setup.id = 'admin-panel-setup';
  setup.className = 'admin-panel';

  admin.append(tabs, home, setup);
  body.append(admin);

  if (includeToast) {
    const toast = doc.createElement('div');
    toast.id = 'dep-toast';
    toast.className = 'dep-toast';
    toast.setAttribute('role', 'status');
    toast.hidden = true;
    body.append(toast);
  }

  return { doc, admin };
}

function makeFixtureRows({ includePending = true } = {}) {
  const futureA = new Date(Date.now() + 2 * 86400000).toISOString();
  const futureB = new Date(Date.now() + 4 * 86400000).toISOString();
  const rows = [
    {
      id: 'bk-confirmed-1',
      client_name: 'Test Client Confirmed',
      client_email: 'confirmed@example.test',
      client_phone: '555-0101',
      service_name: 'Retwist',
      appointment_time: futureA,
      status: 'confirmed',
      deposit_amount: 40,
      estimated_total: 120,
      hair_photo_paths: ['hair/test-confirmed.jpg'],
    },
  ];
  if (includePending) {
    rows.push({
      id: 'bk-pending-1',
      client_name: 'Test Client Pending',
      client_email: 'pending@example.test',
      client_phone: '555-0102',
      service_name: 'Starter Locs',
      appointment_time: futureB,
      status: 'pending_deposit',
      deposit_amount: 50,
      estimated_total: 180,
      hair_photo_paths: ['hair/test-pending.jpg'],
    });
  }
  return rows;
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function withMountedDashboard({ includeToast = true, apiOverrides = {}, rows = makeFixtureRows() } = {}, fn) {
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  const { doc, admin } = createDomHarness({ includeToast });
  globalThis.document = doc;
  globalThis.localStorage = {
    getItem: () => 'light',
    setItem: () => {},
  };

  try {
    const { mountStudioDashboard } = await import('../assets/studio-dashboard.js');
    const tabCalls = [];
    const api = {
      setTab: (tab) => tabCalls.push(tab),
      hours: () => ({ closed: false, text: '9am–5pm' }),
      approve: async () => true,
      hair: () => {},
      thumbnail: async () => 'https://example.test/signed.jpg',
      servicePrice: () => 120,
      ...apiOverrides,
    };
    const dashboard = mountStudioDashboard(api);
    dashboard.render({ rows, profiles: [], reviews: [], status: 'Live test data' });
    await fn({ doc, admin, dashboard, api, tabCalls, unhandled });
    await flushMicrotasks();
    assert.equal(
      unhandled.length,
      0,
      `Expected zero unhandled promise rejections, got: ${unhandled.map((e) => e?.message || String(e)).join('; ')}`
    );
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.document = prevDocument;
    globalThis.localStorage = prevLocalStorage;
  }
}

test('clicking All deposits with pending deposits routes to clients filtered to pending and clears search', async () => {
  await withMountedDashboard({ rows: makeFixtureRows({ includePending: true }) }, async ({ admin, tabCalls }) => {
    const search = admin.querySelector('#crm-search');
    const filter = admin.querySelector('#crm-filter');
    search.value = 'stale query';
    filter.value = 'repeat';

    const allDepositsBtn = admin.querySelector('[data-action="deposits"]');
    assert.ok(allDepositsBtn, 'Expected All deposits button in overview');
    allDepositsBtn.click();
    await flushMicrotasks();

    assert.deepEqual(tabCalls, ['clients'], 'All deposits should call api.setTab("clients")');
    assert.equal(filter.value, 'pending', '#crm-filter should be set to pending when pending deposits exist');
    assert.equal(search.value, '', '#crm-search should be cleared');
    const crmListText = admin.querySelector('#crm-list').textContent;
    assert.match(crmListText, /Test Client Pending/, 'Filtered client list should include pending deposit client');
    assert.doesNotMatch(crmListText, /Test Client Confirmed/, 'Filtered client list should exclude non-pending clients');
  });
});

test('clicking All deposits with no pending deposits routes to clients filtered to all and clears search', async () => {
  await withMountedDashboard({ rows: makeFixtureRows({ includePending: false }) }, async ({ admin, tabCalls }) => {
    const search = admin.querySelector('#crm-search');
    const filter = admin.querySelector('#crm-filter');
    search.value = 'someone';
    filter.value = 'pending';

    const allDepositsBtn = admin.querySelector('[data-action="deposits"]');
    assert.ok(allDepositsBtn, 'Expected All deposits button in overview');
    allDepositsBtn.click();
    await flushMicrotasks();

    assert.deepEqual(tabCalls, ['clients'], 'All deposits should call api.setTab("clients")');
    assert.equal(filter.value, 'all', '#crm-filter should be set to all when no pending deposits exist');
    assert.equal(search.value, '', '#crm-search should be cleared');
    const crmListText = admin.querySelector('#crm-list').textContent;
    assert.match(crmListText, /Test Client Confirmed/, 'Client list should show all clients');
  });
});

test('rejecting api.approve catches error, shows plain message in #dep-toast, and re-enables button', async () => {
  await withMountedDashboard(
    {
      includeToast: true,
      apiOverrides: {
        approve: async () => {
          throw new Error('network down');
        },
      },
    },
    async ({ admin }) => {
      const approveBtn = admin.querySelector('[data-action="approve"]');
      assert.ok(approveBtn, 'Expected Mark deposit paid button');
      approveBtn.click();
      await flushMicrotasks();

      assert.equal(approveBtn.disabled, false, 'Approve button must be re-enabled after rejection');
      const toast = admin.querySelector('#dep-toast');
      assert.ok(toast, 'Expected #dep-toast mounted inside #admin');
      assert.equal(toast.hidden, false, '#dep-toast should be visible after approve failure');
      assert.ok(toast.textContent.trim().length > 0, '#dep-toast should contain a plain error message');
    }
  );
});

test('rejecting api.approve when #dep-toast is absent does not throw and re-enables button', async () => {
  await withMountedDashboard(
    {
      includeToast: false,
      apiOverrides: {
        approve: async () => {
          throw new Error('rpc failed');
        },
      },
    },
    async ({ admin }) => {
      assert.equal(admin.querySelector('#dep-toast'), null, '#dep-toast should be absent in this test');
      const approveBtn = admin.querySelector('[data-action="approve"]');
      assert.ok(approveBtn, 'Expected Mark deposit paid button');
      approveBtn.click();
      await flushMicrotasks();

      assert.equal(approveBtn.disabled, false, 'Approve button must be re-enabled even when #dep-toast is absent');
    }
  );
});

test('rejecting api.thumbnail catches error and renders fallback text inside connected target', async () => {
  await withMountedDashboard(
    {
      apiOverrides: {
        thumbnail: async () => {
          throw new Error('signed url failed');
        },
      },
    },
    async ({ admin }) => {
      const clientBtn = admin.querySelector('[data-action="client"]');
      assert.ok(clientBtn, 'Expected client row button');
      clientBtn.click();
      await flushMicrotasks();

      const thumbContainer = admin.querySelector('[data-thumbnails]');
      assert.ok(thumbContainer, 'Expected thumbnail container in client detail');
      assert.match(
        thumbContainer.textContent,
        /unavailable/i,
        'Thumbnail container should render a short fallback label on rejection'
      );
    }
  );
});

test('switching clients while api.thumbnail is in flight skips appending to disconnected target on rejection', async () => {
  let rejectFirstThumb;
  let callCount = 0;
  await withMountedDashboard(
    {
      apiOverrides: {
        thumbnail: () => {
          callCount++;
          if (callCount === 1) {
            return new Promise((_, reject) => {
              rejectFirstThumb = reject;
            });
          }
          return Promise.resolve('https://example.test/second-client.jpg');
        },
      },
    },
    async ({ admin }) => {
      const clientBtns = admin.querySelectorAll('[data-action="client"]');
      assert.equal(clientBtns.length, 2, 'Expected two synthetic client rows');

      // Select first client (thumbnail fetch stays in flight)
      clientBtns[0].click();
      const firstTarget = admin.querySelector('[data-thumbnails]');
      assert.ok(firstTarget && firstTarget.isConnected, 'First thumbnail target should be connected');

      // Switch to second client before first thumbnail rejects
      const refreshedBtns = admin.querySelectorAll('[data-action="client"]');
      refreshedBtns[1].click();
      assert.equal(firstTarget.isConnected, false, 'First thumbnail target should now be disconnected');

      // Now reject the first in-flight thumbnail request
      rejectFirstThumb(new Error('late signed url failure'));
      await flushMicrotasks();

      assert.equal(firstTarget.children.length, 0, 'Disconnected target must not receive fallback nodes');
      assert.equal(firstTarget.textContent.trim(), '', 'Disconnected target must remain empty');
    }
  );
});
