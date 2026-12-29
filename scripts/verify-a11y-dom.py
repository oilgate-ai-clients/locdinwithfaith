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

                # (d) Select an open date via keyboard Enter and verify focus retention + ARIA tabpanel & roving tabindex
                open_day = page.locator("#booking-calendar .calendar-day:not(:disabled)").first
                picked_day = open_day.get_attribute("data-book-day")
                open_day.focus()
                page.keyboard.press("Enter")
                page.wait_for_function("() => document.querySelectorAll('#booking-period-tabs [role=\"tab\"]').length > 0", timeout=5000)

                day_focus = page.evaluate("""() => ({
                    isBody: document.activeElement === document.body,
                    day: document.activeElement?.dataset?.bookDay || null,
                })""")
                if day_focus["isBody"] or day_focus["day"] != picked_day:
                    failures.append(f"[{vp_name}] Focus lost after Enter on calendar day {picked_day!r}: {day_focus}")

                tab_audit = page.evaluate("""() => {
                    const tabs = [...document.querySelectorAll('#booking-period-tabs [role="tab"]')];
                    const panel = document.getElementById('booking-time-slots');
                    return {
                        tabCount: tabs.length,
                        panelRole: panel?.getAttribute('role'),
                        panelLabelledBy: panel?.getAttribute('aria-labelledby'),
                        tabs: tabs.map(t => ({
                            id: t.id,
                            period: t.dataset.slotPeriod,
                            ariaControls: t.getAttribute('aria-controls'),
                            ariaSelected: t.getAttribute('aria-selected'),
                            tabIndex: t.getAttribute('tabindex'),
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
                bad_roving = [t for t in tab_audit["tabs"] if (t["ariaSelected"] == "true" and t["tabIndex"] != "0") or (t["ariaSelected"] != "true" and t["tabIndex"] != "-1")]
                if bad_roving:
                    failures.append(f"[{vp_name}] Period tabs roving tabindex mismatch: {tab_audit['tabs']}")

                # Verify Enter, ArrowRight, End, wrap-around, ArrowLeft, and Home on #booking-period-tabs
                if len(tab_audit["tabs"]) > 1:
                    first_tab = page.locator('#booking-period-tabs [role="tab"]').first
                    first_tab.focus()
                    page.keyboard.press("Enter")
                    enter_tab_focus = page.evaluate("() => ({ isBody: document.activeElement === document.body, id: document.activeElement?.id || null })")
                    if enter_tab_focus["isBody"] or enter_tab_focus["id"] != tab_audit["tabs"][0]["id"]:
                        failures.append(f"[{vp_name}] Focus lost after Enter on period tab: {enter_tab_focus}")

                    page.keyboard.press("ArrowRight")
                    after_right = page.evaluate("""() => ({
                        activeId: document.activeElement?.id || null,
                        activeSelected: document.activeElement?.getAttribute('aria-selected'),
                        activeTabIndex: document.activeElement?.getAttribute('tabindex'),
                        panelLabelledBy: document.getElementById('booking-time-slots')?.getAttribute('aria-labelledby'),
                        tabIndexes: [...document.querySelectorAll('#booking-period-tabs [role="tab"]')].map(t => t.getAttribute('tabindex')),
                    })""")
                    second_id = tab_audit["tabs"][1]["id"]
                    if after_right["activeId"] != second_id or after_right["activeSelected"] != "true" or after_right["activeTabIndex"] != "0" or after_right["panelLabelledBy"] != second_id:
                        failures.append(f"[{vp_name}] ArrowRight on period tabs failed: {after_right}, expected {second_id!r}")

                    last_id = tab_audit["tabs"][-1]["id"]
                    first_id = tab_audit["tabs"][0]["id"]
                    page.keyboard.press("End")
                    if page.evaluate("() => document.activeElement?.id") != last_id:
                        failures.append(f"[{vp_name}] End key did not focus last period tab {last_id!r}")
                    page.keyboard.press("ArrowRight")
                    if page.evaluate("() => document.activeElement?.id") != first_id:
                        failures.append(f"[{vp_name}] ArrowRight at end did not wrap to first period tab {first_id!r}")
                    page.keyboard.press("ArrowLeft")
                    if page.evaluate("() => document.activeElement?.id") != last_id:
                        failures.append(f"[{vp_name}] ArrowLeft at start did not wrap to last period tab {last_id!r}")
                    page.keyboard.press("Home")
                    if page.evaluate("() => document.activeElement?.id") != first_id:
                        failures.append(f"[{vp_name}] Home key did not focus first period tab {first_id!r}")

                # Verify Enter on a time slot retains focus on that slot
                first_slot = page.locator("#booking-time-slots [data-book-time]").first
                picked_time = first_slot.get_attribute("data-book-time")
                first_slot.focus()
                page.keyboard.press("Enter")
                slot_focus = page.evaluate("""() => ({
                    isBody: document.activeElement === document.body,
                    time: document.activeElement?.dataset?.bookTime || null,
                })""")
                if slot_focus["isBody"] or slot_focus["time"] != picked_time:
                    failures.append(f"[{vp_name}] Focus lost after Enter on time slot {picked_time!r}: {slot_focus}")

                # Verify Enter on month navigation retains focus (and falls back cleanly at current-month boundary)
                next_month_btn = page.locator('#booking-calendar [data-month="1"]')
                next_month_btn.focus()
                page.keyboard.press("Enter")
                page.wait_for_function("() => document.querySelectorAll('#booking-calendar .calendar-day:not(:disabled)').length > 0", timeout=10000)
                next_month_focus = page.evaluate("""() => ({
                    isBody: document.activeElement === document.body,
                    monthDir: document.activeElement?.dataset?.month || null,
                })""")
                if next_month_focus["isBody"] or next_month_focus["monthDir"] != "1":
                    failures.append(f"[{vp_name}] Focus lost after Enter on next month button: {next_month_focus}")

                prev_month_btn = page.locator('#booking-calendar [data-month="-1"]')
                prev_month_btn.focus()
                page.keyboard.press("Enter")
                page.wait_for_function("() => document.querySelectorAll('#booking-calendar .calendar-day:not(:disabled)').length > 0", timeout=10000)
                prev_month_focus = page.evaluate("""() => ({
                    isBody: document.activeElement === document.body,
                    monthDir: document.activeElement?.dataset?.month || null,
                    day: document.activeElement?.dataset?.bookDay || null,
                    id: document.activeElement?.id || null,
                })""")
                if prev_month_focus["isBody"] or not (prev_month_focus["monthDir"] or prev_month_focus["day"] or prev_month_focus["id"] == "retry-availability"):
                    failures.append(f"[{vp_name}] Focus lost after Enter on prev month boundary button: {prev_month_focus}")

                # Re-select an open date & time for booking form ARIA validation checks
                page.locator("#booking-calendar .calendar-day:not(:disabled)").first.click()
                page.wait_for_function("() => document.querySelectorAll('#booking-time-slots [data-book-time]').length > 0", timeout=5000)
                page.locator("#booking-time-slots [data-book-time]").first.click()

                # Empty required field sets aria-invalid="true" & aria-describedby="book-request-status" and clears on input
                page.locator("#book-name").fill("")
                page.locator("#book-email").fill("test@example.com")
                page.locator("#book-phone").fill("(555) 010-1234")
                page.locator("#book-request-submit").click()
                name_aria = page.evaluate("""() => {
                    const el = document.getElementById('book-name');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if name_aria["invalid"] != "true" or name_aria["describedBy"] != "book-request-status":
                    failures.append(f"[{vp_name}] Empty #book-name missing ARIA invalid state: {name_aria}")
                page.locator("#book-name").fill("Test Client")
                name_cleared = page.evaluate("""() => {
                    const el = document.getElementById('book-name');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if name_cleared["invalid"] is not None or name_cleared["describedBy"] is not None:
                    failures.append(f"[{vp_name}] Editing #book-name did not clear ARIA invalid state: {name_cleared}")

                # Invalid phone sets aria-invalid & aria-describedby and clears on input
                page.locator("#book-phone").fill("abc")
                page.locator("#book-request-submit").click()
                phone_aria = page.evaluate("""() => {
                    const el = document.getElementById('book-phone');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if phone_aria["invalid"] != "true" or phone_aria["describedBy"] != "book-request-status":
                    failures.append(f"[{vp_name}] Invalid #book-phone missing ARIA invalid state: {phone_aria}")
                page.locator("#book-phone").fill("(555) 010-1234")
                phone_cleared = page.evaluate("""() => {
                    const el = document.getElementById('book-phone');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if phone_cleared["invalid"] is not None or phone_cleared["describedBy"] is not None:
                    failures.append(f"[{vp_name}] Editing #book-phone did not clear ARIA invalid state: {phone_cleared}")

                # Mobile visit empty address sets aria-invalid & aria-describedby and clears on input
                page.locator("#book-mobile-btn").click()
                page.locator("#book-address").fill("")
                page.locator("#book-request-submit").click()
                addr_aria = page.evaluate("""() => {
                    const el = document.getElementById('book-address');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if addr_aria["invalid"] != "true" or addr_aria["describedBy"] != "book-request-status":
                    failures.append(f"[{vp_name}] Empty #book-address missing ARIA invalid state: {addr_aria}")
                page.locator("#book-address").fill("100 Main St, Phoenix, AZ")
                addr_cleared = page.evaluate("""() => {
                    const el = document.getElementById('book-address');
                    return { invalid: el?.getAttribute('aria-invalid'), describedBy: el?.getAttribute('aria-describedby') };
                }""")
                if addr_cleared["invalid"] is not None or addr_cleared["describedBy"] is not None:
                    failures.append(f"[{vp_name}] Editing #book-address did not clear ARIA invalid state: {addr_cleared}")
                page.locator("#book-studio-btn").click()

                # Verify gallery filter group role, button types, and aria-pressed toggling on /#gallery
                page.evaluate("() => { location.hash = '#gallery'; }")
                page.wait_for_function("() => document.querySelector('#gallery')?.classList.contains('on')")
                gallery_initial = page.evaluate("""() => {
                    const group = document.getElementById('filters');
                    const btns = [...document.querySelectorAll('#filters button')];
                    return {
                        role: group?.getAttribute('role'),
                        label: group?.getAttribute('aria-label'),
                        buttons: btns.map(b => ({
                            filter: b.dataset.f,
                            type: b.getAttribute('type'),
                            pressed: b.getAttribute('aria-pressed'),
                            on: b.classList.contains('on'),
                        })),
                    };
                }""")
                if gallery_initial["role"] != "group" or gallery_initial["label"] != "Filter gallery":
                    failures.append(f"[{vp_name}] #filters missing role='group' or aria-label='Filter gallery': {gallery_initial}")
                if len(gallery_initial["buttons"]) != 4 or any(b["type"] != "button" for b in gallery_initial["buttons"]):
                    failures.append(f"[{vp_name}] #filters buttons missing type='button': {gallery_initial['buttons']}")
                if any(b["pressed"] != ("true" if b["filter"] == "all" else "false") for b in gallery_initial["buttons"]):
                    failures.append(f"[{vp_name}] #filters initial aria-pressed mismatch: {gallery_initial['buttons']}")

                page.locator('#filters button[data-f="bookable"]').click()
                gallery_after = page.evaluate("""() => [...document.querySelectorAll('#filters button')].map(b => ({
                    filter: b.dataset.f,
                    pressed: b.getAttribute('aria-pressed'),
                    on: b.classList.contains('on'),
                }))""")
                if any(b["pressed"] != ("true" if b["filter"] == "bookable" else "false") or (b["pressed"] == "true") != b["on"] for b in gallery_after):
                    failures.append(f"[{vp_name}] #filters aria-pressed did not toggle on click: {gallery_after}")
                page.locator('#filters button[data-f="all"]').click()

                # Navigate back to #book for remaining checks
                page.evaluate("() => { location.hash = '#book'; }")
                page.wait_for_function("() => document.querySelector('#book')?.classList.contains('on')")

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
