// Layout templates for the card designs. This file holds layout code only: every word and the
// photo come from the private content pack at runtime, after the Oilgate ID check passes.
// Ported from the local prototype (job aj-20261221-215121-f107ca, commit c9d6676).
window.MT_LAYOUTS = function (copy, photoUrl) {
  const C = copy;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const T = {
    name: (cls = '') => `<p class="t-name ${cls}"><span class="ln">${esc(C.NAME_A)}</span> <span class="ln">${esc(C.NAME_B)}</span></p>`,
    nameRun: (cls = '') => `<p class="t-name ${cls}">${esc(C.NAME)}</p>`,
    role: (cls = '') => `<p class="t-role ${cls}">${esc(C.ROLE)}</p>`,
    tag: (cls = '') => `<p class="t-tag ${cls}">${esc(C.TAGLINE)}</p>`,
    svc: (cls = '') => `<p class="t-svc ${cls}">${esc(C.SERVICE)}</p>`,
    contacts: (cls = '') => `<ul class="t-contacts ${cls}"><li>${esc(C.WEB)}</li><li>${esc(C.EMAIL)}</li><li>${esc(C.PHONE)}</li><li>${esc(C.LOCATION)}</li></ul>`,
    photo: (cls = '', pos = '50% 20%') => `<img class="photo ${cls}" src="${photoUrl}" alt="${esc(C.PORTRAIT_ALT)}" style="object-position:${pos}" draggable="false">`
  };

  // ctx: { wm(cls) -> wordmark html, qr(cls) -> qr html or '' }
  const D = [
    {
      id: 'f01', orient: 'landscape', qr: false,
      front: () => `<div class="face f01f"><img class="flow-bg" src="${esc(C.FLOW_FRONT_URL || '/assets/cards/faith-flow-front-01.webp')}" alt="" aria-hidden="true" draggable="false"><div class="f01f-ov"><img class="f01f-logo" src="${esc(C.LOGO_DARK_URL || '/assets/brand/logo-faith-dark.png')}" alt="Loc'd In with Faith" draggable="false"><p class="f01f-name">${esc(C.NAME_A)} ${esc(C.NAME_B)}</p><p class="f01f-role">${esc(C.ROLE)}</p><p class="f01f-svc">${esc(C.SERVICE)}</p></div></div>`,
      back: () => `<div class="face f01b"><img class="flow-bg" src="${esc(C.FLOW_BACK_URL || '/assets/cards/faith-flow-back-01.webp')}" alt="" aria-hidden="true" draggable="false"><div class="f01b-ov"><div class="txt"><p class="t-name caps">${esc(C.NAME)}</p><p class="t-role">${esc(C.ROLE)}</p><p class="t-svc">${esc(C.SERVICE)}</p>${T.contacts()}</div><div class="f01-logo-mark"><img class="wm-logo" src="${esc(C.LOGO_LIGHT_URL || '/assets/brand/logo-faith-light.png')}" alt="Loc'd In with Faith" draggable="false"></div></div></div>`
    },
    {
      id: 'd01', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d01f">${x.wm('wm-vertical')}</div>`,
      back: (x) => `<div class="face d01b"><div class="panel"><div class="col-l">${T.photo('ph')}${T.name()}${T.role()}</div><div class="rule"></div><div class="col-r">${x.wm('wm-sm')}${T.tag()}${T.svc()}${T.contacts()}</div></div></div>`
    },
    {
      id: 'd02', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d02f">${x.wm('wm-xl')}${T.tag()}</div>`,
      back: (x) => `<div class="face d02b">${T.photo('ph', '50% 15%')}<div class="txt">${T.name()}${T.role()}${T.svc()}${T.contacts()}</div>${x.qr('qr-br')}</div>`
    },
    {
      id: 'd03', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d03f">${T.name('big')}${T.role()}<div class="hr"></div>${T.svc('caps')}${T.tag()}</div>`,
      back: (x) => `<div class="face d03b">${T.photo('ph')}<div class="txt">${x.wm('wm-sm')}${T.svc()}${T.contacts()}</div>${x.qr('qr-br')}</div>`
    },
    {
      id: 'd04', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d04f"><div class="band">${T.photo('ph')}</div><div class="txt">${x.wm('wm-sm')}${T.name('serif')}${T.role()}${T.svc()}</div></div>`,
      back: (x) => `<div class="face d04b"><div class="txt">${T.tag()}${T.contacts()}</div>${x.qr('qr-r')}</div>`
    },
    {
      id: 'd05', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d05f"><div class="inner">${T.name('caps')}${T.role()}<div class="dash"></div>${x.wm('wm-lg')}${T.svc()}${T.tag()}</div></div>`,
      back: (x) => `<div class="face d05b"><div class="inner"><div class="txt">${T.name()}${T.role()}${T.contacts()}</div>${T.photo('ph')}</div></div>`
    },
    {
      id: 'd06', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d06f">${x.wm('wm-lg')}${T.nameRun('caps')}${T.role()}${T.svc('caps')}${T.tag()}</div>`,
      back: (x) => `<div class="face d06b">${T.photo('ph')}<div class="txt">${T.svc()}${T.contacts()}</div>${x.qr('qr-br')}</div>`
    },
    {
      id: 'd07', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d07f"><div class="band"></div><div class="txt">${x.wm('wm-lg')}${T.nameRun()}${T.role()}<div class="hr"></div>${T.svc()}</div></div>`,
      back: (x) => `<div class="face d07b"><div class="band"></div>${T.photo('ph')}<div class="txt">${T.tag()}${T.contacts()}</div></div>`
    },
    {
      id: 'd08', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d08f"><div class="block"></div>${x.wm('wm-split')}<div class="txt">${T.name()}${T.role()}${T.svc()}${T.tag("foot")}</div></div>`,
      back: (x) => `<div class="face d08b"><div class="block"></div>${T.photo('ph')}<div class="txt">${T.contacts()}${T.tag()}</div></div>`
    },
    {
      id: 'd09', orient: 'portrait', qr: false,
      front: (x) => `<div class="face d09f">${x.wm('wm-lg')}<div class="sp"></div>${T.svc('big')}${T.tag('stack')}</div>`,
      back: (x) => `<div class="face d09b">${T.photo('ph')}${T.nameRun()}${T.role()}${T.contacts()}</div>`
    },
    {
      id: 'd10', orient: 'portrait', qr: true,
      front: (x) => `<div class="face d10f">${T.photo('ph')}${T.name('serif')}${T.role()}${x.wm('wm-sm')}</div>`,
      back: (x) => `<div class="face d10b">${T.tag()}${T.svc()}<div class="dash"></div>${T.contacts()}${x.qr('qr-c')}</div>`
    },
    {
      id: 'd11', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d11f">${x.wm('wm-xl')}${T.svc('serif')}${T.tag()}</div>`,
      back: (x) => `<div class="face d11b"><div class="txt">${T.nameRun('serif')}${T.role()}<div class="dash"></div>${T.contacts()}</div>${T.photo('ph')}</div>`
    },
    {
      id: 'd12', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d12f"><div class="inner">${x.wm('wm-spaced')}<div class="dash"></div>${T.nameRun()}${T.svc()}</div></div>`,
      back: (x) => `<div class="face d12b"><div class="inner">${T.photo('ph')}<div class="txt">${T.role()}${T.tag()}${T.contacts()}</div></div></div>`
    },
    {
      id: 'd13', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d13f">${x.wm('wm-sm')}${T.nameRun('caps')}${T.role()}${T.svc()}${T.tag()}</div>`,
      back: (x) => `<div class="face d13b">${T.photo('ph')}<div class="txt">${T.contacts()}</div>${x.qr('qr-br')}</div>`
    },
    {
      id: 'd14', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d14f"><div class="inner">${T.photo('ph')}<div class="txt">${x.wm('wm-stack')}${T.name()}${T.role()}</div></div></div>`,
      back: (x) => `<div class="face d14b">${x.wm('wm-md')}${T.tag()}${T.svc()}${T.contacts()}${x.qr('qr-br')}</div>`
    },
    {
      id: 'd15', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d15f"><div class="inner">${T.photo('ph')}<div class="txt">${x.wm('wm-stack')}${T.name()}${T.role()}</div></div></div>`,
      back: (x) => `<div class="face d15b">${x.wm('wm-md')}<div class="dash"></div>${T.tag()}${T.svc()}${T.contacts()}</div>`
    },
    {
      id: 'd16', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d16f">${x.wm('wm-lg')}<div class="row">${T.photo('ph')}<div class="txt">${T.name()}${T.role()}${T.svc()}</div></div></div>`,
      back: (x) => `<div class="face d16b">${T.tag()}<div class="hr"></div>${T.contacts()}${x.qr('qr-br')}</div>`
    },
    {
      id: 'd17', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d17f">${x.wm('wm-xl')}${T.svc('caps')}${T.tag('foot')}</div>`,
      back: (x) => `<div class="face d17b"><div class="inner"><div class="txt">${T.name()}${T.role()}${T.contacts()}</div>${T.photo('ph')}</div></div>`
    },
    {
      id: 'd18', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d18f"><div class="txt">${T.name('serif')}${T.role()}<div class="hr"></div>${T.svc()}${T.contacts()}</div>${T.photo('ph', '45% 20%')}</div>`,
      back: (x) => `<div class="face d18b">${x.wm('wm-xl')}${T.tag()}</div>`
    },
    {
      id: 'd19', orient: 'landscape', qr: false,
      front: (x) => `<div class="face d19f">${x.wm('wm-xl')}${T.svc('caps')}${T.tag()}</div>`,
      back: (x) => `<div class="face d19b"><div class="txt">${T.name()}${T.role()}${T.tag()}${T.contacts()}</div>${T.photo('ph', '40% 20%')}</div>`
    },
    {
      id: 'd20', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d20f">${x.wm('wm-xl')}${T.svc('caps')}${T.tag()}</div>`,
      back: (x) => `<div class="face d20b">${T.photo('ph')}<div class="txt">${T.name()}${T.role()}${T.contacts()}</div>${x.qr('qr-br')}</div>`
    },
    {
      id: 'd21', orient: 'landscape', qr: true,
      front: (x) => `<div class="face d21f">${x.wm('wm-lg')}<div class="hr"></div>${T.nameRun()}${T.role()}${T.svc()}</div>`,
      back: (x) => `<div class="face d21b">${T.photo('ph')}<div class="txt">${T.tag()}${T.contacts()}</div>${x.qr('qr-br')}</div>`
    }
  ];

    const MARKS = {
    none: { label: 'No Logo', svg: '' },
    dot: { label: 'Micro Dot', svg: '<circle cx="12" cy="12" r="2.6" fill="currentColor"/>' },
    line: { label: 'Short Line', svg: '<line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" stroke-width="1.6"/>' },
    double: { label: 'Double Line', svg: '<line x1="6" y1="10" x2="18" y2="10" stroke="currentColor" stroke-width="1.4"/><line x1="6" y1="14" x2="18" y2="14" stroke="currentColor" stroke-width="1.4"/>' },
    ring: { label: 'Open Ring', svg: '<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
    square: { label: 'Small Square', svg: '<rect x="7.5" y="7.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.5"/>' }
  };
  const byId = {};
  for (const d of D) byId[d.id] = d;
  return { layouts: byId, marks: MARKS };
};
