/*
 * LP Turntable for YouTube
 * 유튜브 / 유튜브 뮤직의 재생 상태를 감지해서 LP 턴테이블 애니메이션을 보여줍니다.
 *
 * 주의: youtube.com 은 Trusted Types 를 강제하므로 innerHTML 을 쓰지 않고
 *       모든 DOM 을 createElement 로 만듭니다.
 */
(() => {
  'use strict';
  if (window.__lpTurntableLoaded) return;
  window.__lpTurntableLoaded = true;

  // ───────────────────────── 설정 ─────────────────────────
  const HOST = location.hostname;
  const MODE = HOST === 'music.youtube.com' ? 'music'
    : /(^|\.)youtube\.com$/.test(HOST) ? 'youtube'
    : 'generic'; // 데모 페이지 등

  const DEG_PER_SEC = 200;      // 33⅓ RPM = 초당 200°
  const ARM_REST = 0;           // 톤암 휴식 각도
  const ARM_START = 30;         // 판 바깥쪽 첫 홈
  const ARM_END = 39;           // 판 안쪽 마지막 홈
  const ARM_LIFT_DELAY = 1400;  // 일시정지 후 톤암이 돌아가기까지(ms)
  const SCALES = [0.75, 1, 1.25];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // chrome.storage 가 없으면(데모 페이지) localStorage 로 대체
  const hasChromeStorage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const store = {
    async get(key) {
      try {
        if (hasChromeStorage) return (await chrome.storage.local.get(key))[key];
        return JSON.parse(localStorage.getItem('lp-tt:' + key) || 'null');
      } catch { return null; }
    },
    set(key, value) {
      try {
        if (hasChromeStorage) chrome.storage.local.set({ [key]: value });
        else localStorage.setItem('lp-tt:' + key, JSON.stringify(value));
      } catch { /* 무시 */ }
    },
  };

  // ───────────────────────── 스타일 ─────────────────────────
  const CSS = `
:host { all: initial; }
.wrap {
  position: fixed; left: 0; top: 0; z-index: 2147483000;
  transform-origin: 0 0;
  font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  transition: opacity .4s ease, translate .4s ease;
  user-select: none;
}
.wrap.hidden { opacity: 0; translate: 0 18px; pointer-events: none; }
.wrap.userhidden { display: none; }

/* 마우스를 올리면 보이는 버튼들 */
.tools {
  position: absolute; right: 0; top: -36px; padding-bottom: 10px;
  display: flex; gap: 6px; opacity: 0; transition: opacity .2s;
}
.wrap:hover .tools { opacity: 1; }
.tools button {
  all: unset; cursor: pointer; width: 26px; height: 26px; border-radius: 50%;
  display: grid; place-items: center; font-size: 13px; line-height: 1; color: #eee;
  background: rgba(24,24,26,.82); box-shadow: 0 2px 6px rgba(0,0,0,.35);
}
.tools button:hover { background: rgba(60,60,64,.95); }

/* 나무 받침 */
.deck {
  position: relative; width: 320px; height: 250px; border-radius: 16px 16px 4px 4px;
  cursor: grab; touch-action: none;
  background:
    linear-gradient(180deg, rgba(255,255,255,.2), rgba(255,255,255,0) 14%),
    repeating-linear-gradient(88deg, rgba(60,30,10,.16) 0 1px, transparent 1px 5px, rgba(255,220,180,.05) 5px 6px, transparent 6px 11px),
    linear-gradient(135deg, #9d6739, #7a4a25 45%, #5c361a);
  box-shadow: 0 6px 14px rgba(0,0,0,.3), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -3px 0 rgba(0,0,0,.25);
}
.deck:active, .strip:active { cursor: grabbing; }
.deck::before { /* 상판 */
  content: ''; position: absolute; inset: 8px; border-radius: 10px;
  background:
    repeating-linear-gradient(90deg, rgba(255,255,255,.018) 0 1px, transparent 1px 3px),
    linear-gradient(160deg, #303033, #1b1b1d);
  box-shadow: inset 0 1px 3px rgba(0,0,0,.8), 0 1px 0 rgba(255,255,255,.15);
}

/* 플래터 (가장자리 스트로브 점) */
.platter {
  position: absolute; left: 14px; top: 12px; width: 216px; height: 216px; border-radius: 50%;
  background: repeating-conic-gradient(#d4d4d4 0 1.5deg, #5e5e5e 1.5deg 4.5deg);
  box-shadow: 0 4px 10px rgba(0,0,0,.65), inset 0 0 0 1px rgba(255,255,255,.18);
  will-change: transform;
}
.mat {
  position: absolute; inset: 6px; border-radius: 50%;
  background: radial-gradient(circle closest-side, #2b2b2b, #161616 70%, #0d0d0d);
}

/* LP 판 */
.disc {
  position: absolute; left: 20px; top: 18px; width: 204px; height: 204px; border-radius: 50%;
  transition: transform .65s cubic-bezier(.22,.9,.3,1), opacity .45s ease, filter .65s ease;
  filter: drop-shadow(0 2px 3px rgba(0,0,0,.6));
}
.disc.lift { transform: scale(1.07); filter: drop-shadow(0 18px 14px rgba(0,0,0,.45)); }
.disc.away { transform: translate(-200px, -30px) scale(1.12) rotate(-20deg); opacity: 0; filter: drop-shadow(0 22px 18px rgba(0,0,0,.3)); }
.disc.out  { transform: translate(230px, -40px) scale(1.12) rotate(20deg);  opacity: 0; filter: drop-shadow(0 22px 18px rgba(0,0,0,.3)); }
.disc.drop { transition-duration: .28s; transition-timing-function: cubic-bezier(.5,0,.75,0); }
.disc.notrans { transition: none; }
.rotor {
  position: absolute; inset: 0; border-radius: 50%; will-change: transform;
  background:
    radial-gradient(circle closest-side, transparent 0 41%, rgba(255,255,255,.06) 41.6% 42.4%, transparent 43%),
    radial-gradient(circle closest-side, transparent 0 58%, rgba(0,0,0,.95) 58.3% 59.1%, rgba(255,255,255,.05) 59.3%, transparent 59.8%),
    radial-gradient(circle closest-side, transparent 0 70%, rgba(0,0,0,.95) 70.3% 71.1%, rgba(255,255,255,.05) 71.3%, transparent 71.8%),
    radial-gradient(circle closest-side, transparent 0 83%, rgba(0,0,0,.95) 83.3% 84.1%, rgba(255,255,255,.05) 84.3%, transparent 84.8%),
    radial-gradient(circle closest-side, transparent 0 97%, rgba(255,255,255,.14) 98%, rgba(0,0,0,.6) 99.4%, transparent 100%),
    repeating-radial-gradient(circle closest-side, #121212 0 1px, #1d1d1d 1px 1.6px, #0c0c0c 1.6px 2.4px);
  box-shadow: inset 0 0 0 1px #000;
}
/* 회전하지 않는 빛 반사 → 판이 도는 느낌을 살려줌 */
.sheen {
  position: absolute; inset: 0; border-radius: 50%; pointer-events: none;
  background: conic-gradient(from 0deg,
    rgba(255,255,255,0) 0deg, rgba(255,255,255,.14) 28deg, rgba(255,255,255,0) 58deg,
    rgba(255,255,255,0) 180deg, rgba(255,255,255,.1) 208deg, rgba(255,255,255,0) 238deg);
  -webkit-mask: radial-gradient(circle closest-side, transparent 0 42%, #000 43% 97%, transparent 98%);
          mask: radial-gradient(circle closest-side, transparent 0 42%, #000 43% 97%, transparent 98%);
}
/* 가운데 라벨 = 앨범 아트 */
.label {
  position: absolute; left: 50%; top: 50%; width: 40%; height: 40%;
  translate: -50% -50%; border-radius: 50%; overflow: hidden;
  background: radial-gradient(circle closest-side, hsl(var(--hue, 40) 70% 62%), hsl(var(--hue, 40) 60% 42%));
  box-shadow: 0 0 0 2px #090909, inset 0 0 0 1px rgba(255,255,255,.15);
}
.label img { display: none; width: 100%; height: 100%; object-fit: cover; }
.label.has-art img { display: block; }
.label::after {
  content: ''; position: absolute; inset: 0; border-radius: 50%;
  background: radial-gradient(circle closest-side, transparent 0 80%, rgba(0,0,0,.28) 100%);
}
.label-fallback {
  position: absolute; inset: 0; display: grid; place-items: center;
  font-size: 30px; font-weight: 800; color: rgba(0,0,0,.45);
}
.label.has-art .label-fallback { display: none; }
.spindle {
  position: absolute; left: 118px; top: 116px; width: 8px; height: 8px; border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #fff, #a0a0a0 45%, #444);
  box-shadow: 0 1px 2px rgba(0,0,0,.7);
}

/* 톤암 */
.pivot {
  position: absolute; left: 250px; top: 20px; width: 44px; height: 44px; border-radius: 50%;
  background: conic-gradient(from 30deg, #c4c4c4, #6a6a6a, #e2e2e2, #7a7a7a, #c4c4c4);
  box-shadow: 0 3px 6px rgba(0,0,0,.6), inset 0 0 0 1px rgba(255,255,255,.25);
}
.cap {
  position: absolute; left: 262px; top: 32px; width: 20px; height: 20px; border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #5a5a5a, #111);
  box-shadow: 0 1px 3px rgba(0,0,0,.7), inset 0 0 0 1px rgba(255,255,255,.12);
}
.rest {
  position: absolute; left: 264px; top: 158px; width: 16px; height: 18px; border-radius: 4px;
  background: linear-gradient(90deg, #2c2c2c, #5a5a5a, #262626);
  box-shadow: 0 2px 3px rgba(0,0,0,.6);
}
.arm {
  position: absolute; left: 272px; top: 42px; width: 0; height: 0;
  transform: rotate(0deg);
  transition: transform 1s cubic-bezier(.45,.05,.3,1), filter .3s ease;
  filter: drop-shadow(2px 4px 2px rgba(0,0,0,.55));
}
.arm.lifted { filter: drop-shadow(7px 12px 5px rgba(0,0,0,.35)); }
.arm.track { transition: transform .6s linear, filter .3s ease; }
.tube {
  position: absolute; left: -3px; top: -34px; width: 6px; height: 178px; border-radius: 3px;
  background: linear-gradient(90deg, #8a8a8a, #f6f6f6 40%, #a8a8a8 70%, #6c6c6c);
}
.cw {
  position: absolute; left: -10px; top: -62px; width: 20px; height: 28px; border-radius: 5px;
  background: linear-gradient(90deg, #262626, #6e6e6e 45%, #282828);
}
.head {
  position: absolute; left: -9px; top: 140px; width: 18px; height: 32px; border-radius: 3px 3px 5px 5px;
  background: linear-gradient(90deg, #1b1b1b, #4c4c4c 50%, #1b1b1b);
  transform: rotate(14deg); transform-origin: 50% 0;
}
.stylus {
  position: absolute; left: 6px; bottom: -3px; width: 6px; height: 6px; border-radius: 1px; background: #c8372d;
}

/* 전원 버튼 · LED */
.power {
  all: unset; position: absolute; left: 16px; top: 215px; width: 24px; height: 24px; border-radius: 50%;
  cursor: pointer;
  background: radial-gradient(circle at 40% 35%, #f0f0f0, #9a9a9a 55%, #555);
  box-shadow: 0 2px 4px rgba(0,0,0,.6), inset 0 -1px 2px rgba(0,0,0,.4);
}
.power:active { transform: translateY(1px) scale(.96); }
.led {
  position: absolute; left: 46px; top: 224px; width: 7px; height: 7px; border-radius: 50%;
  background: #3a1010; box-shadow: inset 0 1px 1px rgba(0,0,0,.6); transition: background .3s, box-shadow .3s;
}
.wrap.playing .led { background: #ff4b3a; box-shadow: 0 0 6px 2px rgba(255,80,60,.7); }
.badge {
  position: absolute; left: 58px; top: 221px; font-size: 9px; font-weight: 700;
  letter-spacing: .06em; color: rgba(255,255,255,.5);
}

/* 곡 정보 */
.strip {
  position: relative; width: 320px; box-sizing: border-box; padding: 9px 14px 11px;
  border-radius: 0 0 14px 14px; overflow: hidden; cursor: grab;
  background: linear-gradient(180deg, #1f1f21, #141416); color: #f2f2f2;
  box-shadow: 0 22px 40px -10px rgba(0,0,0,.6);
}
.title { font-size: 13px; font-weight: 650; white-space: nowrap; overflow: hidden; }
.title span { display: inline-block; }
.title.marquee span { animation: marquee var(--dur, 8s) ease-in-out infinite alternate; }
@keyframes marquee { 0%, 15% { transform: translateX(0); } 85%, 100% { transform: translateX(var(--shift, 0)); } }
.artist {
  font-size: 11.5px; color: rgba(255,255,255,.58); margin-top: 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.prog { position: absolute; left: 0; bottom: 0; height: 2px; width: 0; background: #ff4b3a; opacity: .85; transition: width .5s linear; }
`;

  // ───────────────────────── DOM 구성 ─────────────────────────
  function h(tag, cls, ...kids) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    for (const k of kids) if (k != null) el.append(k);
    return el;
  }

  const hostEl = document.createElement('div');
  hostEl.id = 'lp-turntable-host';
  const root = hostEl.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = CSS;

  const btnSize = h('button', null, '⤢'); btnSize.title = '크기 바꾸기';
  const btnClose = h('button', null, '✕'); btnClose.title = '숨기기 (툴바 아이콘으로 다시 표시)';
  const tools = h('div', 'tools', btnSize, btnClose);

  const platter = h('div', 'platter', h('div', 'mat'));
  const labelImg = document.createElement('img');
  labelImg.alt = '';
  labelImg.decoding = 'async';
  labelImg.referrerPolicy = 'no-referrer';
  const labelFallback = h('div', 'label-fallback', '♪');
  const label = h('div', 'label', labelImg, labelFallback);
  const rotor = h('div', 'rotor', label);
  const disc = h('div', 'disc away', rotor, h('div', 'sheen'));
  const arm = h('div', 'arm', h('div', 'cw'), h('div', 'tube'), h('div', 'head', h('div', 'stylus')));
  const power = h('button', 'power'); power.title = '재생 / 일시정지';
  const deck = h('div', 'deck',
    platter, disc, h('div', 'spindle'),
    h('div', 'rest'), h('div', 'pivot'), arm, h('div', 'cap'),
    power, h('div', 'led'), h('div', 'badge', '33⅓'));

  const titleSpan = h('span');
  const titleEl = h('div', 'title', titleSpan);
  const artistEl = h('div', 'artist');
  const prog = h('div', 'prog');
  const strip = h('div', 'strip', titleEl, artistEl, prog);

  const wrap = h('div', 'wrap hidden', tools, deck, strip);
  root.append(styleEl, wrap);
  document.documentElement.append(hostEl);

  // 위젯 안의 입력이 유튜브 페이지로 새어나가지 않게 막기
  for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'wheel']) {
    hostEl.addEventListener(t, (e) => e.stopPropagation());
  }

  // ───────────────────────── 위치 · 크기 ─────────────────────────
  let scale = 1;
  let pos = null;

  function widgetSize() {
    return { w: (wrap.offsetWidth || 320) * scale, h: (wrap.offsetHeight || 300) * scale };
  }
  function clampPos() {
    const { w, h: hh } = widgetSize();
    pos.x = Math.min(Math.max(4, pos.x), Math.max(4, innerWidth - w - 4));
    pos.y = Math.min(Math.max(40, pos.y), Math.max(40, innerHeight - hh - 4));
  }
  function applyLayout() {
    wrap.style.scale = String(scale);
    if (!pos) {
      const { w, h: hh } = widgetSize();
      pos = { x: innerWidth - w - 24, y: innerHeight - hh - (MODE === 'music' ? 96 : 24) };
    }
    clampPos();
    wrap.style.left = pos.x + 'px';
    wrap.style.top = pos.y + 'px';
  }

  (async () => {
    const s = await store.get('scale');
    if (SCALES.includes(s)) scale = s;
    const p = await store.get('pos');
    if (p && typeof p.x === 'number') pos = p;
    applyLayout();
  })();
  applyLayout();
  addEventListener('resize', applyLayout);

  btnSize.addEventListener('click', () => {
    scale = SCALES[(SCALES.indexOf(scale) + 1) % SCALES.length];
    applyLayout();
    store.set('scale', scale);
    store.set('pos', pos);
  });

  let userHidden = false;
  btnClose.addEventListener('click', () => { userHidden = true; tick(); });
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'lp-toggle') { userHidden = !userHidden; tick(); }
    });
  }

  // 드래그로 이동
  let drag = null;
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    drag = { sx: e.clientX, sy: e.clientY, x: pos.x, y: pos.y };
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!drag) return;
    pos.x = drag.x + (e.clientX - drag.sx);
    pos.y = drag.y + (e.clientY - drag.sy);
    applyLayout();
  });
  const endDrag = () => { if (drag) { drag = null; store.set('pos', pos); } };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  // ───────────────────────── 회전(플래터 + 판) ─────────────────────────
  const spin = { angle: Math.random() * 360, v: 0, target: 0, tau: 0.35, running: false, last: 0 };

  function setSpin(on, fast = false) {
    const rate = video ? (video.playbackRate || 1) : 1;
    const target = on ? DEG_PER_SEC * rate : 0;
    spin.tau = target > spin.v ? 0.32 : (fast ? 0.16 : 0.55); // 가속 · 감속 시간
    spin.target = target;
    if (!spin.running && (spin.v !== 0 || spin.target !== 0)) {
      spin.running = true;
      spin.last = performance.now();
      requestAnimationFrame(frame);
    }
  }
  function frame(t) {
    const dt = Math.min(0.05, Math.max(0, (t - spin.last) / 1000));
    spin.last = t;
    spin.v += (spin.target - spin.v) * (1 - Math.exp(-dt / spin.tau));
    if (spin.target === 0 && spin.v < 1) spin.v = 0;
    spin.angle = (spin.angle + spin.v * dt) % 360;
    const tf = `rotate(${spin.angle.toFixed(2)}deg)`;
    rotor.style.transform = tf;
    platter.style.transform = tf;
    if (spin.v !== 0 || spin.target !== 0) requestAnimationFrame(frame);
    else spin.running = false;
  }

  // ───────────────────────── 톤암 · 판 애니메이션 ─────────────────────────
  let armMoving = false;
  async function armTo(deg) {
    armMoving = true;
    arm.classList.remove('track');
    arm.classList.add('lifted');            // 바늘 들기
    await sleep(200);
    arm.style.transform = `rotate(${deg}deg)`; // 스윙
    await sleep(1000);
    arm.classList.remove('lifted');         // 바늘 내려놓기
    await sleep(220);
    armMoving = false;
  }

  async function discIn() {
    disc.className = 'disc away notrans';
    void disc.offsetWidth;
    disc.className = 'disc lift';           // 판을 들고 턴테이블 위로
    await sleep(700);
    disc.className = 'disc drop';           // 스핀들에 내려놓기
    await sleep(300);
    disc.className = 'disc';
  }
  async function discOut() {
    disc.className = 'disc lift';           // 판 들어 올리기
    await sleep(350);
    disc.className = 'disc out';            // 옆으로 치우기
    await sleep(550);
    disc.className = 'disc away notrans';
    void disc.offsetWidth;
  }

  function progressAngle() {
    if (!video) return ARM_START;
    const d = video.duration, t = video.currentTime;
    // 라이브 스트림은 duration 이 무한대이거나 매우 큼 → 바깥쪽 고정
    if (!isFinite(d) || d <= 0 || d > 4 * 3600) return ARM_START + 1;
    const p = Math.min(1, Math.max(0, t / d));
    return ARM_START + (ARM_END - ARM_START) * p;
  }

  // ───────────────────────── 곡 정보 ─────────────────────────
  function hashHue(s) {
    let x = 0;
    for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
    return x % 360;
  }

  function bestArtwork(list) {
    if (!list || !list.length) return '';
    let best = list[0], bestSize = 0;
    for (const a of list) {
      const n = parseInt(String(a.sizes || '').split('x')[0], 10) || 0;
      if (n >= bestSize) { best = a; bestSize = n; }
    }
    return best.src || '';
  }

  function normalizeArt(u) {
    if (!u) return '';
    // 유튜브 썸네일: hqdefault 는 위아래 검은 띠가 있어서 16:9 인 mqdefault 사용
    const m = u.match(/i\d?\.ytimg\.com\/vi(?:_webp)?\/([\w-]{6,})\//);
    if (m) return `https://i.ytimg.com/vi/${m[1]}/mqdefault.jpg`;
    // 유튜브 뮤직 앨범 아트: 작은 크기 요청을 큰 크기로
    return u.replace(/=w\d+-h\d+/, '=w544-h544');
  }

  function textOf(sel) {
    const el = document.querySelector(sel);
    return el ? (el.textContent || '').trim() : '';
  }

  function readMeta() {
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    let title = (md && md.title) || '';
    let artist = (md && md.artist) || '';
    let art = md ? bestArtwork(md.artwork) : '';

    if (MODE === 'music') {
      if (!title) title = textOf('ytmusic-player-bar .title');
      if (!artist) artist = (textOf('ytmusic-player-bar .byline').split('•')[0] || '').trim();
      if (!art) {
        const img = document.querySelector('ytmusic-player-bar img.image');
        art = img ? img.src : '';
      }
    } else if (MODE === 'youtube') {
      if (!title) title = textOf('ytd-watch-metadata h1') || document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
      if (!artist) artist = textOf('ytd-watch-metadata #owner #channel-name a');
      if (!art) {
        const id = new URLSearchParams(location.search).get('v');
        if (id) art = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
      }
    } else if (!title) {
      title = document.title;
    }
    return { title, artist, art: normalizeArt(art) };
  }

  let shownMeta = { title: '', artist: '', art: '' };
  function applyMeta(meta) {
    if (meta.art !== shownMeta.art) {
      if (meta.art) {
        labelImg.onload = () => label.classList.add('has-art');
        labelImg.onerror = () => label.classList.remove('has-art');
        label.classList.remove('has-art');
        labelImg.src = meta.art;
      } else {
        label.classList.remove('has-art');
        labelImg.removeAttribute('src');
      }
    }
    label.style.setProperty('--hue', String(hashHue(meta.title || '')));
    labelFallback.textContent = (meta.title || '♪').trim().charAt(0).toUpperCase() || '♪';
    if (meta.title !== shownMeta.title) {
      titleSpan.textContent = meta.title || '알 수 없는 곡';
      titleEl.classList.remove('marquee');
      requestAnimationFrame(() => {
        const overflow = titleSpan.offsetWidth - titleEl.clientWidth;
        if (overflow > 4) {
          titleEl.style.setProperty('--shift', `-${overflow + 6}px`);
          titleEl.style.setProperty('--dur', `${Math.max(5, overflow / 18)}s`);
          titleEl.classList.add('marquee');
        }
      });
    }
    artistEl.textContent = meta.artist || '';
    shownMeta = { ...meta };
  }

  // ───────────────────────── 재생 상태 감지 ─────────────────────────
  let video = null;
  const onMediaEvent = () => tick();
  const MEDIA_EVENTS = ['play', 'playing', 'pause', 'ended', 'ratechange', 'emptied', 'loadedmetadata'];

  function findVideo() {
    if (MODE === 'youtube') return document.querySelector('#movie_player video');
    if (MODE === 'music') return document.querySelector('ytmusic-player video') || document.querySelector('video');
    return document.querySelector('video, audio');
  }

  function attach(v) {
    if (video) for (const t of MEDIA_EVENTS) video.removeEventListener(t, onMediaEvent);
    video = v;
    if (video) for (const t of MEDIA_EVENTS) video.addEventListener(t, onMediaEvent);
  }

  function isActive(v) {
    if (!v || !(v.currentSrc || v.src)) return false;
    if (document.fullscreenElement) return false;
    if (MODE === 'youtube') {
      // 홈 화면의 미리보기 재생은 무시하고, 시청 페이지나 미니플레이어일 때만
      return location.pathname === '/watch' ||
        !!document.querySelector('ytd-miniplayer[active], ytd-app[miniplayer-is-active]');
    }
    return true;
  }

  const desired = { key: '', meta: null, playing: false };
  const current = { key: '', armOn: false };
  let pausedAt = 0;

  function tick() {
    const v = findVideo();
    if (v !== video) attach(v);

    const active = isActive(v);
    wrap.classList.toggle('userhidden', userHidden);
    wrap.classList.toggle('hidden', !active);
    if (!active) { desired.playing = false; reconcile(); return; }

    // 광고 중에는 곡 정보(광고 제목)를 무시하고, 바늘도 올리지 않음
    if (document.querySelector('.html5-video-player.ad-showing')) {
      desired.playing = false;
      wrap.classList.remove('playing');
      reconcile();
      return;
    }

    const meta = readMeta();
    const key = meta.title ? meta.title + '\u0001' + meta.artist : '';
    if (key && key !== desired.key) {
      desired.key = key;
      desired.meta = meta;
    } else if (key && key === current.key &&
      (meta.art !== shownMeta.art || meta.artist !== shownMeta.artist)) {
      desired.meta = meta;
      applyMeta(meta); // 같은 곡인데 정보가 늦게 들어온 경우 → 제자리 갱신
    }

    desired.playing = !video.paused && !video.ended;
    wrap.classList.toggle('playing', desired.playing);

    // 진행률: 하단 막대 + 톤암이 안쪽으로 조금씩 이동
    const d = video.duration;
    prog.style.width = isFinite(d) && d > 0 && d <= 4 * 3600 ? `${(video.currentTime / d) * 100}%` : '0%';
    if (current.armOn && !armMoving && !busy) {
      arm.classList.add('track');
      arm.style.transform = `rotate(${progressAngle().toFixed(2)}deg)`;
    }
    if (spin.target > 0 && desired.playing) setSpin(true); // 재생 속도 변경 반영

    reconcile();
  }

  // 원하는 상태(desired)와 화면 상태(current)를 애니메이션으로 맞춤
  let busy = false;
  async function reconcile() {
    if (busy) return;
    busy = true;
    try {
      for (let guard = 0; guard < 12; guard++) {
        // 1) 곡이 바뀌면: 바늘 들고 → 판 교체
        if (desired.key && desired.key !== current.key) {
          if (current.armOn) {
            setSpin(false, true);
            await armTo(ARM_REST);
            current.armOn = false;
          }
          if (current.key) {
            setSpin(false, true);
            await discOut();
          }
          current.key = desired.key;
          applyMeta(desired.meta);
          await discIn();
          continue;
        }
        if (!current.key) break;

        // 2) 재생 중: 플래터 회전 → 바늘 올리기
        if (desired.playing) {
          pausedAt = 0;
          setSpin(true);
          if (!current.armOn) {
            await armTo(progressAngle());
            current.armOn = true;
            continue;
          }
          break;
        }

        // 3) 일시정지: 회전 감속 → 잠시 뒤 바늘 복귀
        setSpin(false);
        if (current.armOn) {
          if (!pausedAt) pausedAt = performance.now();
          const left = ARM_LIFT_DELAY - (performance.now() - pausedAt);
          if (left > 0) { await sleep(Math.min(left, 250)); continue; }
          await armTo(ARM_REST);
          current.armOn = false;
          continue;
        }
        break;
      }
    } finally {
      busy = false;
    }
  }

  power.addEventListener('click', () => {
    const btn = MODE === 'youtube' ? document.querySelector('#movie_player .ytp-play-button')
      : MODE === 'music' ? document.querySelector('ytmusic-player-bar #play-pause-button')
      : null;
    if (btn) btn.click();
    else if (video) { if (video.paused) video.play().catch(() => {}); else video.pause(); }
  });

  document.addEventListener('fullscreenchange', tick);
  setInterval(tick, 400);
  tick();
})();
