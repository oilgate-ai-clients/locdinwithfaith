/**
 * Oilgate brand footer: the ONE coded "Crew x <site> x <parent>" logo row for
 * every public and free client site (owner rule, 2026-12-10).
 *
 * Self-hosted vendor copy of https://oilgateai.com/brand/footer.js.
 * Brand manifest and logos continue to load from https://oilgateai.com/brand/.
 *
 * - brands: 1 to 3 keys from https://oilgateai.com/brand/brands.json, left to
 *   right. Crew goes first. More than 3 are cut to 3 (owner's limit).
 * - tagline: optional small line under the row (e.g. "Part of the Oilgate Crew family").
 * - theme: "dark" or "light". Left out, it reads the page background behind the row
 *   and uses each brand's "-dark" logo (white lettering) on dark backgrounds.
 * - Size: set --og-brand-footer-logo-height on the element or a parent (default 36px).
 *   Logos come from brands.json, so swapping a logo there updates every site and
 *   never changes this placement's size.
 * - Not for BananaFans or internal apps (no footer there).
 */
const BASE = new URL("https://oilgateai.com/brand/");
let manifestPromise;

function loadManifest() {
  manifestPromise ??= fetch(new URL("brands.json", BASE), { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(`brands.json ${r.status}`);
    return r.json();
  });
  return manifestPromise;
}

const STYLE = `
:host { display: block; --og-brand-footer-logo-height: 36px; }
.row { display: flex; flex-wrap: wrap; align-items: center; justify-content: var(--og-brand-footer-justify, center); gap: 14px; }
.logo { display: inline-flex; align-items: center; justify-content: center; height: var(--og-brand-footer-logo-height); text-decoration: none; }
.logo img { display: block; height: 100%; width: auto; }
a.logo { transition: opacity .15s ease; }
a.logo:hover { opacity: .85; }
a.logo:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; border-radius: 8px; }
.x { font: 500 14px/1 system-ui, sans-serif; opacity: .55; user-select: none; }
.tagline { margin: 10px 0 0; text-align: var(--og-brand-footer-text-align, center); font: 12px/1.4 system-ui, sans-serif; opacity: .7; }
`;

class OilgateBrandFooter extends HTMLElement {
  static observedAttributes = ["brands", "tagline", "theme"];

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  isDark() {
    const theme = this.getAttribute("theme");
    if (theme === "dark") return true;
    if (theme === "light") return false;
    for (let el = this; el; el = el.parentElement || el.getRootNode()?.host) {
      const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (!m) continue;
      const [r, g, b, a = 1] = m.map(Number);
      if (a < 0.5) continue;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  }

  async render() {
    const keys = (this.getAttribute("brands") || "crew ai").split(/[\s,]+/).filter(Boolean).slice(0, 3);
    let manifest;
    try {
      manifest = await loadManifest();
    } catch (error) {
      console.warn("[oilgate-brand-footer] brand source unavailable", error);
      return;
    }
    const dark = this.isDark();
    const style = document.createElement("style");
    style.textContent = STYLE;
    const row = document.createElement("div");
    row.className = "row";
    row.setAttribute("role", "list");
    row.setAttribute("aria-label", "Oilgate family");

    keys.forEach((key) => {
      const brand = manifest.brands[key];
      const mark = (dark && brand?.logos?.["mark-dark"]) || brand?.logos?.mark;
      if (!mark) {
        console.warn(`[oilgate-brand-footer] unknown brand "${key}"`);
        return;
      }
      if (row.childElementCount) {
        const x = document.createElement("span");
        x.className = "x";
        x.setAttribute("aria-hidden", "true");
        x.textContent = "×";
        row.append(x);
      }
      const link = document.createElement(brand.href ? "a" : "span");
      link.className = "logo";
      link.setAttribute("role", "listitem");
      if (brand.href) {
        link.href = brand.href;
        link.target = "_blank";
        link.rel = "noopener";
      }
      const img = document.createElement("img");
      img.src = new URL(`${mark.src}?v=${mark.v}`, BASE).href;
      img.alt = brand.name;
      img.width = mark.width;
      img.height = mark.height;
      img.loading = "lazy";
      img.decoding = "async";
      link.append(img);
      row.append(link);
    });

    const nodes = [style, row];
    const tagline = this.getAttribute("tagline");
    if (tagline) {
      const p = document.createElement("p");
      p.className = "tagline";
      p.textContent = tagline;
      nodes.push(p);
    }
    this.shadowRoot.replaceChildren(...nodes);
  }
}

if (!customElements.get("oilgate-brand-footer")) {
  customElements.define("oilgate-brand-footer", OilgateBrandFooter);
}
