#!/usr/bin/env python3
"""Playwright DOM & style verification for public site accessibility, focus, contrast, ARIA, and borders."""

import json
import re
import sys
from playwright.sync_api import sync_playwright

SCREENS = ["home", "services", "book", "gallery", "about", "policies", "account"]
VIEWPORTS = [
    ("mobile", {"width": 393, "height": 852}),
    ("desktop", {"width": 1440, "height": 900}),
]
BOOKING_STICKY_VIEWPORTS = [
    ("mobile-393", {"width": 393, "height": 852}),
    ("tablet-940", {"width": 940, "height": 800}),
    ("desktop-1280", {"width": 1280, "height": 800}),
]


def parse_rgba_alpha(color_str: str):
    """Extract alpha from rgb(...) or rgba(...) computed color string."""
    m = re.match(r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)", color_str or "")
    if not m:
        return None
    return float(m.group(4)) if m.group(4) is not None else 1.0


def run_checks(base_url: str):
    failures = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
        try:
            for vp_name, vp in VIEWPORTS:
                context = browser.new_context(viewport=vp)

                def handle_route(route):
                    url = route.request.url
                    if url.startswith(base_url):
                        route.continue_()
                        return
                    if "/rest/v1/rpc/booking_busy_intervals" in url:
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body="[]",
                        )
                        return
                    if "/rest/v1/" in url:
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body="[]",
                        )
                        return
                    route.abort()

                context.route("**/*", handle_route)
                page = context.new_page()
                page.goto(base_url, wait_until="domcontentloaded")
                page.wait_for_function("() => document.documentElement.dataset.faithReady === 'true'", timeout=15000)

                # (a) Focusable skip link targeting #main
                skip_info = page.evaluate("""() => {
                    const link = document.querySelector('a[href="#main"]');
                    const main = document.getElementById('main');
                    if (!link || !main) return { exists: false, hasMain: Boolean(main) };
                    link.focus();
                    const focused = document.activeElement === link;
                    const rect = link.getBoundingClientRect();
                    const cs = getComputedStyle(link);
                    return {
                        exists: true,
                        hasMain: true,
                        focused,
                        visibleOnFocus: rect.width > 0 && rect.height > 0 && rect.top >= 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
                        tag: main.tagName,
                    };
                }""")
                if not skip_info.get("exists") or not skip_info.get("hasMain") or not skip_info.get("focused") or not skip_info.get("visibleOnFocus"):
                    failures.append(f"[{vp_name}] (a) Skip link targeting #main missing or not focusable/visible on focus: {skip_info}")

                # Verify activating skip link on a non-home screen keeps that screen active
                if skip_info.get("exists") and skip_info.get("hasMain"):
                    page.evaluate("() => { location.hash = '#services'; }")
                    page.wait_for_function("() => document.querySelector('#services')?.classList.contains('on')")
                    page.locator('a[href="#main"]').focus()
                    page.keyboard.press("Enter")
                    still_services = page.evaluate("() => document.querySelector('#services')?.classList.contains('on')")
                    if not still_services:
                        failures.append(f"[{vp_name}] (a) Activating skip link navigated away from #services")

                # (b) Zero heading-level skips across all seven public screens & zero horizontal overflow at 393px
                for screen_id in SCREENS:
                    page.evaluate(f"() => {{ location.hash = '#{screen_id}'; }}")
                    page.wait_for_function(f"() => document.querySelector('#{screen_id}')?.classList.contains('on')")
                    if screen_id == "book":
                        # Wait for availability to finish loading
                        page.wait_for_timeout(300)

                    screen_audit = page.evaluate(f"""() => {{
                        const sec = document.getElementById('{screen_id}');
                        const headings = [...sec.querySelectorAll('h1,h2,h3,h4,h5,h6')]
                            .filter(el => {{
                                if (el.closest('[hidden]')) return false;
                                const cs = getComputedStyle(el);
                                return cs.display !== 'none' && cs.visibility !== 'hidden';
                            }})
                            .map(el => ({{ level: Number(el.tagName[1]), text: el.textContent.trim().slice(0, 40) }}));
                        const skips = [];
                        for (let i = 1; i < headings.length; i++) {{
                            if (headings[i].level > headings[i - 1].level + 1) {{
                                skips.push({{
                                    from: `h${{headings[i - 1].level}} (${{headings[i - 1].text}})`,
                                    to: `h${{headings[i].level}} (${{headings[i].text}})`,
                                }});
                            }}
                        }}
                        const overflow = document.documentElement.scrollWidth - window.innerWidth;
                        return {{ headingsCount: headings.length, skips, overflow }};
                    }}""")
                    if screen_audit["skips"]:
                        failures.append(f"[{vp_name}] (b) Heading skips on #{screen_id}: {screen_audit['skips']}")
                    if vp_name == "mobile" and screen_audit["overflow"] > 1:
                        failures.append(f"[{vp_name}] Horizontal overflow on #{screen_id}: {screen_audit['overflow']}px")

                # Navigate to #book for (c), (d), (e), and disabled calendar day contrast
                page.evaluate("() => { location.hash = '#book'; }")
                page.wait_for_function("() => document.querySelector('#book')?.classList.contains('on')")
                page.wait_for_function("() => document.querySelectorAll('#booking-calendar .calendar-day:not(:disabled)').length > 0", timeout=10000)

                # (e) #booking-slots-meta omits "on left" when no date is selected
                meta_text = page.locator("#booking-slots-meta").inner_text()
                if "on left" in meta_text.lower():
                    failures.append(f"[{vp_name}] (e) #booking-slots-meta still contains 'on left': {meta_text!r}")

                # Disabled calendar day contrast alpha >= 0.45
                disabled_color = page.evaluate("""() => {
                    const btn = document.querySelector('#book .calendar-day:disabled');
                    return btn ? getComputedStyle(btn).color : null;
                }""")
                if disabled_color is not None:
                    alpha = parse_rgba_alpha(disabled_color)
                    if alpha is None or alpha < 0.45:
                        failures.append(f"[{vp_name}] Disabled calendar day color alpha < 0.45: {disabled_color}")

                # (d) Select an open date and verify #booking-period-tabs [role="tab"] -> aria-controls="booking-time-slots" on role="tabpanel"
                open_day = page.locator("#booking-calendar .calendar-day:not(:disabled)").first
                open_day.click()
                page.wait_for_function("() => document.querySelectorAll('#booking-period-tabs [role=\"tab\"]').length > 0", timeout=5000)

                tab_audit = page.evaluate("""() => {
                    const tabs = [...document.querySelectorAll('#booking-period-tabs [role="tab"]')];
                    const panel = document.getElementById('booking-time-slots');
                    return {
                        tabCount: tabs.length,
                        panelRole: panel?.getAttribute('role'),
                        panelLabelledBy: panel?.getAttribute('aria-labelledby'),
                        tabs: tabs.map(t => ({
                            id: t.id,
                            ariaControls: t.getAttribute('aria-controls'),
                            ariaSelected: t.getAttribute('aria-selected'),
                        })),
                    };
                }""")
                if tab_audit["panelRole"] != "tabpanel":
                    failures.append(f"[{vp_name}] (d) #booking-time-slots role is {tab_audit['panelRole']!r}, expected 'tabpanel'")
                if not tab_audit["tabs"] or any(t["ariaControls"] != "booking-time-slots" or not t["id"] for t in tab_audit["tabs"]):
                    failures.append(f"[{vp_name}] (d) Period tabs missing id or aria-controls='booking-time-slots': {tab_audit['tabs']}")
                active_tab = next((t for t in tab_audit["tabs"] if t["ariaSelected"] == "true"), None)
                if not active_tab or tab_audit["panelLabelledBy"] != active_tab["id"]:
                    failures.append(f"[{vp_name}] (d) #booking-time-slots aria-labelledby ({tab_audit['panelLabelledBy']!r}) does not match active tab id ({active_tab})")

                # Click second tab if available and confirm aria-labelledby syncs
                if len(tab_audit["tabs"]) > 1:
                    second_tab = page.locator('#booking-period-tabs [role="tab"]').nth(1)
                    second_id = second_tab.get_attribute("id")
                    second_tab.click()
                    synced_labelledby = page.locator("#booking-time-slots").get_attribute("aria-labelledby")
                    if synced_labelledby != second_id:
                        failures.append(f"[{vp_name}] (d) aria-labelledby did not sync after clicking second tab: got {synced_labelledby!r}, expected {second_id!r}")

                # (b2) Verify #booking-slots-heading is H3 (no h2 -> h4 skip inside step-time)
                slots_heading_tag = page.evaluate("() => document.getElementById('booking-slots-heading')?.tagName")
                if slots_heading_tag != "H3":
                    failures.append(f"[{vp_name}] (b) #booking-slots-heading tagName is {slots_heading_tag!r}, expected 'H3'")

                # (c) #book .m-field input:focus has non-none outline style
                outline_info = page.evaluate("""() => {
                    const input = document.querySelector('#book .m-field input:not(:disabled)');
                    if (!input) return null;
                    input.focus();
                    const cs = getComputedStyle(input);
                    return { id: input.id, focused: document.activeElement === input, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth };
                }""")
                if not outline_info or not outline_info["focused"] or outline_info["outlineStyle"] == "none":
                    failures.append(f"[{vp_name}] (c) #book .m-field input:focus has outlineStyle='none' or did not focus: {outline_info}")

                # (f) Asymmetric left borders removed on .verse, .pol blockquote, .book-policy-line, .fallback-note
                border_checks = page.evaluate("""() => {
                    const selectors = ['.verse', '.pol blockquote', '.book-policy-line', '.fallback-note'];
                    return selectors.map(sel => {
                        const el = document.querySelector(sel);
                        if (!el) return { sel, missing: true };
                        const cs = getComputedStyle(el);
                        return {
                            sel,
                            left: cs.borderLeftWidth,
                            top: cs.borderTopWidth,
                            right: cs.borderRightWidth,
                            bottom: cs.borderBottomWidth,
                        };
                    });
                }""")
                for bc in border_checks:
                    if bc.get("missing"):
                        # Create a temporary test probe for .fallback-note if not present in public DOM
                        if bc["sel"] == ".fallback-note":
                            probe = page.evaluate("""() => {
                                const d = document.createElement('p');
                                d.className = 'fallback-note';
                                document.body.appendChild(d);
                                const cs = getComputedStyle(d);
                                const res = { left: cs.borderLeftWidth, top: cs.borderTopWidth, right: cs.borderRightWidth, bottom: cs.borderBottomWidth };
                                d.remove();
                                return res;
                            }""")
                            bc = {"sel": ".fallback-note", **probe}
                        else:
                            failures.append(f"[{vp_name}] (f) Selector not found: {bc['sel']}")
                            continue
                    is_zero = bc["left"] == "0px"
                    is_uniform = bc["left"] == bc["top"] == bc["right"] == bc["bottom"]
                    if not (is_zero or is_uniform):
                        failures.append(f"[{vp_name}] (f) Asymmetric left border on {bc['sel']}: {bc}")

                context.close()

            # (g) Booking sticky steps bar clearance and #step-services heading visibility across mobile, tablet, and desktop
            for vp_name, vp in BOOKING_STICKY_VIEWPORTS:
                context = browser.new_context(viewport=vp)

                def handle_sticky_route(route):
                    url = route.request.url
                    if url.startswith(base_url):
                        route.continue_()
                        return
                    if "/rest/v1/" in url:
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body="[]",
                        )
                        return
                    route.abort()

                context.route("**/*", handle_sticky_route)
                page = context.new_page()
                page.goto(base_url, wait_until="domcontentloaded")
                page.wait_for_function("() => document.documentElement.dataset.faithReady === 'true'", timeout=15000)
                page.evaluate("() => { location.hash = '#book'; }")
                page.wait_for_function("() => document.querySelector('#book')?.classList.contains('on')")
                page.wait_for_timeout(200)

                # Scroll down #book so .book-steps-bar sticks
                page.evaluate("() => window.scrollTo(0, 600)")
                page.wait_for_timeout(100)
                scrolled_audit = page.evaluate("""() => {
                    const header = document.querySelector('header.site-h');
                    const bar = document.querySelector('#book .book-steps-bar');
                    const hRect = header.getBoundingClientRect();
                    const bRect = bar.getBoundingClientRect();
                    return {
                        headerBottom: hRect.bottom,
                        stepsBarTop: bRect.top,
                        stepsBarBottom: bRect.bottom,
                        overflow: document.documentElement.scrollWidth - window.innerWidth,
                    };
                }""")
                if scrolled_audit["stepsBarTop"] < scrolled_audit["headerBottom"]:
                    failures.append(
                        f"[{vp_name}] (g) .book-steps-bar overlaps header on scroll: "
                        f"stepsBarTop={scrolled_audit['stepsBarTop']} < headerBottom={scrolled_audit['headerBottom']}"
                    )
                if scrolled_audit["overflow"] > 1:
                    failures.append(
                        f"[{vp_name}] (g) Horizontal overflow on #book: {scrolled_audit['overflow']}px"
                    )

                # Click Services step pill and verify #step-services heading clears sticky bar
                page.locator('#book .book-steps-bar [aria-controls="step-services"]').click()
                page.wait_for_timeout(100)
                pill_audit = page.evaluate("""() => {
                    const header = document.querySelector('header.site-h');
                    const bar = document.querySelector('#book .book-steps-bar');
                    const step = document.getElementById('step-services');
                    const heading = step.querySelector('h2');
                    const hRect = header.getBoundingClientRect();
                    const bRect = bar.getBoundingClientRect();
                    const sRect = step.getBoundingClientRect();
                    const tRect = heading.getBoundingClientRect();
                    return {
                        headerBottom: hRect.bottom,
                        stepsBarTop: bRect.top,
                        stepsBarBottom: bRect.bottom,
                        stepTop: sRect.top,
                        headingTop: tRect.top,
                        headingBottom: tRect.bottom,
                        viewportHeight: window.innerHeight,
                        overflow: document.documentElement.scrollWidth - window.innerWidth,
                    };
                }""")
                if pill_audit["stepsBarTop"] < pill_audit["headerBottom"]:
                    failures.append(
                        f"[{vp_name}] (g) .book-steps-bar overlaps header after Services pill click: "
                        f"stepsBarTop={pill_audit['stepsBarTop']} < headerBottom={pill_audit['headerBottom']}"
                    )
                if pill_audit["headingTop"] < pill_audit["stepsBarBottom"] or pill_audit["headingBottom"] > pill_audit["viewportHeight"]:
                    failures.append(
                        f"[{vp_name}] (g) #step-services heading clipped or not visible after Services pill click: {pill_audit}"
                    )
                if pill_audit["stepTop"] < pill_audit["stepsBarBottom"]:
                    failures.append(
                        f"[{vp_name}] (g) #step-services top clipped behind .book-steps-bar: "
                        f"stepTop={pill_audit['stepTop']} < stepsBarBottom={pill_audit['stepsBarBottom']}"
                    )
                if pill_audit["overflow"] > 1:
                    failures.append(
                        f"[{vp_name}] (g) Horizontal overflow on #book after Services pill click: {pill_audit['overflow']}px"
                    )

                context.close()
        finally:
            browser.close()

    if failures:
        print(json.dumps({"ok": False, "failures": failures}, indent=2))
        sys.exit(1)
    print(json.dumps({"ok": True, "viewports": [v[0] for v in VIEWPORTS], "screens": SCREENS}))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: verify-a11y-dom.py <base_url>", file=sys.stderr)
        sys.exit(2)
    run_checks(sys.argv[1])
