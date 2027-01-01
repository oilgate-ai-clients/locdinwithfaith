(function(){
  try {
    if (/(?:\?|&)embed=1(?:&|$)/.test(location.search)) {
      document.documentElement.classList.add('embed-mode');
      var _sendH = function () {
        var el = document.getElementById('app') || document.body;
        var h = Math.max(el ? el.scrollHeight : 0, document.body ? document.body.scrollHeight : 0);
        if (h > 100 && window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'oilgate-decisions-height', height: Math.ceil(h) + 12 }, '*');
        }
      };
      if (window.ResizeObserver) new ResizeObserver(_sendH).observe(document.documentElement);
      window.addEventListener('load', _sendH);
      window.addEventListener('resize', _sendH);
      setInterval(_sendH, 600);
    }
  } catch (e) {}
})();
(function(){
'use strict';
const A=window.MT_AUTH,cfg=window.MT_CONFIG||{},app=document.getElementById('app'),live=document.getElementById('live');
const say=(m)=>{live.textContent='';setTimeout(()=>{live.textContent=m;},30);};
const esc=(s)=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const STAR='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.7 6.3.9-4.5 4.4 1.1 6.2L12 17l-5.7 3 1.1-6.2-4.5-4.4 6.3-.9z"/></svg>';
const IC_SL='<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="4" y="3" width="10" height="12" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M1.5 5v8M16.5 5v8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const IC_GR='<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="10" y="2" width="6" height="6" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="2" y="10" width="6" height="6" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="10" y="10" width="6" height="6" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const IC_SZ='<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2" y="3" width="14" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="7.5" y="9" width="8.5" height="6" rx="1.2" fill="var(--bg)" stroke="currentColor" stroke-width="1.5"/></svg>';
const IC_LK='<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M6.5 9.5l3-3M5 7l-1.5 1.5a2.8 2.8 0 004 4L9 11M11 9l1.5-1.5a2.8 2.8 0 00-4-4L7 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

let pack=null,profile=null,acct=null,saveTimer=null,syncMsg='',activeFilter='all',viewMode='slider',linked=true;
let bootEpoch=0;
let frontIdx=0,backIdx=0,scrollTickF=null,scrollTickB=null,syncingScroll=false,markScrollLeft=0,markRailTouched=false;
let state={shortlist:[],preview:{logo:'none',az:false,qr:false},decisions:{}};

function normState(raw){
  const o=raw&&typeof raw==='object'?raw:{};
  const p=o.preview&&typeof o.preview==='object'?o.preview:{};
  const d=o.decisions&&typeof o.decisions==='object'&&!Array.isArray(o.decisions)?Object.assign({},o.decisions):{};
  const sl=Array.isArray(o.shortlist)?o.shortlist.filter(x=>typeof x==='string'&&/^[a-z0-9_-]{1,32}$/i.test(x)):[];
  const logo=typeof p.logo==='string'&&p.logo?p.logo:(typeof d.logo==='string'&&d.logo?d.logo:'none');
  if(!d.front_card&&typeof d.card==='string'&&d.card)d.front_card=d.card;
  if(!d.back_card&&typeof d.card==='string'&&d.card)d.back_card=d.card;
  return{shortlist:[...new Set(sl)],preview:{logo,az:false,qr:Boolean(p.qr)},decisions:d};
}
const kFor=(k)=>`mt.v3.${acct}.${k}`;
const rLocal=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(kFor(k)));return v==null?d:v;}catch{return d;}};
const wLocal=(k,v)=>{try{localStorage.setItem(kFor(k),JSON.stringify(v));}catch{}};
async function acctHash(e){const s=String(e||'unknown').trim().toLowerCase();try{const b=new TextEncoder().encode(s);const h=await crypto.subtle.digest('SHA-256',b);return[...new Uint8Array(h)].slice(0,8).map((x)=>x.toString(16).padStart(2,'0')).join('');}catch{let x=0;for(let i=0;i<s.length;i++)x=(x*31+s.charCodeAt(i))>>>0;return x.toString(16).padStart(8,'0');}}
function initials(){const n=(profile&&(profile.name||profile.email))||'';const p=n.replace(/@.*/,'').split(/[\s._-]+/).filter(Boolean);return((p[0]||'?')[0]+(p[1]?p[1][0]:'')).toUpperCase();}
const site=()=>'https://'+String(pack.copy.WEB).toLowerCase();

