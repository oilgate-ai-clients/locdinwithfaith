import { describe, expect, test } from "bun:test";

import {
  CARD_DESIGNS,
  EMPTY_SHORTLIST,
  filterCardsForSide,
  getCardFilterCounts,
  parseShortlist,
} from "./card-chooser";

describe("card-chooser QR filtering and counts", () => {
  test("every CardDesign defines a boolean qr flag with both QR-capable and non-QR layouts", () => {
    expect(CARD_DESIGNS.length).toBe(22);
    for (const design of CARD_DESIGNS) {
      expect(typeof design.qr).toBe("boolean");
    }
    const qrDesigns = CARD_DESIGNS.filter((d) => d.qr);
    const nonQrDesigns = CARD_DESIGNS.filter((d) => !d.qr);
    expect(qrDesigns.length).toBeGreaterThan(0);
    expect(nonQrDesigns.length).toBeGreaterThan(0);
    expect(qrDesigns.length).toBeLessThan(CARD_DESIGNS.length);
  });

  test("qr filter returns only qr: true designs and matches the QR tab count", () => {
    const counts = getCardFilterCounts(CARD_DESIGNS, {
      frontFavorites: [],
      backFavorites: [],
      pickedFront: "",
      pickedBack: "",
    });
    const qrFront = filterCardsForSide(CARD_DESIGNS, "qr", { favorites: [], pickedId: "" });
    const qrBack = filterCardsForSide(CARD_DESIGNS, "qr", { favorites: [], pickedId: "" });

    expect(counts.all).toBe(CARD_DESIGNS.length);
    expect(counts.qr).toBeLessThan(CARD_DESIGNS.length);
    expect(qrFront.length).toBe(counts.qr);
    expect(qrBack.length).toBe(counts.qr);
    expect(qrFront.every(({ d }) => d.qr)).toBe(true);
    expect(qrBack.every(({ d }) => d.qr)).toBe(true);
    // Original indices in CARD_DESIGNS are preserved for display numbering
    for (const item of qrFront) {
      expect(CARD_DESIGNS[item.i]?.id).toBe(item.d.id);
    }
  });

  test("all, saved, and decided filters behave accurately per side", () => {
    const first = CARD_DESIGNS[0]!;
    const second = CARD_DESIGNS[1]!;

    const all = filterCardsForSide(CARD_DESIGNS, "all", { favorites: [], pickedId: "" });
    expect(all.length).toBe(CARD_DESIGNS.length);

    const savedFront = filterCardsForSide(CARD_DESIGNS, "saved", {
      favorites: [first.id],
      pickedId: "",
    });
    expect(savedFront.map((x) => x.d.id)).toEqual([first.id]);

    const decidedFront = filterCardsForSide(CARD_DESIGNS, "decided", {
      favorites: [],
      pickedId: first.id,
    });
    const decidedBack = filterCardsForSide(CARD_DESIGNS, "decided", {
      favorites: [],
      pickedId: second.id,
    });
    expect(decidedFront.map((x) => x.d.id)).toEqual([first.id]);
    expect(decidedBack.map((x) => x.d.id)).toEqual([second.id]);

    const decidedNone = filterCardsForSide(CARD_DESIGNS, "decided", {
      favorites: [],
      pickedId: "",
    });
    expect(decidedNone).toEqual([]);

    const counts = getCardFilterCounts(CARD_DESIGNS, {
      frontFavorites: [first.id],
      backFavorites: [first.id, second.id],
      pickedFront: first.id,
      pickedBack: second.id,
    });
    expect(counts.saved).toBe(3);
    expect(counts.decided).toBe(1);
  });
});

describe("parseShortlist mixed-pair persistence and legacy hydration", () => {
  test("round-trips distinct pickedFront and pickedBack IDs for a mixed card pair", () => {
    const frontId = "card-signature-blush";
    const backId = "card-midnight-glow";
    const serialized = JSON.stringify({
      ...EMPTY_SHORTLIST,
      linked: false,
      cards: [frontId],
      pickedFront: frontId,
      pickedBack: backId,
    });

    const parsed = parseShortlist(serialized);
    expect(parsed.linked).toBe(false);
    expect(parsed.cards).toEqual([frontId]);
    expect(parsed.pickedFront).toBe(frontId);
    expect(parsed.pickedBack).toBe(backId);
  });

  test("hydrates both pickedFront and pickedBack from cards[0] for legacy cards-only payloads", () => {
    const legacyPayload = JSON.stringify({
      cards: ["card-salon-frame"],
      linked: true,
      qrOn: false,
      logos: ["sparkle"],
    });

    const parsed = parseShortlist(legacyPayload);
    expect(parsed.cards).toEqual(["card-salon-frame"]);
    expect(parsed.pickedFront).toBe("card-salon-frame");
    expect(parsed.pickedBack).toBe("card-salon-frame");
    expect(parsed.frontFavorites).toEqual(["card-salon-frame"]);
    expect(parsed.backFavorites).toEqual(["card-salon-frame"]);
    expect(parsed.qrOn).toBe(false);
    expect(parsed.logos).toEqual(["sparkle"]);
  });

  test("ignores unknown card IDs and falls back cleanly", () => {
    const payloadWithUnknowns = JSON.stringify({
      cards: ["not-a-real-card", "card-berry-band"],
      pickedFront: "unknown-front",
      pickedBack: "card-foil-pill",
    });

    const parsed = parseShortlist(payloadWithUnknowns);
    expect(parsed.cards).toEqual(["card-berry-band"]);
    expect(parsed.pickedFront).toBe("card-berry-band");
    expect(parsed.pickedBack).toBe("card-foil-pill");

    const allUnknown = JSON.stringify({
      cards: ["bogus-1"],
      pickedFront: "bogus-2",
      pickedBack: "bogus-3",
    });
    const parsedUnknown = parseShortlist(allUnknown);
    expect(parsedUnknown.cards).toEqual([]);
    expect(parsedUnknown.pickedFront).toBe("");
    expect(parsedUnknown.pickedBack).toBe("");
  });

  test("handles cleared/unpicked payloads and missing or malformed JSON safely", () => {
    const cleared = parseShortlist(
      JSON.stringify({
        ...EMPTY_SHORTLIST,
        cards: [],
        pickedFront: "",
        pickedBack: "",
      }),
    );
    expect(cleared.cards).toEqual([]);
    expect(cleared.pickedFront).toBe("");
    expect(cleared.pickedBack).toBe("");

    expect(parseShortlist(null)).toEqual(EMPTY_SHORTLIST);
    expect(parseShortlist(undefined)).toEqual(EMPTY_SHORTLIST);
    expect(parseShortlist("{bad json")).toEqual(EMPTY_SHORTLIST);
  });
});
