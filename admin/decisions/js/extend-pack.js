window._mtEsc = (s) => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
window.MT_EXTEND_PACK = function extendPack(built, designs, C, photoUrl, qrUrl) {
  const title = C.WORDMARK,
    A = { m: photoUrl, qr: qrUrl };
  const copy = [
    C.NAME,
    C.ROLE,
    C.TAGLINE.toLowerCase().replace(/(^|[.] )(.)/g, (_, s, c) => s + c.toUpperCase()),
    C.SERVICE,
    C.WEB,
    C.EMAIL,
    C.PHONE,
    C.LOCATION,
  ];
  const extras = [
    ["studio1", "Quiet pulse", "M4 51H25Q31 51 35 35T45 51T55 51T65 51Q69 60 74 51H96"],
    [
      "studio2",
      "Two hemispheres",
      "M44 83C3 75 4 30 35 19Q44 15 44 27V64C21 60 24 39 32 37M56 83C97 75 96 30 65 19Q56 15 56 27V64C79 60 76 39 68 37",
    ],
    ["studio3", "First light", "M7 66H93M22 57A28 28 0 0 1 78 57M34 79H66M50 12V18M12 29L18 34M88 29L82 34"],
    ["studio5", "Shelter", "M11 81V51A39 39 0 1 1 89 51V81M27 81V51A23 23 0 1 1 73 51V81M43 81V51Q50 36 57 51V81"],
  ];
  for (const [key, label, path] of extras)
    built.marks[key] = {
      label,
      svg:
        '<path transform="scale(.24)" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="4" d="' +
        path +
        '"/>',
    };
  function mark(j, x, y, w, c) {
    if (!j || !j.svg) return "";
    return `<svg x="${x - w / 2}" y="${y - w / 2}" width="${w}" height="${w}" color="${c}" viewBox="0 0 24 24">${j.svg}</svg>`;
  }
  const names = Array.from({length: 20}, (_, i) => "Studio " + String(i+1).padStart(2, "0"));
  const palettes = [
    ["#37362d", "#fcf6ea", "#c79268"],
    ["#223f39", "#eaf1e7", "#98baa6"],
    ["#502f3a", "#fff1ed", "#db9880"],
    ["#23394b", "#eff4f7", "#95b8cd"],
  ];
  const qrIds = [2, 5, 10, 15, 18];
  const rect = (x, y, w, h, c, r = 0) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" rx="${r}"/>`;
  const pic = (src, x, y, w, h, fit = "meet") =>
    `<image href="${src}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${fit}"/>`;
  const ctx = document.createElement("canvas").getContext("2d");
  function type(s, x, y, w, z, c, a = "middle", family = "Arial, sans-serif", weight = 400) {
    ctx.font = weight + " " + z + "px " + family;
    const size = Math.min(z, (z * w) / ctx.measureText(s).width);
    return `<text x="${x}" y="${y}" font-size="${size}" font-family="${family}" font-weight="${weight}" text-anchor="${a}" fill="${c}">${window._mtEsc(s)}</text>`;
  }
  const svg = (s, label) =>
    `<svg width="100%" height="100%" viewBox="0 0 700 400" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
  function pair(n, j, az, showQr) {
    let [ink, paper, accent] = palettes[(n - 1) % 4],
      dark = [2, 4, 6, 7, 10, 12, 15, 16, 19, 20].includes(n),
      bg = dark ? ink : paper,
      fg = dark ? paper : ink;
    let front = rect(0, 0, 700, 400, bg),
      back = rect(0, 0, 700, 400, paper);
    const path = (d, c, sw = 0) => `<path d="${d}" fill="${sw ? "none" : c}" stroke="${c}" stroke-width="${sw}"/>`;
    const ring = (x, y, r, c, sw = 0) =>
      `<circle cx="${x}" cy="${y}" r="${r}" fill="${sw ? "none" : c}" stroke="${c}" stroke-width="${sw}"/>`;
    const frame = (d, c) => path(`M${d} ${d}H${700 - d}V${400 - d}H${d}Z`, c, 2);
    let serif = "Georgia, Times New Roman, serif",
      sans = "Arial, sans-serif",
      font = [1, 3, 6, 8, 9, 12, 14, 17, 20].includes(n) ? serif : sans;
    let word = title + (az ? " " + C.AZ : ""),
      sub = copy[3];
    function lock(x, y, w, a = "middle", size = 65) {
      return (
        type(word, x, y, w, size, fg, a, font, font === sans ? 700 : 400) +
        type(sub, x, y + 49, w, 30, fg, a, sans, 400)
      );
    }
    const em = (x, y, w) => mark(j, x, y, w * 0.51, fg);
    switch (n) {
      case 1:
        front += lock(46, 109, 608, "start", 82) + em(554, 289, 192) + rect(46, 324, 200, 5, accent);
        break;
      case 2:
        if (!j.svg) {
          front += rect(0, 0, 700, 32, accent) + lock(350, 207, 610) + rect(0, 368, 700, 32, accent);
          break;
        }
        front +=
          rect(462, 0, 238, 400, accent) +
          rect(478, 55, 205, 290, paper, 103) +
          mark(j, 580, 200, 94, ink) +
          lock(38, 193, 392, "start");
        break;
      case 3:
        front += path("M115 180C115 -25 585 -25 585 180", accent, 4) + em(350, 126, 196) + lock(350, 255, 613);
        break;
      case 4:
        front += em(115, 101, 155) + path("M43 175H657", accent, 3) + lock(657, 275, 612, "end", 78);
        break;
      case 5:
        front +=
          rect(0, 0, 105, 400, accent) +
          ring(103, 200, 27, paper) +
          em(229, 106, 166) +
          lock(150, 262, 505, "start", 70);
        break;
      case 6:
        front += ring(350, 441, 171, accent) + lock(350, 125, 600) + mark(j, 350, 327, 79, ink);
        break;
      case 7:
        front +=
          rect(0, 0, 34, 400, accent) +
          rect(44, 0, 3, 400, accent) +
          lock(85, 280, 572, "start", 84) +
          em(177, 106, 180);
        break;
      case 8:
        front += rect(0, 0, 700, 148, ink) + mark(j, 350, 74, 95, paper) + lock(350, 268, 605);
        break;
      case 9:
        front += frame(19, ink) + frame(28, accent) + em(350, 126, 208) + lock(350, j.svg ? 256 : 205, 575);
        break;
      case 10:
        if (!j.svg) {
          front += path("M0 0H150L36 400H0Z", accent) + lock(174, 192, 486, "start");
          break;
        }
        front +=
          path("M0 0H282L191 400H0Z", paper) +
          mark(j, 113, 190, 106, ink) +
          lock(278, 198, 389, "start");
        break;
      case 11:
        front +=
          path("M468 37V363", ink, 2) +
          lock(431, 195, 396, "end") +
          em(582, 200, 176) +
          rect(469, 40, 185, 8, accent);
        break;
      case 12:
        front +=
          Array.from({ length: 7 }, (_, i) =>
            path(
              "M0 " +
                (285 + i * 17) +
                "Q205 " +
                (180 + i * 26) +
                " 400 " +
                (297 + i * 16) +
                "T750 " +
                (280 + i * 17),
              accent,
              2,
            ),
          ).join("") +
          lock(46, 126, 456, "start") +
          em(605, 82, 130);
        break;
      case 13:
        front +=
          ring(177, 198, 143, accent) +
          ring(177, 198, 124, paper) +
          em(177, 198, 217) +
          lock(347, 195, 322, "start");
        break;
      case 14:
        front +=
          path("M35 119V35H144M556 365H665V281", accent, 6) + em(525, 111, 204) + lock(77, 259, 536, "start", 74);
        break;
      case 15:
        front +=
          path("M0 340H143V312H290V284H436V256H700V400H0Z", accent) +
          lock(46, 113, 603, "start", 76) +
          mark(j, 570, 321, 83, ink);
        break;
      case 16:
        front += rect(0, 111, 700, 184, paper) + mark(j, 350, 56, 70, fg);
        fg = ink;
        front += lock(350, 202, 617, "middle", 78);
        break;
      case 17:
        front +=
          '<ellipse cx="350" cy="200" rx="321" ry="174" fill="none" stroke="' +
          ink +
          '" stroke-width="2"/>' +
          em(350, 119, 162) +
          lock(350, 233, 531);
        break;
      case 18:
        front +=
          path("M40 133H660M40 296H660M476 35V133", ink, 2) +
          em(568, 82, 146) +
          lock(41, 218, 611, "start", 82) +
          rect(40, 328, 98, 12, accent);
        break;
      case 19:
        front +=
          path("M0 0H302L0 205Z", paper) +
          path("M700 400H427L700 256Z", accent) +
          mark(j, 93, 66, 67, ink) +
          lock(645, 233, 531, "end", 70);
        break;
      case 20:
        front +=
          Array.from({ length: 12 }, (_, i) => ring(702, 390, 65 + i * 14, accent, 2)).join("") +
          em(148, 91, 184) +
          lock(43, 238, 430, "start", 60);
        break;
    }
    let qr = showQr && qrIds.includes(n),
      right = [2, 4, 7, 9, 11, 14, 15, 18, 20].includes(n);
    let cx = right ? 562 : 138,
      tx = right ? 45 : 287,
      align = n % 3 === 0 ? "middle" : right && n % 2 ? "end" : "start";
    let width = 368,
      ax = tx + (align === "middle" ? 184 : align === "end" ? 368 : 0);
    let inverse = [3, 8, 11, 16, 19].includes(n),
      color = inverse ? paper : ink;
    if (inverse) back = rect(0, 0, 700, 400, ink);
    let artX = right ? 430 : 0;
    if ([2, 5, 7, 10, 12, 15, 19].includes(n)) back += rect(artX, 0, 270, 400, ink);
    if ([1, 4, 11, 18].includes(n) || (n === 6))
      back += rect(right ? 435 : 265, 37, n === 4 ? 8 : 2, 326, accent);
    if ([9, 13, 17].includes(n)) back += frame(15, accent);
    if ([3, 8, 14, 16, 20].includes(n)) back += rect(0, n === 14 ? 380 : 0, 700, 20, accent);
    {
      let w = qr ? 128 : n % 3 === 0 ? 195 : 207,
        y = qr ? 26 : 200 - w / 2;
      let radius = qr ? 14 : n % 3 === 0 ? w / 2 : n % 3 === 1 ? 0 : 44;
      back +=
        '<defs><clipPath id="clip' +
        n +
        '">' +
        rect(cx - w / 2, y, w, w, "white", radius) +
        '</clipPath></defs><g clip-path="url(#clip' +
        n +
        ')">' +
        pic(A.m, cx - w / 2, y, w, w) +
        "</g>";
      if (qr && showQr) back += '<g class="studio-qr">' + pic(A.qr, cx - 99, 171, 198, 198) + "</g>";
      let order =
        n % 4 === 0
          ? [2, 0, 1, 6, 4, 5, 7]
          : n % 4 === 1
            ? [0, 1, 2, 4, 5, 6, 7]
            : n % 4 === 2
              ? [0, 1, 2, 6, 5, 4, 7]
              : [2, 0, 1, 4, 6, 5, 7];
      order.forEach((idx, i) => {
        back += type(
          copy[idx],
          ax,
          [70, 111, 157, 232, 269, 309, 348][i],
          width,
          idx === 2 ? 29 : idx === 6 ? 26 : 22,
          color,
          align,
          idx === 2 ? serif : sans,
          idx === 0 || idx === 6 ? 700 : 400,
        );
      });
      back += rect(tx, 188, n % 2 ? width : 103, 3, accent);
    }
    return [svg(front, "Front"), svg(back, "Back")];
  }
  names.forEach((name, i) => {
    const n = i + 1,
      id = "studio" + n;
    if (built.layouts[id]) throw new Error("Duplicate layout");
    const qr = qrIds.includes(n);
    const faces = (x) => {
      const pv = x.pv;
      return x.studioFaces ||= pair(n, built.marks[pv.logo] || built.marks.none, pv.az, pv.qr);
    };
    built.layouts[id] = { front: (x) => faces(x)[0], back: (x) => faces(x)[1] };
    designs.push({
      id,
      title: name,
      orient: "landscape",
      qr,
      palette: "Studio collection",
      sources: ["Private practice content pack"],
    });
  });
}