function sideKey(side,id){return (side==='back'?'b-':'f-')+id;}
function hasSideStar(side,id){return state.shortlist.includes(sideKey(side,id))||state.shortlist.includes(id);}
function toggleSideStar(side,id){
  const k=sideKey(side,id),other=sideKey(side==='back'?'front':'back',id);
  const leg=state.shortlist.indexOf(id);
  if(leg>=0){
    state.shortlist.splice(leg,1);
    if(!state.shortlist.includes(other))state.shortlist.push(other);
  }else{
    const i=state.shortlist.indexOf(k);
    if(i>=0)state.shortlist.splice(i,1);else state.shortlist.push(k);
  }
  persist();renderUI();
}
function pickedPair(){
  const d=state.decisions||{};
  return{f:d.front_card||d.card||'',b:d.back_card||d.card||''};
}
function isPairPicked(fid,bid){const p=pickedPair();return !!(fid&&bid&&p.f===fid&&p.b===bid);}
function togglePickPair(fid,bid){
  if(isPairPicked(fid,bid)){
    state.decisions.card='';state.decisions.front_card='';state.decisions.back_card='';
  }else{
    state.decisions.front_card=fid||'';
    state.decisions.back_card=bid||'';
    state.decisions.card=fid||'';
  }
  persist();renderUI();
}
function header(on){
  const fx=cfg.fixtureLabel?`<p class="fixture" role="note">${esc(cfg.fixtureLabel)}</p>`:'';
  const ac=on?`<div class="acct"><button type="button" class="acct-btn" id="acct-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="acct-menu" aria-label="Account">${esc(initials())}</button><div class="acct-menu" id="acct-menu" role="menu" hidden><div class="acct-who">${profile&&profile.name?`<p class="acct-name">${esc(profile.name)}</p>`:''}${profile&&profile.email?`<p class="acct-email">${esc(profile.email)}</p>`:''}</div><button type="button" role="menuitem" class="acct-item" id="sign-out">Sign Out</button></div></div>`:'';
  let hMk='',hFont='sans';if(on&&pack&&pack.marks){const pk=state&&state.preview&&state.preview.logo||'none';const m=pack.marks[pk]||pack.marks.none;if(m&&m.svg)hMk=`<svg class="brand-mark" viewBox="0 0 24 24" aria-hidden="true">${m.svg}</svg>`;const fl=filteredFor('front');const fc=fl[frontIdx];const fid=fc&&fc.d&&fc.d.id||'';if(/^(d01|d02|d12)$/.test(fid))hFont='serif';else if(/^(d05|d06|d07|d08|d10|d11|d15|d16|d17|d18|d19|d20)$/.test(fid))hFont='display';}const bTag=on?'h1':'p';return `${fx}<header class="top"><span class="top-sp"></span><${bTag} class="brand brand-${hFont}">${hMk}<span class="brand-wm">${esc(cfg.brand||"Decisions")}</span></${bTag}><div class="top-right">${ac}</div></header>`;
}
function bindHdr(){
  const b=document.getElementById('acct-btn');if(!b)return;const m=document.getElementById('acct-menu');
  const close=()=>{m.hidden=true;b.setAttribute('aria-expanded','false');};
  b.onclick=(e)=>{e.stopPropagation();const o=m.hidden;m.hidden=!o;b.setAttribute('aria-expanded',String(o));if(o)document.getElementById('sign-out').focus();};
  m.onkeydown=(e)=>{if(e.key==='Escape'){close();b.focus();}};
  document.onclick=(e)=>{if(!e.target.closest('.acct'))close();};
  document.getElementById('sign-out').onclick=doSignOut;
}
function page(body,on,mainCls){const cls=mainCls?` class="${mainCls}"`:'';app.innerHTML=`${header(on)}<main id="main"${cls} tabindex="-1">${body}</main>`;bindHdr();}
let checkTimer=null;
function clearCheckTimer(){if(checkTimer){clearTimeout(checkTimer);checkTimer=null;}}
function setCheckStep(t){const el=document.getElementById('chk-step');if(el)el.textContent=t;}
function viewSignIn(note){clearCheckTimer();page(`<section class="center"><h1>Sign In</h1><p class="notice" id="sign-in-err" role="alert"${note?'':' hidden'}>${note?esc(note):''}</p><button type="button" class="primary" id="sign-in">Continue With OG-ID</button></section>`,false);const btn=document.getElementById('sign-in'),errEl=document.getElementById('sign-in-err');const reset=()=>{if(!btn)return;btn.disabled=false;btn.removeAttribute('aria-busy');btn.textContent='Continue With OG-ID';};const showErr=(msg,url)=>{reset();if(!errEl)return;errEl.hidden=false;errEl.innerHTML=esc(msg)+(url?` <a href="${esc(url)}">Tap here to continue</a>.`:'');};window.addEventListener('pageshow',reset,{once:true});btn.onclick=()=>{btn.disabled=true;btn.setAttribute('aria-busy','true');btn.textContent='Opening OG-ID\u2026';if(errEl&&!note){errEl.hidden=true;errEl.textContent='';}try{const res=A.startSignIn();if(res&&res.ok)return;if(res&&res.error==='not_configured'){viewNotReady();return;}if(res&&res.error==='admin_sign_in_required'&&res.url){window.location.assign(res.url);return;}showErr('Could not open OG-ID automatically.',res&&res.url);}catch(e){showErr('Could not start OG-ID sign-in. Please try again.');}};}
function viewChecking(msg){clearCheckTimer();page(`<section class="center" aria-busy="true"><h1>Checking Access</h1><p id="chk-step">${esc(msg||'One moment while we confirm your OG-ID.')}</p><div id="chk-fallback" hidden><p class="notice" role="alert">This is taking longer than expected. Check your connection and try again.</p><button type="button" class="primary" id="chk-retry">Try Again</button><p class="fine"><button type="button" class="acct-item" id="chk-out">Sign Out</button></p></div></section>`,false);const fb=document.getElementById('chk-fallback'),rb=document.getElementById('chk-retry'),ob=document.getElementById('chk-out');if(rb)rb.onclick=()=>boot();if(ob)ob.onclick=doSignOut;checkTimer=setTimeout(()=>{if(fb)fb.hidden=false;},15000);}
function viewDenied(){clearCheckTimer();page(`<section class="center"><h1>No Access</h1><p>This OG-ID account hasn't been given access to ${esc(cfg.brand||"Decisions")} Decisions. If you think it should have, ask the person who invited you.</p><button type="button" class="primary" id="denied-out">Sign Out</button></section>`,false);document.getElementById('denied-out').onclick=doSignOut;}
function viewNotReady(reason){clearCheckTimer();const detail=reason?` (${esc(reason)})`:'';page(`<section class="center"><h1>Couldn't Load Decisions</h1><p>Decisions couldn't finish loading right now${detail}. Please try again or sign out and back in.</p><button type="button" class="primary" id="nr-retry">Try Again</button><p class="fine"><button type="button" class="acct-item" id="nr-out">Sign Out</button></p></section>`,false);document.getElementById('nr-retry').onclick=()=>boot();document.getElementById('nr-out').onclick=doSignOut;}
function viewSignedOut(){clearCheckTimer();page(`<section class="center"><h1>Signed Out</h1><p>You're signed out on this device. Your saved choices stay linked to your OG-ID account.</p><a class="primary" href="#/sign-in">Sign In Again</a></section>`,false);}
function closeProtectedView(toSignedOut){bootEpoch+=1;if(A&&typeof A.invalidate==='function')A.invalidate();clearTimeout(saveTimer);saveTimer=null;pack=null;profile=null;acct=null;if(toSignedOut){history.replaceState(null,'',location.pathname+'#/signed-out');viewSignedOut();}else{viewSignIn();}}
async function doSignOut(){closeProtectedView(true);say('Signed out');await A.signOut();}

async function loadPack(){
  const g=async(f)=>{const r=await A.api('/content/'+f);if(!r.ok){const e=new Error('content');e.status=r.status;throw e;}return r;};
  const [copy,designs,photo,qr]=await Promise.all([g('copy.json').then(r=>r.json()),g('designs.json').then(r=>r.json()),g('portrait.jpg').then(r=>r.blob()),g('qr-provisional.svg').then(r=>r.blob())]);
  const photoUrl=URL.createObjectURL(photo),qrUrl=URL.createObjectURL(qr),built=window.MT_LAYOUTS(copy,photoUrl);
  if(window.MT_EXTEND_PACK)try{window.MT_EXTEND_PACK(built,designs,copy,photoUrl,qrUrl);}catch(e){}
  return{copy,designs:designs.filter(d=>built.layouts[d.id]),layouts:built.layouts,marks:built.marks,photoUrl,qrUrl};
}
async function loadState(){
  const local=rLocal('state',null);if(local&&typeof local==='object')state=normState(local);
  try{
    const r=await A.api('/decisions');
    if(r.ok){const j=await r.json();state=normState(j);wLocal('state',state);syncMsg=j&&j.updated_at?'Synced':'';}
  }catch{state=normState(state);syncMsg='Device copy';}
}
function persist(){
  wLocal('state',state);syncMsg='Saving\u2026';updSync();
  clearTimeout(saveTimer);
  saveTimer=setTimeout(async()=>{
    try{
      const r=await A.api('/decisions',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});
      syncMsg=r.ok?'Saved':'Saved locally';
    }catch{syncMsg='Saved locally';}
    updSync();
  },320);
}
function updSync(){const el=document.getElementById('sync-pill');if(el)el.textContent=syncMsg;}
function wmFn(pv){const p=pv&&typeof pv==='object'?pv:{logo:'none',az:false,qr:false};const marks=pack&&pack.marks||{none:{svg:''}};return(cls)=>{const m=marks[p.logo]||marks.none||{svg:''};const mk=m.svg?`<svg class="mark" viewBox="0 0 24 24" aria-hidden="true">${m.svg}</svg>`:'';const az='';return `<span class="wm ${cls}">${mk}<span class="wm-t">${esc(pack.copy.WORDMARK||'')}</span>${az}</span>`;};}
function cardCtx(d){const pv=(state&&state.preview&&typeof state.preview==='object')?state.preview:{logo:'none',az:false,qr:false};const pvNoAz=Object.assign({},pv,{az:false});return{pv:pvNoAz,wm:wmFn(pvNoAz),qr:(cls)=>(pv.qr&&d&&d.qr)?`<span class="qr ${cls}"><img src="${pack.qrUrl}" alt="Provisional QR code"></span>`:''};}
function filteredFor(side){
  const pk=pickedPair(),pid=side==='back'?pk.b:pk.f;
  return pack.designs.map((d,i)=>({d,i})).filter(({d})=>{
    if(activeFilter==='saved')return hasSideStar(side,d.id);
    if(activeFilter==='qr')return !!d.qr;
    if(activeFilter==='decided')return pid===d.id;
    return true;
  });
}
function counts(){
  let sf=0,sb=0;
  pack.designs.forEach(d=>{if(hasSideStar('front',d.id))sf++;if(hasSideStar('back',d.id))sb++;});
  const qr=pack.designs.filter(d=>d.qr).length,pk=pickedPair(),dec=(pk.f||pk.b)?1:0;
  return{all:pack.designs.length,saved:Math.max(sf,sb),savedPair:sf+sb,qr,decided:dec};
}
function slideHTML(item,side){
  const {d,i}=item,L=pack.layouts[d.id],ctx=cardCtx(d),on=hasSideStar(side,d.id),lbl=side==='back'?'Back':'Front';
  const html=side==='back'?L.back(ctx):L.front(ctx);
  return `<article class="slide" data-side="${side}" data-id="${d.id}"><div class="face-wrap" data-inspect="${d.id}" data-side="${side}" tabindex="0" role="button" aria-label="Inspect ${esc(d.title)}, ${lbl.toLowerCase()}"><div class="card ${d.orient}" data-side="${side}" role="img" aria-label="${esc(d.title)}, ${lbl.toLowerCase()}">${html}</div></div><div class="side-cap"><button type="button" class="side-title" data-inspect="${d.id}" data-side="${side}"><span class="cap-num">${String(i+1).padStart(2,'0')}</span>${esc(d.title)}</button><button type="button" class="star-btn" data-star="${d.id}" data-side="${side}" aria-pressed="${on}" aria-label="${on?'Remove':'Save'} ${lbl.toLowerCase()} star">${STAR}</button></div></article>`;
}
function updateMarkChevrons(rail){
  const prev=document.getElementById('mark-prev'),next=document.getElementById('mark-next');
  if(!rail||!prev||!next)return;
  const overflows=rail.scrollWidth>rail.clientWidth+2;
  prev.hidden=!overflows;
  next.hidden=!overflows;
  if(overflows){
    prev.disabled=rail.scrollLeft<=1;
    next.disabled=rail.scrollLeft+rail.clientWidth>=rail.scrollWidth-1;
  }
}
function centerMarkPill(rail,force){
  if(!rail)return;
  if(!force&&markRailTouched){rail.scrollLeft=markScrollLeft;updateMarkChevrons(rail);return;}
  const act=rail.querySelector('.seg-opt[aria-pressed="true"]');
  if(!act){updateMarkChevrons(rail);return;}
  const target=Math.max(0,act.offsetLeft-(rail.clientWidth-act.offsetWidth)/2);
  rail.scrollLeft=target;
  markScrollLeft=rail.scrollLeft;
  updateMarkChevrons(rail);
}
function renderUI(){
  const prevMr=document.querySelector('.seg-marks.dial-rail');
  if(prevMr)markScrollLeft=prevMr.scrollLeft;
  state=normState(state);
  const fList=filteredFor('front'),bList=filteredFor('back'),c=counts();
  if(frontIdx>=fList.length)frontIdx=Math.max(0,fList.length-1);
  if(backIdx>=bList.length)backIdx=Math.max(0,bList.length-1);
  const fCur=fList[frontIdx]||null,bCur=bList[backIdx]||null;
  const isPicked=fCur&&bCur&&isPairPicked(fCur.d.id,bCur.d.id);
  const atStart=frontIdx<=0&&backIdx<=0;
  const atEnd=frontIdx>=Math.max(0,fList.length-1)&&backIdx>=Math.max(0,bList.length-1);
  const pv=state.preview,markKeys=Object.keys(pack.marks);
  const strip=`<div class="strip"><div class="filters" role="group" aria-label="Filter cards">${[['all','All',c.all],['saved','Saved',c.savedPair],['qr','QR',c.qr],['decided','Decided',c.decided]].map(([k,lbl,n])=>`<button type="button" class="ftab" data-filter="${k}" aria-pressed="${activeFilter===k}">${lbl}<span class="fc">${n}</span></button>`).join('')}</div><div class="strip-right"><div class="vtoggle" role="group" aria-label="View mode"><button type="button" class="vbtn" data-mode="slider" aria-pressed="${viewMode==='slider'}" aria-label="Slider view">${IC_SL}</button><button type="button" class="vbtn" data-mode="grid" aria-pressed="${viewMode==='grid'}" aria-label="Grid view">${IC_GR}</button></div></div></div>`;
  let body='';
  if(!fList.length&&!bList.length){
    body=`<div class="empty-box">No cards match this filter yet.</div>`;
  }else if(viewMode==='slider'){
    const fTrack=fList.length?`<div class="track" id="track-f" aria-label="Front designs">${fList.map(x=>slideHTML(x,'front')).join('')}</div>`:`<div class="empty-box">No saved fronts yet.</div>`;
    const bTrack=bList.length?`<div class="track" id="track-b" aria-label="Back designs">${bList.map(x=>slideHTML(x,'back')).join('')}</div>`:`<div class="empty-box">No saved backs yet.</div>`;
    const navLabel=(fCur&&bCur)?(fCur.d.id===bCur.d.id?`${String(fCur.i+1).padStart(2,'0')} / ${pack.designs.length}`:`F${String(fCur.i+1).padStart(2,'0')} + B${String(bCur.i+1).padStart(2,'0')}`):'\u2014';
    const pickText=isPicked?'&#10003; Picked':(fCur&&bCur&&fCur.d.id!==bCur.d.id?'Pick Pair':'Pick Card');
    const fHead=`<div class="track-head"><span class="side-tag">Front</span></div>`;const linkDiv=`<div class="link-divider"><span class="ld-sp"></span><button type="button" class="link-btn" id="link-btn" aria-pressed="${linked}" title="Lock Front and Back together">${IC_LK}<span>${linked?'Linked':'Mix'}</span></button><span class="side-tag">Back</span></div>`;body=`<section class="deck-group size-life">${fHead}${fTrack}${linkDiv}${bTrack}</section><section class="controls dial-dock"><div class="nav-row"><button type="button" class="pick-btn" id="pick-btn" ${!(fCur&&bCur)?'disabled':''} aria-pressed="${!!isPicked}">${pickText}</button><span class="sync-pill" id="sync-pill">${esc(syncMsg)}</span><div class="pager"><button type="button" class="pbtn" id="prev-btn" aria-label="Previous"${atStart?' disabled':''}>&#8249;</button><span id="pager-lbl">${navLabel}</span><button type="button" class="pbtn" id="next-btn" aria-label="Next"${atEnd?' disabled':''}>&#8250;</button></div></div><div class="dial-row"><span class="dial-lbl">Mark</span><div class="rail-wrap"><button type="button" class="rail-chev rail-prev" id="mark-prev" aria-label="Scroll logo marks left" hidden>&#8249;</button><div class="seg seg-marks dial-rail" role="group" aria-label="Logo mark">${markKeys.map(k=>`<button type="button" class="seg-opt" data-logo="${esc(k)}" aria-pressed="${pv.logo===k}">${esc(String((pack.marks[k]&&pack.marks[k].label)||k).replace(/\s*\(.*/,""))}</button>`).join('')}</div><button type="button" class="rail-chev rail-next" id="mark-next" aria-label="Scroll logo marks right" hidden>&#8250;</button></div></div><div class="dial-row dial-qr-row"><span class="dial-lbl">QR Code</span><div class="seg dial-seg" role="group" aria-label="QR code"><button type="button" class="seg-opt" data-qr="0" aria-pressed="${!pv.qr}">Off</button><button type="button" class="seg-opt" data-qr="1" aria-pressed="${!!pv.qr}">On</button></div></div></section>`;
  }else{
    const gList=activeFilter==='saved'?pack.designs.map((d,i)=>({d,i})).filter(({d})=>hasSideStar('front',d.id)||hasSideStar('back',d.id)):fList;
    body=`<section class="grid">${gList.map(({d,i})=>{const on=hasSideStar('front',d.id),ctx=cardCtx(d),L=pack.layouts[d.id];return `<article class="gcard" data-inspect="${d.id}" data-side="front" tabindex="0" role="button" aria-label="Inspect ${esc(d.title)}"><div class="gthumb"><div class="card ${d.orient}" data-side="front">${L.front(ctx)}</div></div><div class="gmeta"><span class="gtitle">${String(i+1).padStart(2,'0')} ${esc(d.title)}</span><button type="button" class="star-btn" data-star="${d.id}" data-side="front" aria-pressed="${on}" aria-label="Save front">${STAR}</button></div></article>`;}).join('')}</section>`;
  }
  page(strip+body+`<dialog class="sheet" id="sheet" aria-label="Card details"></dialog>`,true,viewMode==='grid'?'mode-grid':'');
  bindUI(fList,bList);
  if(viewMode==='slider'){
    const tf=document.getElementById('track-f'),tb=document.getElementById('track-b');
    if(tf&&tf.children[frontIdx]){const s=tf.children[frontIdx],pb=tf.style.scrollBehavior;tf.style.scrollBehavior='auto';tf.scrollLeft=s.offsetLeft-(tf.clientWidth-s.offsetWidth)/2;tf.style.scrollBehavior=pb;}
    if(tb&&tb.children[backIdx]){const s=tb.children[backIdx],pb=tb.style.scrollBehavior;tb.style.scrollBehavior='auto';tb.scrollLeft=s.offsetLeft-(tb.clientWidth-s.offsetWidth)/2;tb.style.scrollBehavior=pb;}applyFocusPull(tf);applyFocusPull(tb);
    const mr=document.querySelector('.seg-marks.dial-rail');
    if(mr)centerMarkPill(mr,false);
  }
}
function openSheet(id,side){
  const i=pack.designs.findIndex(x=>x.id===id),d=pack.designs[i];if(!d)return;
  const dlg=document.getElementById('sheet'),L=pack.layouts[id],ctx=cardCtx(d);
  const fOn=hasSideStar('front',id),bOn=hasSideStar('back',id);
  const fCur=filteredFor('front')[frontIdx],bCur=filteredFor('back')[backIdx];
  const pFid=side==='back'&&fCur?fCur.d.id:id,pBid=side==='front'&&bCur?bCur.d.id:id;
  const pk=isPairPicked(pFid,pBid);
  dlg.innerHTML=`<div class="sheet-head"><h2>${String(i+1).padStart(2,'0')}. ${esc(d.title)}</h2><button type="button" class="sheet-close" id="sh-x" aria-label="Close">&times;</button></div><div class="sheet-pair ${d.orient}"><div class="face-wrap"><div class="card ${d.orient}" data-side="front">${L.front(ctx)}</div><span class="side-pill">Front</span></div><div class="face-wrap"><div class="card ${d.orient}" data-side="back">${L.back(ctx)}</div><span class="side-pill">Back</span></div></div><div class="sheet-actions"><button type="button" id="sh-star-f" aria-pressed="${fOn}">${fOn?'&#9733; Front':'&#9734; Front'}</button><button type="button" id="sh-star-b" aria-pressed="${bOn}">${bOn?'&#9733; Back':'&#9734; Back'}</button><button type="button" id="sh-pick" aria-pressed="${pk}">${pk?'&#10003; Picked':'Pick'}</button></div>${(state.preview.qr&&d.qr)?`<div class="sheet-sec"><h3>Provisional QR</h3><div class="sheet-qr"><img src="${pack.qrUrl}" alt="Provisional QR code"></div><p class="sheet-note">Opens ${esc(site())} (printed on card).</p><label class="sr" for="sh-qrdest">QR destination</label><select class="sheet-sel" id="sh-qrdest" aria-label="QR destination"><option value="site-printed" ${state.decisions.qrdest!=='other'?'selected':''}>${esc(site())} (Printed on Card)</option><option value="other" ${state.decisions.qrdest==='other'?'selected':''}>Something Else (Confirm Later)</option></select></div>`:''}<div class="sheet-sec"><h3>Card Copy</h3><ul class="sheet-lines" id="sh-lines"></ul></div>${d.note?`<div class="sheet-sec"><h3>Notes</h3><p class="sheet-note">${esc(d.note)}</p></div>`:''}`;
  const lines=[...dlg.querySelectorAll('.wm,.t-name,.t-role,.t-tag,.t-svc,.t-contacts li')].map(el=>el.textContent.replace(/\s+/g,' ').trim());
  const seen=new Set();dlg.querySelector('#sh-lines').innerHTML=lines.filter(t=>t&&!seen.has(t)&&seen.add(t)).map(t=>`<li>${esc(t)}</li>`).join('');
  dlg.querySelector('#sh-x').onclick=()=>dlg.close();
  dlg.querySelector('#sh-star-f').onclick=()=>{dlg.close();toggleSideStar('front',id);};
  dlg.querySelector('#sh-star-b').onclick=()=>{dlg.close();toggleSideStar('back',id);};
  dlg.querySelector('#sh-pick').onclick=()=>{dlg.close();togglePickPair(pFid,pBid);};
  const qrs=dlg.querySelector('#sh-qrdest');if(qrs)qrs.onchange=()=>{state.decisions.qrdest=qrs.value;persist();};
  dlg.onclick=(e)=>{if(e.target===dlg)dlg.close();};
  dlg.showModal();
}
function updateNavReadout(fList,bList){
  const fCur=fList[frontIdx]||null,bCur=bList[backIdx]||null;
  const lbl=document.getElementById('pager-lbl');
  if(lbl&&fCur&&bCur)lbl.textContent=(fCur.d.id===bCur.d.id)?`${String(fCur.i+1).padStart(2,'0')} / ${pack.designs.length}`:`F${String(fCur.i+1).padStart(2,'0')} + B${String(bCur.i+1).padStart(2,'0')}`;
  const pb=document.getElementById('pick-btn');
  if(pb&&fCur&&bCur){
    const on=isPairPicked(fCur.d.id,bCur.d.id);
    pb.setAttribute('aria-pressed',String(on));
    pb.innerHTML=on?'&#10003; Picked':(fCur.d.id!==bCur.d.id?'Pick Pair':'Pick Card');
  }
  const pv=document.getElementById('prev-btn'),nx=document.getElementById('next-btn');
  if(pv)pv.disabled=frontIdx<=0&&backIdx<=0;
  if(nx)nx.disabled=frontIdx>=Math.max(0,fList.length-1)&&backIdx>=Math.max(0,bList.length-1);
}
const REDUCED_MOTION=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
function applyFocusPull(tr){
  if(!tr||REDUCED_MOTION)return;
  const mid=tr.scrollLeft+tr.clientWidth/2;
  const span=Math.max(180,tr.clientWidth*0.62);
  const slides=tr.children;
  for(let i=0;i<slides.length;i++){
    const s=slides[i],c=s.offsetLeft+s.offsetWidth/2;
    const t=Math.min(1,Math.abs(c-mid)/span);
    const sc=(1-t*0.095).toFixed(3);
    const op=(1-t*0.44).toFixed(3);
    const bl=(t*1.35).toFixed(2);
    s.style.transform=`scale(${sc})`;
    s.style.opacity=op;
    s.style.filter=t>0.08?`blur(${bl}px)`:'none';
  }
}
function centerSlide(tr,idx){
  if(!tr||!tr.children[idx])return;
  syncingScroll=true;
  const slide=tr.children[idx];tr.scrollLeft=slide.offsetLeft-(tr.clientWidth-slide.offsetWidth)/2;
  setTimeout(()=>{syncingScroll=false;},280);
}
function bindUI(fList,bList){
  app.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{activeFilter=b.dataset.filter;frontIdx=0;backIdx=0;renderUI();});
  app.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{viewMode=b.dataset.mode;renderUI();});
  
  const lb=document.getElementById('link-btn');
  if(lb)lb.onclick=()=>{
    linked=!linked;
    if(linked&&fList[frontIdx]){const match=bList.findIndex(x=>x.d.id===fList[frontIdx].d.id);if(match>=0)backIdx=match;}
    renderUI();
  };
  app.querySelectorAll('[data-star]').forEach(b=>{b.onpointerdown=(e)=>e.stopPropagation();b.ontouchstart=(e)=>e.stopPropagation();b.onclick=(e)=>{e.preventDefault();e.stopPropagation();toggleSideStar(b.dataset.side||'front',b.dataset.star);};});
  app.querySelectorAll('[data-inspect]').forEach(el=>{
    const act=(e)=>{if(e.target.closest('[data-star]'))return;openSheet(el.dataset.inspect,el.dataset.side||'front');};
    el.onclick=act;
    if(el.tagName!=='BUTTON'){
      el.onkeydown=(e)=>{if(e.key==='Enter'||e.key===' '){if(e.target.closest('[data-star]'))return;e.preventDefault();act(e);}};
    }
  });
  app.querySelectorAll('[data-logo]').forEach(b=>b.onclick=()=>{state.preview.logo=b.dataset.logo;state.decisions.logo=b.dataset.logo;persist();renderUI();});
  app.querySelectorAll('[data-az]').forEach(b=>b.onclick=()=>{const v=b.dataset.az==='1';state.preview.az=v;state.decisions.az=v?'yes':'no';persist();renderUI();});
  app.querySelectorAll('[data-qr]').forEach(b=>b.onclick=()=>{const v=b.dataset.qr==='1';state.preview.qr=v;state.decisions.qr=v?'qr':'none';persist();renderUI();});
  const pk=document.getElementById('pick-btn');
  if(pk&&fList[frontIdx]&&bList[backIdx])pk.onclick=()=>togglePickPair(fList[frontIdx].d.id,bList[backIdx].d.id);
  const mr=document.querySelector('.seg-marks.dial-rail');
  if(mr){
    mr.addEventListener('scroll',()=>{markScrollLeft=mr.scrollLeft;markRailTouched=true;updateMarkChevrons(mr);},{passive:true});
    const mp=document.getElementById('mark-prev'),mn=document.getElementById('mark-next');
    const step=()=>Math.max(120,Math.floor(mr.clientWidth*0.65));
    if(mp)mp.onclick=()=>{markRailTouched=true;mr.scrollBy({left:-step(),behavior:'smooth'});};
    if(mn)mn.onclick=()=>{markRailTouched=true;mr.scrollBy({left:step(),behavior:'smooth'});};
  }
  const tf=document.getElementById('track-f'),tb=document.getElementById('track-b');
  const go=(delta,focusId)=>{
    frontIdx=Math.max(0,Math.min(fList.length-1,frontIdx+delta));
    if(linked&&fList[frontIdx]){const m=bList.findIndex(x=>x.d.id===fList[frontIdx].d.id);backIdx=m>=0?m:Math.max(0,Math.min(bList.length-1,backIdx+delta));}
    else backIdx=Math.max(0,Math.min(bList.length-1,backIdx+delta));
    renderUI();
    if(focusId){
      const target=document.getElementById(focusId);
      if(target&&!target.disabled){target.focus();}
      else{
        const alt=document.getElementById(focusId==='prev-btn'?'next-btn':'prev-btn');
        if(alt&&!alt.disabled)alt.focus();
      }
    }
  };
  const pv=document.getElementById('prev-btn');if(pv)pv.onclick=()=>go(-1,'prev-btn');
  const nx=document.getElementById('next-btn');if(nx)nx.onclick=()=>go(1,'next-btn');
  const attach=(tr,side,list,otherTr,otherList)=>{
    if(!tr)return;
    tr.onscroll=()=>{
      requestAnimationFrame(()=>applyFocusPull(tr));
      if(syncingScroll)return;
      const t=side==='front'?scrollTickF:scrollTickB;
      clearTimeout(t);
      const id=setTimeout(()=>{
        const mid=tr.scrollLeft+tr.clientWidth/2;let best=side==='front'?frontIdx:backIdx,bd=1e9;
        [...tr.children].forEach((c,i)=>{const d=Math.abs(c.offsetLeft+c.offsetWidth/2-mid);if(d<bd){bd=d;best=i;}});
        if(side==='front'&&best!==frontIdx){
          frontIdx=best;
          if(linked&&list[best]){const m=otherList.findIndex(x=>x.d.id===list[best].d.id);if(m>=0&&m!==backIdx){backIdx=m;centerSlide(otherTr,m);}}
          updateNavReadout(fList,bList);
        }else if(side==='back'&&best!==backIdx){
          backIdx=best;
          if(linked&&list[best]){const m=otherList.findIndex(x=>x.d.id===list[best].d.id);if(m>=0&&m!==frontIdx){frontIdx=m;centerSlide(otherTr,m);}}
          updateNavReadout(fList,bList);
        }
      },90);
      if(side==='front')scrollTickF=id;else scrollTickB=id;
    };
  };
  attach(tf,'front',fList,tb,bList);
  attach(tb,'back',bList,tf,fList);
}
async function boot(){
  const myEpoch=++bootEpoch;
  try{
    const cb=(A&&typeof A.consumeCallback==="function")?A.consumeCallback():null;
    if(cb&&!cb.ok){viewSignIn(cb.error==='unexpected_sign_in'?'Please start sign-in from this page.':'Sign-in could not be completed. Please try again.');return;}
    const hasTok=A&&(typeof A.token==="function"?A.token():(typeof A.getToken==="function"));if(location.hash==='#/signed-out'&&!hasTok){viewSignIn();return;}
    if(!hasTok){viewSignIn();return;}
    viewChecking('One moment while we confirm your OG-ID.');
    const r=(A&&typeof A.checkAccess==="function")?await A.checkAccess():{state:"open",profile:(A&&typeof A.getProfile==="function"?A.getProfile():{})};
    if(myEpoch!==bootEpoch)return;
    if(r.state==='signed-out'){clearCheckTimer();viewSignIn();return;}
    if(r.state==='denied'){clearCheckTimer();viewDenied();return;}
    if(r.state!=='open'){viewNotReady(r.reason||'access_check_failed');return;}
    profile=r.profile||{};
    acct=await acctHash(profile.email||profile.name);
    if(myEpoch!==bootEpoch)return;
    setCheckStep('Loading card options.');
    try{pack=await loadPack();}catch(e){if(myEpoch!==bootEpoch)return;if(e&&e.status===401){clearCheckTimer();viewSignIn();}else if(e&&e.status===403){clearCheckTimer();viewDenied();}else{viewNotReady(e&&e.name==='AbortError'?'content_timeout':(e&&e.status?'content_http_'+e.status:'content_error'));}return;}
    if(myEpoch!==bootEpoch)return;
    setCheckStep('Loading your saved picks.');
    await loadState();
    if(myEpoch!==bootEpoch)return;
    clearCheckTimer();
    renderUI();
  }catch(e){
    if(myEpoch!==bootEpoch)return;
    console.error('boot failed',e);
    viewNotReady(e&&e.message?String(e.message).slice(0,60):'unexpected_error');
  }
}
const AUTH_CLOSURE_CHANNEL_NAME='faith-auth-closure';
const AUTH_SIGNOUT_TOMBSTONE_KEY='faith-auth-signout-at';
const AUTH_EXACT_SESSION_KEYS=['faith-studio-auth','sb-ibialnlmhcdinleajkud-auth-token'];
if(typeof BroadcastChannel==='function'){
  try{
    const authClosureCh=new BroadcastChannel(AUTH_CLOSURE_CHANNEL_NAME);
    authClosureCh.addEventListener('message',(e)=>{if(e&&e.data&&e.data.type==='sign-out')closeProtectedView(true);});
  }catch{}
}
window.addEventListener('storage',(e)=>{
  const key=e?e.key:undefined;
  if(typeof key==='string'&&key.endsWith('-code-verifier'))return;
  if(key===null){closeProtectedView(true);return;}
  if(key===AUTH_SIGNOUT_TOMBSTONE_KEY&&e.newValue){closeProtectedView(true);return;}
  if(AUTH_EXACT_SESSION_KEYS.includes(key)&&!e.newValue){closeProtectedView(true);}
});
window.addEventListener('pageshow',(e)=>{
  if(!e||!e.persisted)return;
  const hasTok=A&&typeof A.token==='function'?A.token():null;
  if(!hasTok){closeProtectedView(false);}else{boot();}
});
window.addEventListener('resize',()=>{const mr=document.querySelector('.seg-marks.dial-rail');if(mr)updateMarkChevrons(mr);});
window.addEventListener('hashchange',()=>{if(location.hash==='#/sign-in'&&!(A&&typeof A.token==="function"&&A.token()))viewSignIn();});
boot();
})();
