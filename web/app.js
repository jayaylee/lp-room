/*
 * LP Room — 앨범 LP 를 턴테이블에 올려 유튜브 음원으로 듣는 웹페이지
 *
 * 데이터
 *   - 앨범·LP 정보: MusicBrainz (바이닐 발매반, 면(A/B/C/D)별 트랙 순서·길이)
 *   - 커버·라벨 사진: Cover Art Archive (Front / Medium 이미지)
 *   - MusicBrainz 에 바이닐이 없을 때: Discogs (사용자 토큰이 있을 때만)
 *   - 음원: YouTube (앨범의 YouTube Music 재생목록 → 키 없이 / 없으면 API 키로 검색)
 *           같은 아티스트의 공식 음원만(Topic·자동 생성·공식 채널), 커버·라이브 제외
 *
 * 키·토큰은 사용자가 페이지에서 직접 넣고, 그 브라우저의 localStorage 에만 저장됨.
 * 모든 요청은 브라우저에서 각 서비스로 바로 가요(별도 서버 없음).
 *
 * 재생 모델
 *   레코드장 = LP 앨범 목록. 판 하나 = 여러 면(side), 면 하나 = 여러 트랙.
 *   톤암 위치 = 그 면 전체 길이 중 지금까지 재생한 비율 → 바늘이 트랙 순서대로 점점 안쪽으로 이동.
 *   면이 끝나면 바늘을 들고 판을 뒤집어(2LP 는 판을 바꿔) 다음 면을 이어서 재생.
 */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const https = (u) => String(u || '').replace(/^http:\/\//, 'https://');

// ───────────────────────── 저장소 · 레코드장 ─────────────────────────
const LS = {
  get(k, d) {
    try { const v = localStorage.getItem('lp-room:' + k); return v == null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) { try { localStorage.setItem('lp-room:' + k, JSON.stringify(v)); } catch { /* 무시 */ } },
};

const thumb = (id, q = 'mqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;

// 유튜브 영상 하나로 만든 "싱글" 판
function makeSingle(vid, title = '', artist = '') {
  return {
    key: 'yt:' + vid, kind: 'single', title, artist, cover: thumb(vid),
    vinyl: { color: '#0e0e0e' }, real: false, discs: 1,
    labels: [{ src: thumb(vid), zoom: 1, cover: true }],
    sides: [{ name: 'A', disc: 1, tracks: [{ n: 'A1', title, len: 0, vid }] }],
    mapped: true, pending: !title,
  };
}

// 예전 버전이 처음에 넣어 주던 예시 싱글들(한 번만 지움)
const OLD_SEEDS = ['v7bnOxV4jAc', '11cta61wi0g', 'gdZLi9oWNZg', '7maJOI3QMu0', 'fJ9rUzIMcZQ', '4NRXx6U8ABQ'].map((v) => 'yt:' + v);

// 레코드장은 빈 채로 시작
function loadCrate() {
  let raw = LS.get('crate', null);
  if (!raw) return [];
  if (!LS.get('seedsRemoved', false)) {
    raw = raw.filter((r) => !OLD_SEEDS.includes(r.key || 'yt:' + r.id));
    LS.set('seedsRemoved', true);
    LS.set('crate', raw);
  }
  // 예전 형식({id,title,artist}) → 싱글 판으로 변환
  return raw.map((r) => (r.key ? r : Object.assign(makeSingle(r.id, r.title, r.artist), { pending: false })));
}
let crate = loadCrate();
// 음원 매칭 규칙이 바뀌면(matchVer) 예전 기준으로 맞춘 음원은 지우고 새 기준으로 다시 찾음
//   v4: 같은 아티스트의 공식 음원만 인정
for (const al of crate) {
  if (al.kind !== 'album' || al.matchVer === 4) continue;
  for (const sd of al.sides) for (const tr of sd.tracks) { delete tr.vid; delete tr.via; delete tr.ch; delete tr.bad; }
  al.names = null;
  al.mapped = false;
  al.matchVer = 4;
}
// 예전 버전이 긴 재생목록을 LP 한 장에 수십 면으로 담은 것 → 세트로 다시 나누기 (아래 albumsFromPlaylist 준비 후)
const oversized = () => crate.filter((a) => a.src === 'youtube' && a.sides.length > 8);
// 재생목록 없이 이미 한 번 매칭을 끝낸 앨범도 Wikidata 를 한 번 확인할 수 있게
for (const al of crate) if (al.kind === 'album' && !al.playlist && !al.wdAt) al.mapped = false;
const settings = Object.assign({ vol: 80, shuffle: false, repeat: false, apiKey: '', noise: 0.33, lang: 'ko', discogsToken: '' }, LS.get('settings', {}));
const saveCrate = () => LS.set('crate', crate);
const saveSettings = () => LS.set('settings', settings);
const findAlbum = (key) => crate.find((a) => a.key === key);

// ───────────────────────── DOM ─────────────────────────
const tt = $('#tt');
const disc = $('#disc');
const arm = $('#arm');
const platter = $('.platter', tt);
const rotor = $('.rotor', tt);
const label = $('.label', tt);
const labelImg = $('img', label);
const labelFb = $('.label-fallback', label);
const frame = $('.tt-frame');
const needleTip = $('#needleTip');
const seekEl = $('#seek');
const volEl = $('#vol');
const sleevesEl = $('#sleeves');
const toastEl = $('#toast');

// ───────────────────────── 톤암 기하 (DP-3000NE 비율, 1px ≈ 1mm) ─────────────────────────
const PIVOT = { x: 406, y: 97 };
const TIP = { x: 0, y: 244 };      // 유효 길이 244mm
const CENTER = { x: 200, y: 198 };
const DISC_R = 151;                // 12인치 LP 반지름
const R_OUT = 146;                 // 첫 홈
const R_IN = 60;                   // 마지막 홈(런아웃 직전)
const ARM_REST = -3.3;
const ARM_LIFT_DELAY = 1400;
const DEG_PER_SEC = 200;           // 33⅓ RPM
const LIVE_SEC = 4 * 3600;

function tipRadius(deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return Math.hypot(PIVOT.x + TIP.x * c - TIP.y * s - CENTER.x, PIVOT.y + TIP.x * s + TIP.y * c - CENTER.y);
}
const THETA_TABLE = [];
for (let t = 0; t <= 75; t += 0.25) THETA_TABLE.push([t, tipRadius(t)]);
function thetaForRadius(r) {
  for (let i = 1; i < THETA_TABLE.length; i++) {
    const [t0, r0] = THETA_TABLE[i - 1], [t1, r1] = THETA_TABLE[i];
    if (r0 >= r && r >= r1) return t0 + (t1 - t0) * ((r0 - r) / (r0 - r1 || 1));
  }
  return r > THETA_TABLE[0][1] ? THETA_TABLE[0][0] : THETA_TABLE[THETA_TABLE.length - 1][0];
}
const radiusForP = (p) => R_OUT - clamp(p, 0, 1) * (R_OUT - R_IN);
const angleForP = (p) => thetaForRadius(radiusForP(p));
const pForRadius = (r) => clamp((R_OUT - r) / (R_OUT - R_IN), 0, 1);

// ───────────────────────── 면 · 트랙 위치 계산 ─────────────────────────
const trackLen = (tr) => tr.len || 210000;
const sideTotal = (side) => side.tracks.reduce((s, t) => s + trackLen(t), 0);

// (면, 트랙, 트랙 안 진행률) → 면 전체에서의 위치(0~1)
function sideP(al, s, t, frac) {
  const side = al.sides[s];
  if (!side) return 0;
  if (al.kind === 'single' && isLive()) return 0.02;
  let before = 0;
  for (let i = 0; i < t; i++) before += trackLen(side.tracks[i]);
  return clamp((before + clamp(frac, 0, 1) * trackLen(side.tracks[t])) / sideTotal(side), 0, 1);
}
// 면 위치(0~1) → (트랙, 트랙 안 진행률)
function trackAt(al, s, p) {
  const side = al.sides[s];
  let pos = clamp(p, 0, 1) * sideTotal(side);
  for (let i = 0; i < side.tracks.length; i++) {
    const L = trackLen(side.tracks[i]);
    if (pos <= L || i === side.tracks.length - 1) return { t: i, f: clamp(pos / L, 0, 1) };
    pos -= L;
  }
  return { t: 0, f: 0 };
}

// ───────────────────────── 회전 ─────────────────────────
const spin = { angle: Math.random() * 360, v: 0, target: 0, tau: 0.35, running: false, last: 0 };
function setSpin(on, fast = false) {
  const target = on ? DEG_PER_SEC : 0;
  spin.tau = target > spin.v ? 0.32 : fast ? 0.16 : 0.6;
  spin.target = target;
  if (!spin.running && (spin.v !== 0 || spin.target !== 0)) {
    spin.running = true;
    spin.last = performance.now();
    requestAnimationFrame(spinFrame);
  }
}
function spinFrame(t) {
  const dt = Math.min(0.05, Math.max(0, (t - spin.last) / 1000));
  spin.last = t;
  spin.v += (spin.target - spin.v) * (1 - Math.exp(-dt / spin.tau));
  if (spin.target === 0 && spin.v < 1) spin.v = 0;
  spin.angle = (spin.angle + spin.v * dt) % 360;
  const tf = `rotate(${spin.angle.toFixed(2)}deg)`;
  rotor.style.transform = tf;
  platter.style.transform = tf;
  if (spin.v !== 0 || spin.target !== 0) requestAnimationFrame(spinFrame);
  else spin.running = false;
}

// ───────────────────────── 톤암 · 판 애니메이션 ─────────────────────────
let armMoving = false;
let needleDown = false;  // 바늘이 판 위에 닿아 있음(잡음용)
async function armTo(deg, quick = false) {
  armMoving = true;
  stopRunout();
  if (needleDown) { VinylFX.setNeedle(false); VinylFX.lift(); needleDown = false; }
  arm.classList.remove('track');
  arm.classList.toggle('quick', quick);
  tt.classList.add('cue-up');            // 큐 레버로 바늘 들기
  arm.classList.add('lifted');
  await sleep(quick ? 160 : 260);
  arm.style.transform = `rotate(${deg.toFixed(2)}deg)`;
  await sleep(quick ? 500 : 1100);
  tt.classList.remove('cue-up');         // 바늘 내리기
  arm.classList.remove('lifted');
  await sleep(quick ? 160 : 260);
  if (deg > ARM_REST + 1) { VinylFX.drop(); needleDown = true; }
  arm.classList.remove('quick');
  armMoving = false;
}
async function discIn() {
  disc.className = 'disc away notrans';
  void disc.offsetWidth;
  disc.className = 'disc lift';
  await sleep(780);
  disc.className = 'disc drop';
  await sleep(320);
  disc.className = 'disc seekable';
}
async function discOut() {
  disc.className = 'disc lift';
  await sleep(380);
  disc.className = 'disc away';
  await sleep(620);
  disc.className = 'disc away notrans';
}
// 판 뒤집기: 들어 올려 세운 뒤(옆면) 반대 면으로
async function discFlip(swap) {
  disc.className = 'disc lift';
  await sleep(420);
  disc.className = 'disc edge';
  await sleep(330);
  swap();
  disc.className = 'disc lift edge-out';
  await sleep(360);
  disc.className = 'disc drop';
  await sleep(320);
  disc.className = 'disc seekable';
}

// ───────────────────────── 판 모양 (바이닐 색 · 홈 · 라벨) ─────────────────────────
function hashHue(s) {
  let x = 0;
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
  return x % 360;
}

// 트랙 사이 무음 구간(밴드)을 실제 트랙 길이 비율대로 그림
function grooveLayers(al, s, base) {
  const side = al.sides[s];
  const total = sideTotal(side);
  const layers = [];
  let acc = 0;
  for (let i = 0; i < side.tracks.length - 1; i++) {
    acc += trackLen(side.tracks[i]);
    const pct = (radiusForP(acc / total) / DISC_R) * 100;
    // 홈이 없는 매끈한 띠(빛을 반사해 살짝 밝게) + 양쪽 경계
    const q = (d) => `${(pct + d).toFixed(2)}%`;
    layers.push(`radial-gradient(circle closest-side, transparent 0 ${q(-1)}, rgba(0,0,0,.75) ${q(-0.9)} ${q(-0.65)}, ${base} ${q(-0.6)}, rgba(255,255,255,.13) ${q(0)}, ${base} ${q(0.6)}, rgba(0,0,0,.6) ${q(0.65)} ${q(0.85)}, transparent ${q(0.95)})`);
  }
  const inPct = ((R_IN - 2) / DISC_R) * 100;
  const outPct = ((R_OUT + 1) / DISC_R) * 100;
  layers.push(
    // 런아웃(라벨 주변 매끈한 부분)
    `radial-gradient(circle closest-side, transparent 0 34%, ${base} 34% ${inPct.toFixed(2)}%, rgba(255,255,255,.06) ${(inPct + 0.3).toFixed(2)}%, transparent ${(inPct + 0.8).toFixed(2)}%)`,
    // 리드인과 가장자리
    `radial-gradient(circle closest-side, transparent 0 ${outPct.toFixed(2)}%, ${base} ${(outPct + 0.2).toFixed(2)}% 98.2%, rgba(255,255,255,.2) 98.7%, rgba(0,0,0,.65) 99.4%, transparent 100%)`,
    // 소리골
    'repeating-radial-gradient(circle closest-side, rgba(0,0,0,.3) 0 .8px, rgba(255,255,255,.045) .8px 1.3px, rgba(0,0,0,.42) 1.3px 2px)',
  );
  return layers;
}

function applyFace(al, s) {
  const v = al.vinyl || {};
  const base = v.clear ? 'rgba(226,232,238,.3)' : v.color || '#0e0e0e';
  const layers = grooveLayers(al, s, v.picture ? 'rgba(0,0,0,.25)' : base);
  if (v.picture && al.cover) layers.push(`url("${al.cover}") center / cover`);
  rotor.style.backgroundColor = v.picture ? '#111' : base;
  rotor.style.background = layers.join(', ');
  rotor.style.backgroundColor = v.picture ? '#111' : base;
  setLabel(al, s);
}

let labelToken = 0;
function setLabel(al, s) {
  const tok = ++labelToken;
  const L = al.labels && al.labels[s];
  label.style.setProperty('--hue', String(hashHue(al.title || al.key)));
  labelFb.textContent = (al.title || '♪').trim().charAt(0).toUpperCase() || '♪';
  label.classList.remove('has-art');
  // 실제 라벨 사진이 없으면: 앨범 커버의 색과 그림으로 인쇄된 라벨을 만들어 씀
  const useDesign = async () => {
    const src = await designLabel(al, s).catch(() => null);
    if (tok !== labelToken || !src) return;
    label.style.setProperty('--zoom', '1');
    labelImg.onload = () => { if (tok === labelToken) label.classList.add('has-art'); };
    labelImg.onerror = null;
    labelImg.src = src;
  };
  if (L && L.src && !L.cover) {
    label.style.setProperty('--zoom', String(L.zoom || 1));
    labelImg.onload = () => { if (tok === labelToken) label.classList.add('has-art'); };
    labelImg.onerror = () => { if (tok === labelToken) useDesign(); };
    labelImg.src = L.src;
  } else {
    useDesign();
  }
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}
async function dominantColor(src) {
  const img = await loadImage(src);
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const w = 0.15 + (mx - mn) / 255;
    r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
  }
  return `rgb(${(r / n) | 0}, ${(gg / n) | 0}, ${(b / n) | 0})`;
}

// ───────── 인쇄 라벨 만들기 ─────────
// 위쪽 반원: 앨범 커버(테두리 잘라낸 것) / 가운데 띠: SIDE · 33⅓ RPM / 아래: 앨범·아티스트·이 면의 곡 목록
// 바탕색과 포인트 색은 커버에서 뽑아요
const designCache = new Map();
async function coverSquare(al) {
  const src = al.cover || (al.labels && al.labels[0] && al.labels[0].cover && al.labels[0].src);
  if (!src) return null;
  const yt = String(src).match(/i\.ytimg\.com\/vi\/([\w-]{11})\//);
  for (const u of yt ? [thumb(yt[1], 'maxresdefault'), thumb(yt[1], 'hqdefault')] : [src]) {
    const out = await coverLabel(u).catch(() => null);
    if (out) return loadImage(out).catch(() => null);
  }
  return null;
}
function paletteOf(img, hue) {
  if (!img) return { base: `hsl(${hue} 55% 46%)`, accent: `hsl(${(hue + 40) % 360} 60% 70%)`, lum: 0.35 };
  const N = 40, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data;
  const buckets = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const sat = mx ? (mx - mn) / mx : 0;
    const k = (r >> 5) * 64 + (gg >> 5) * 8 + (b >> 5);
    const e = buckets.get(k) || { n: 0, w: 0, r: 0, g: 0, b: 0 };
    const w = 1 + sat * 2.5 - (mx > 235 && sat < 0.1 ? 0.6 : 0) - (mx < 25 ? 0.6 : 0); // 흰·검은 바탕보다 색 있는 쪽
    e.n++; e.w += w; e.r += r; e.g += gg; e.b += b;
    buckets.set(k, e);
  }
  const list = [...buckets.values()].map((e) => ({ w: e.w, c: [e.r / e.n, e.g / e.n, e.b / e.n] })).sort((a, b) => b.w - a.w);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const base = list[0].c;
  const acc = (list.find((x) => dist(x.c, base) > 110) || { c: base.map((v) => (v > 128 ? v * 0.55 : Math.min(255, v * 1.6 + 40))) }).c;
  const rgb = (c) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;
  const lum = (0.299 * base[0] + 0.587 * base[1] + 0.114 * base[2]) / 255;
  return { base: rgb(base), accent: rgb(acc), lum };
}
function fitFont(g, text, maxW, size, min, weight) {
  let sz = size;
  for (; sz > min; sz -= 1) { g.font = `${weight} ${sz}px ${LABEL_FONT}`; if (g.measureText(text).width <= maxW) return text; }
  g.font = `${weight} ${min}px ${LABEL_FONT}`;
  let t2 = text;
  while (t2.length > 1 && g.measureText(t2 + '…').width > maxW) t2 = t2.slice(0, -1);
  return t2 === text ? text : t2 + '…';
}
const LABEL_FONT = '"Helvetica Neue", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", Arial, sans-serif';
function arcText(g, text, r, size, weight = 600) {
  g.font = `${weight} ${size}px ${LABEL_FONT}`;
  const spacing = size * 0.08;
  const chars = [...text];
  const widths = chars.map((ch) => g.measureText(ch).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0);
  let acc = 0;
  const start = Math.PI / 2 + total / r / 2;
  chars.forEach((ch, i) => {
    const a = start - (acc + widths[i] / 2) / r;
    g.save();
    g.translate(r * Math.cos(a), r * Math.sin(a));
    g.rotate(a - Math.PI / 2);
    g.fillText(ch, 0, 0);
    g.restore();
    acc += widths[i];
  });
}
async function designLabel(al, s) {
  const side = al.sides[s] || al.sides[0];
  const key = `${al.key}|${s}|${al.cover || ''}|${LANG}|${side.tracks.map((x) => dTitle(x)).join('/')}`;
  if (designCache.has(key)) return designCache.get(key);
  const img = await coverSquare(al);
  const pal = paletteOf(img, hashHue(al.title || al.key));
  const dark = pal.lum > 0.58;
  const ink = dark ? 'rgba(20,16,12,.9)' : 'rgba(250,246,238,.94)';
  const inkSoft = dark ? 'rgba(20,16,12,.62)' : 'rgba(250,246,238,.7)';
  const S = 640, R = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(R, R);
  g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.clip();
  // 바탕(인쇄 종이 느낌의 은은한 음영)
  g.fillStyle = pal.base; g.fillRect(-R, -R, S, S);
  const shade = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
  shade.addColorStop(0, 'rgba(255,255,255,.06)'); shade.addColorStop(1, 'rgba(0,0,0,.14)');
  g.fillStyle = shade; g.fillRect(-R, -R, S, S);
  // 위쪽: 커버 그림
  const cut = -0.17 * R;
  if (img) {
    g.save();
    g.beginPath(); g.rect(-R, -R, S, R + cut); g.clip();
    const bandH = R + cut;                      // 보이는 높이
    const srcH = img.height * (bandH / S);      // 원본에서 같은 비율의 띠
    const sy = Math.max(0, Math.min(img.height - srcH, img.height * 0.42 - srcH / 2));
    g.drawImage(img, 0, sy, img.width, srcH, -R, -R, S, bandH);
    g.restore();
  } else {
    g.fillStyle = pal.accent; g.fillRect(-R, -R, S, R + cut);
  }
  // 인쇄 띠 두 줄
  g.fillStyle = pal.accent; g.fillRect(-R, cut, S, R * 0.035);
  g.fillStyle = ink; g.fillRect(-R, cut + R * 0.035, S, R * 0.012);
  // 가운데 줄: SIDE A  ●  33⅓ RPM
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink;
  g.font = `800 ${R * 0.085}px ${LABEL_FONT}`;
  g.fillText(`SIDE ${side.name}`, -R * 0.5, R * 0.05);
  g.font = `600 ${R * 0.07}px ${LABEL_FONT}`;
  g.fillText('33⅓ RPM', R * 0.5, R * 0.05);
  // 앨범 · 아티스트
  const chord = (y) => 2 * Math.sqrt(Math.max(0, R * R - y * y)) * 0.8;
  let y = R * 0.27;
  g.fillStyle = ink;
  const titleText = fitFont(g, dAlbum(al).toUpperCase(), chord(y) * 0.92, R * 0.115, R * 0.06, 800);
  g.fillText(titleText, 0, y);
  y += R * 0.115;
  g.fillStyle = inkSoft;
  g.fillText(fitFont(g, dArtist(al), chord(y) * 0.9, R * 0.075, R * 0.05, 600), 0, y);
  // 이 면의 곡 목록(공간이 되는 만큼)
  y += R * 0.1;
  g.fillStyle = ink;
  const fs = R * (side.tracks.length > 6 ? 0.045 : 0.052);
  g.font = `500 ${fs}px ${LABEL_FONT}`;
  const items = side.tracks.map((tr) => `${tr.n} ${dTitle(tr)}`);
  let line = '';
  const lines = [];
  for (const it of items) {
    const next = line ? `${line}  ·  ${it}` : it;
    const w = chord(y + lines.length * fs * 1.35) * 0.86;
    if (line && g.measureText(next).width > w) { lines.push(line); line = it; } else line = next;
  }
  if (line) lines.push(line);
  const maxLines = Math.max(1, Math.floor((R * 0.86 - y) / (fs * 1.35)));
  lines.slice(0, maxLines).forEach((l, k) => {
    const yy = y + k * fs * 1.35;
    const text = k === maxLines - 1 && lines.length > maxLines ? l + ' …' : l;
    g.fillText(fitFont(g, text, chord(yy) * 0.9, fs, fs * 0.8, 500), 0, yy);
  });
  // 바깥 테두리와 아래쪽 둥근 글씨
  g.strokeStyle = inkSoft; g.lineWidth = R * 0.008;
  g.beginPath(); g.arc(0, 0, R * 0.95, 0, Math.PI * 2); g.stroke();
  g.fillStyle = inkSoft;
  arcText(g, `STEREO  ·  ${al.year ? '℗ ' + al.year + '  ·  ' : ''}LP ROOM`, R * 0.895, R * 0.045);
  const url = c.toDataURL('image/jpeg', 0.9);
  designCache.set(key, url);
  return url;
}

// 커버 이미지 → 라벨용 정사각 이미지
//   1) 가장자리부터 한 줄씩 보며 단색 테두리(흰 액자, 검은 레터박스)를 잘라냄
//   2) 남은 그림의 가운데를 정사각으로, 조금 더 확대(원 바깥으로 잘려 나갈 모서리를 고려)
const coverLabelCache = new Map();
async function coverLabel(src) {
  if (coverLabelCache.has(src)) return coverLabelCache.get(src);
  const img = await loadImage(src);
  const W = img.naturalWidth, H = img.naturalHeight;
  if (W <= 120) return null; // 유튜브 '이미지 없음' 자리표시
  const N = 128, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data;
  const at = (x, y) => (y * N + x) * 4;
  // 한 줄이 거의 단색이고, 바깥 테두리 색과 비슷하면 '테두리'
  const lineFlat = (pts, ref) => {
    let sum = [0, 0, 0], sq = [0, 0, 0], far = 0;
    for (const i of pts) {
      for (let k = 0; k < 3; k++) { sum[k] += d[i + k]; sq[k] += d[i + k] * d[i + k]; }
      if (Math.abs(d[i] - ref[0]) + Math.abs(d[i + 1] - ref[1]) + Math.abs(d[i + 2] - ref[2]) > 60) far++;
    }
    const n = pts.length;
    const sd = Math.max(...[0, 1, 2].map((k) => Math.sqrt(Math.max(0, sq[k] / n - (sum[k] / n) ** 2))));
    return sd < 14 && far / n < 0.04;
  };
  const row = (y) => Array.from({ length: N }, (_, x) => at(x, y));
  const col = (x) => Array.from({ length: N }, (_, y) => at(x, y));
  const refOf = (i) => [d[i], d[i + 1], d[i + 2]];
  let top = 0, bottom = N - 1, left = 0, right = N - 1;
  const lim = N * 0.3;
  while (top < lim && lineFlat(row(top), refOf(at(N >> 1, 0)))) top++;
  while (N - 1 - bottom < lim && lineFlat(row(bottom), refOf(at(N >> 1, N - 1)))) bottom--;
  while (left < lim && lineFlat(col(left), refOf(at(0, N >> 1)))) left++;
  while (N - 1 - right < lim && lineFlat(col(right), refOf(at(N - 1, N >> 1)))) right--;
  // 원본 좌표의 그림 영역(테두리 경계의 번짐을 피하려고 1px 더 안쪽)
  const pad = 1;
  const bx = ((left + (left ? pad : 0)) / N) * W, by = ((top + (top ? pad : 0)) / N) * H;
  const bw = ((right - left + 1 - (left ? pad : 0) - (right < N - 1 ? pad : 0)) / N) * W;
  const bh = ((bottom - top + 1 - (top ? pad : 0) - (bottom < N - 1 ? pad : 0)) / N) * H;
  const ZOOM = 1.12;
  const side = Math.min(bw, bh) / ZOOM;
  const sx = bx + (bw - side) / 2, sy = by + (bh - side) / 2;
  const OUT = 600, o = document.createElement('canvas');
  o.width = o.height = OUT;
  o.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, OUT, OUT);
  const url = o.toDataURL('image/jpeg', 0.9);
  coverLabelCache.set(src, url);
  return url;
}

// 라벨 사진에서 라벨 원의 크기를 찾아, 라벨이 판 가운데를 꽉 채우도록 확대 비율 계산
async function analyzeLabel(src) {
  try {
    const img = await loadImage(src);
    const N = 200, c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    const px = (x, y) => { const i = ((y | 0) * N + (x | 0)) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // 라벨 기준색: 중심에서 반지름 18~24 링의 평균
    const ref = [0, 0, 0];
    let n = 0;
    for (let a = 0; a < 360; a += 15) for (let r = 18; r <= 24; r += 3) {
      const p = px(100 + r * Math.cos(a * Math.PI / 180), 100 + r * Math.sin(a * Math.PI / 180));
      ref[0] += p[0]; ref[1] += p[1]; ref[2] += p[2]; n++;
    }
    ref[0] /= n; ref[1] /= n; ref[2] /= n;
    if (Math.max(...ref) < 40) return 1.2; // 검은 라벨은 판과 구분이 어려움 → 기본값
    const edges = [];
    for (let a = 0; a < 360; a += 15) {
      const ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
      let run = 0;
      for (let r = 26; r < 99; r++) {
        if (dist(px(100 + r * ca, 100 + r * sa), ref) > 95) { if (++run >= 3) { edges.push(r - 2); break; } } else run = 0;
      }
    }
    if (edges.length < 8) return 1.12;
    edges.sort((x, y) => x - y);
    const R = edges[Math.floor(edges.length * 0.6)];
    return clamp((100 / R) * 0.97, 1, 3);
  } catch {
    return 1.15;
  }
}

// Discogs 사진 중 '라벨 사진'인지 판별: 가운데에 둥근 라벨이 있고 경계가 고르게 원형인지
async function detectLabel(src) {
  try {
    const img = await loadImage(src);
    const N = 160, H = N / 2, c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true });
    const s0 = Math.min(img.naturalWidth, img.naturalHeight);
    if (Math.max(img.naturalWidth, img.naturalHeight) / s0 > 1.35) return null; // 정사각형에 가까운 사진만
    g.drawImage(img, (img.naturalWidth - s0) / 2, (img.naturalHeight - s0) / 2, s0, s0, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    const px = (x, y) => { const i = ((y | 0) * N + (x | 0)) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const ref = [0, 0, 0];
    let n = 0;
    for (let a = 0; a < 360; a += 15) for (let r = 12; r <= 18; r += 3) {
      const q = px(H + r * Math.cos(a * Math.PI / 180), H + r * Math.sin(a * Math.PI / 180));
      ref[0] += q[0]; ref[1] += q[1]; ref[2] += q[2]; n++;
    }
    ref[0] /= n; ref[1] /= n; ref[2] /= n;
    const edges = [];
    for (let a = 0; a < 360; a += 10) {
      const ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
      let run = 0;
      for (let r = 20; r < H - 1; r++) {
        if (dist(px(H + r * ca, H + r * sa), ref) > 90) { if (++run >= 3) { edges.push(r - 2); break; } } else run = 0;
      }
    }
    // 라벨 글자 때문에 일찍 끊기는 광선도 있으니, 같은 반지름에 몰린 광선 묶음을 찾음
    let bestR = 0, bestN = 0;
    for (const r0 of edges) {
      const k = edges.filter((r) => Math.abs(r - r0) <= Math.max(3, r0 * 0.07)).length;
      if (k > bestN || (k === bestN && r0 > bestR)) { bestN = k; bestR = r0; }
    }
    // 네 모서리(라벨 바깥 = 판이나 배경)가 라벨 색과 확실히 달라야 함
    const corners = [[6, 6], [N - 7, 6], [6, N - 7], [N - 7, N - 7]].map(([x, y]) => px(x, y));
    const cornerDiff = corners.filter((q) => dist(q, ref) > 90).length;
    if (bestN < 11 || bestR < 24 || cornerDiff < 3) return null;
    const ring = edges.filter((r) => Math.abs(r - bestR) <= Math.max(3, bestR * 0.07)).sort((x, y) => x - y);
    const R = ring[ring.length >> 1];
    return { zoom: clamp((H / R) * 0.97, 1, 3) };
  } catch {
    return null; // 이미지에 CORS 가 없으면 판별 불가 → 그려 넣는 라벨 사용
  }
}

// ───────────────────────── 화면 표시 ─────────────────────────
const fmt = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const curAlbum = () => (cur.key ? findAlbum(cur.key) : null);
const shownTrack = () => (cur.track >= 0 ? cur.track : desired.track);

function renderNow() {
  const al = curAlbum();
  if (!al) {
    $('#nowTitle').textContent = t('emptyTitle');
    $('#nowArtist').textContent = t('emptySub');
  } else {
    const side = al.sides[cur.side] || al.sides[0];
    const tr = side.tracks[shownTrack()] || side.tracks[0];
    $('#nowTitle').textContent = dTitle(tr) || dAlbum(al) || t('loadingTitle');
    $('#nowTitle').title = origTip(dTitle(tr), tr && tr.title);
    $('#nowArtist').textContent = al.kind === 'single'
      ? al.artist || ' '
      : `${dArtist(al)} · ${dAlbum(al)} · ${t('sideTrack', { side: side.name, n: tr ? tr.n : '' })}`;
  }
  updateDocTitle();
  renderSource();
  renderJacket();
}
// 지금 소리가 나오는 유튜브 영상 링크(출처 표시)
function renderSource() {
  const a = $('#srcLink');
  a.href = cur.vid ? `https://www.youtube.com/watch?v=${cur.vid}${cur.st ? `&t=${Math.floor(cur.st)}s` : ''}` : 'https://www.youtube.com/';
  a.hidden = !cur.vid;
  const al = curAlbum();
  const tr = al && al.sides[cur.side] && al.sides[cur.side].tracks[cur.track];
  // 어느 채널의 음원인지 보여주기(✓ = 공식 음원으로 확인됨)
  a.textContent = !(tr && tr.ch) ? t('srcLink')
    : tr.via === 'rerec' ? t('srcRerec', { ch: tr.ch })
      : t('srcVia', { ch: tr.ch, ok: tr.via && tr.via !== 'other' ? ' ✓' : '' });
  a.title = tr && tr.via === 'rerec' ? t('rerecTitle') : '';
}

// NOW PLAYING: 턴테이블에 올라간 LP 의 재킷을 크게
let npKey = null;
function renderJacket() {
  const al = curAlbum();
  const jacket = $('#npJacket');
  const img = $('#npCover');
  $('#npTitle').textContent = al ? dAlbum(al) || t('loadingTitle') : '\u00a0';
  $('#npTitle').title = al ? origTip(dAlbum(al), al.title) : '';
  $('#npSub').textContent = al
    ? [dArtist(al), al.year, al.kind === 'single' ? t('single') : al.real ? (al.discs > 1 ? `${al.discs}LP` : 'LP') : t('virtualLp')].filter(Boolean).join(' · ')
    : '\u00a0';
  const key = al ? al.key : null;
  if (key === npKey) return;
  npKey = key;
  jacket.classList.remove('has-art');
  jacket.classList.add('swap');
  setTimeout(() => jacket.classList.remove('swap'), 350);
  if (!al) { img.removeAttribute('src'); return; }
  // 가능한 한 큰 이미지 → 안 되면 원래 크기
  const vid = al.kind === 'single' && al.sides[0].tracks[0].vid;
  const tries = vid
    ? [thumb(vid, 'maxresdefault'), thumb(vid, 'hqdefault')]
    : [String(al.cover || '').replace(/-(250|500)\.jpg$/, '-1200.jpg'), al.cover].filter((u, i, arr) => u && arr.indexOf(u) === i);
  let i = 0;
  const next = () => {
    if (npKey !== key || i >= tries.length) return;
    img.src = tries[i++];
  };
  img.onload = () => {
    if (npKey !== key) return;
    if (vid && img.naturalWidth <= 120) { next(); return; } // 유튜브의 '이미지 없음' 자리표시
    jacket.classList.add('has-art');
  };
  img.onerror = next;
  next();
}
function updateDocTitle() {
  const al = curAlbum();
  const tr = al && al.sides[cur.side] && al.sides[cur.side].tracks[shownTrack()];
  document.title = al ? `${desired.playing ? '▶ ' : ''}${dTitle(tr) || dAlbum(al)} · LP Room` : 'LP Room';
}

// 트랙 리스트 패널
let viewSide = 0;
function renderTracks() {
  const box = $('#tracks');
  const al = curAlbum();
  if (!al || al.kind === 'single') { box.hidden = true; return; }
  box.hidden = false;
  if (viewSide >= al.sides.length) viewSide = 0;
  $('#tracksCover').src = al.cover || '';
  $('#tracksTitle').textContent = dAlbum(al);
  $('#tracksTitle').title = origTip(dAlbum(al), al.title);
  localizeAndRender(al);
  const kind = al.real ? t('realLpInfo', { lp: al.discs > 1 ? `${al.discs}LP` : 'LP', sides: al.sides.length }) + (al.src === 'discogs' ? ' · Discogs' : '') : t('virtualLpInfo');
  $('#tracksSub').textContent = `${dArtist(al)}${al.year ? ' · ' + al.year : ''} · ${kind}`;
  const tabs = al.sides.map((sd, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.role = 'tab';
    b.textContent = sd.name;
    b.title = t('sideName', { side: sd.name }) + (al.discs > 1 ? t('sideDisc', { disc: sd.disc }) : '');
    b.setAttribute('aria-selected', String(i === viewSide));
    if (i === cur.side && desired.playing) b.classList.add('playing');
    b.addEventListener('click', () => { viewSide = i; renderTracks(); });
    return b;
  });
  $('#sideTabs').replaceChildren(...tabs);
  const side = al.sides[viewSide];
  const items = side.tracks.map((tr, i) => {
    const li = document.createElement('li');
    li.tabIndex = 0;
    if (viewSide === cur.side && i === shownTrack()) li.classList.add('current');
    if (tr.bad) li.classList.add('bad');
    if (tr.via === 'rerec') { li.classList.add('rerec'); li.title = t('rerecTitle'); }
    const n = document.createElement('span'); n.className = 'tn'; n.textContent = tr.n;
    const t = document.createElement('span'); t.className = 'tt-name'; t.textContent = dTitle(tr);
    if (dTitle(tr) !== tr.title) t.title = tr.title;
    const l = document.createElement('span'); l.className = 'tl'; l.textContent = tr.len ? fmt(tr.len / 1000) : '';
    li.append(n, t, l);
    li.addEventListener('click', () => selectTrack(viewSide, i, 0));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectTrack(viewSide, i, 0); } });
    return li;
  });
  const total = document.createElement('li');
  total.className = 'note';
  total.textContent = t('sideTotal', { side: side.name, n: side.tracks.length, time: fmt(sideTotal(side) / 1000) });
  $('#trackList').replaceChildren(...items, total);
}

function setGlow(al) {
  if (!al.cover) return;
  dominantColor(al.cover)
    .then((c) => document.documentElement.style.setProperty('--glow', c))
    .catch(() => document.documentElement.style.setProperty('--glow', `hsl(${hashHue(al.title || '')} 50% 35%)`));
}

// ───────────────────────── 유튜브 플레이어 ─────────────────────────
let player = null;
let playerReady = false;

window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('ytPlayer', {
    width: '100%',
    height: '100%',
    playerVars: { playsinline: 1, rel: 0, iv_load_policy: 3, origin: location.origin },
    events: { onReady: onPlayerReady, onStateChange: onPlayerState, onError: onPlayerError },
  });
};

function onPlayerReady() {
  playerReady = true;
  player.setVolume(settings.vol);
  const al = curAlbum();
  const tr = al && al.sides[cur.side] && al.sides[cur.side].tracks[desired.track];
  if (tr && tr.vid) {
    player.cueVideoById({ videoId: tr.vid, startSeconds: (tr.st || 0) + (resumeAt || 0) });
    cur.track = desired.track;
    cur.vid = tr.vid;
    cur.st = tr.st != null ? tr.st : null;
    resumeAt = 0;
    setTimeout(renderSource, 1500);
  }
}

// 한 영상을 여러 곡으로 나눈 LP(메들리·전곡 영상): 트랙에 st(시작 초)·en(끝 초)이 있어요.
//   그런 트랙에서는 시간·길이·이동을 모두 그 곡 구간 기준으로 계산해요
const curTrackObj = () => { const al = curAlbum(); return al && al.sides[cur.side] && al.sides[cur.side].tracks[cur.track]; };
const segOf = (tr) => (tr && tr.st != null ? { st: tr.st, en: tr.en || 0 } : null);
const curSeg = () => (cur.st != null ? segOf(curTrackObj()) : null);
const rawDuration = () => (playerReady && player.getDuration ? player.getDuration() || 0 : 0);
const rawTime = () => (playerReady && player.getCurrentTime ? player.getCurrentTime() || 0 : 0);
const duration = () => { const sg = curSeg(); return sg ? Math.max(0, (sg.en || rawDuration()) - sg.st) : rawDuration(); };
const currentTime = () => { const sg = curSeg(); return sg ? clamp(rawTime() - sg.st, 0, duration()) : rawTime(); };
const seekIn = (sec) => { const sg = curSeg(); player.seekTo((sg ? sg.st : 0) + sec, true); };
const playerState = () => (playerReady && player.getPlayerState ? player.getPlayerState() : -1);
const isLive = () => duration() > LIVE_SEC;
// 플레이어가 지금 트랙 영상을 제대로 물고 있는지(로딩 중에는 시간이 엉뚱하게 나옴)
const playerOnCur = () => {
  if (!playerReady || !cur.vid || !player.getVideoData) return false;
  const vd = player.getVideoData();
  if (!vd || vd.video_id !== cur.vid || ![1, 2, 3].includes(playerState())) return false;
  const sg = curSeg(); // 같은 영상의 다른 곡 위치에 있으면 아직 아님
  return !sg || (rawTime() >= sg.st - 1.5 && (!sg.en || rawTime() <= sg.en + 1));
};
const currentFrac = () => {
  if (pendingFrac != null) return pendingFrac;
  const d = duration();
  if (!cur.vid || !d || d > LIVE_SEC) return 0;
  return clamp(currentTime() / d, 0, 1);
};

function onPlayerState(e) {
  if (switching) return;
  const S = YT.PlayerState;
  if (e.data === S.PLAYING) {
    if (!desired.playing) { desired.playing = true; reconcile(); }
    learnLength();
    fillSingleMeta();
    renderSource();
  } else if (e.data === S.PAUSED) {
    if (performance.now() < segPauseUntil) return; // 곡 구간 끝에서 일부러 멈춘 것
    if (desired.playing && cur.armOn && !armMoving && !busy) { desired.playing = false; reconcile(); }
  } else if (e.data === S.ENDED) {
    if (settings.repeat) { seekIn(0); player.playVideo(); return; }
    if (curSeg()) { segEnded(); return; }
    advance();
  }
}

// 구간 곡이 끝났을 때(같은 영상이 계속 흘러가므로 직접 넘겨요)
let segPauseUntil = 0;
let segEndTok = '';
function segEnded() {
  const tok = `${cur.key}|${cur.side}|${cur.track}|${cur.st}`;
  if (tok === segEndTok) return;
  segEndTok = tok;
  if (settings.repeat) { segEndTok = ''; seekIn(0); player.playVideo(); return; }
  const al = curAlbum();
  const n = al && nextPos(al, cur.side, cur.track);
  // 면이 바뀌거나 끝나면 소리를 멈춰 두고(런아웃 홈), 같은 면 다음 곡이면 그대로 이어서
  if (!n || n.s !== cur.side) { segPauseUntil = performance.now() + 1500; player.pauseVideo(); }
  advance();
}
function checkSegEnd() {
  const sg = curSeg();
  if (!sg || !sg.en || !desired.playing || playerState() !== 1 || !playerOnCur()) return;
  if (rawTime() >= sg.en - 0.15) segEnded();
}

function onPlayerError(e) {
  const al = curAlbum();
  const tr = al && al.sides[cur.side] && al.sides[cur.side].tracks[desired.track];
  if (!tr) return;
  tr.bad = true;
  tr.vid = null;
  saveCrate();
  renderTracks();
  toast(e.data === 101 || e.data === 150
    ? t('embedBlocked', { t: dTitle(tr) })
    : t('cantPlay', { t: dTitle(tr) }));
  setTimeout(() => advance(), 500);
}

// 싱글(길이 정보 없음)은 실제 영상 길이를 배워서 저장
function learnLength() {
  const al = curAlbum();
  const tr = al && al.sides[cur.side] && al.sides[cur.side].tracks[cur.track];
  const d = duration();
  if (tr && !tr.len && d && d < LIVE_SEC) { tr.len = Math.round(d * 1000); saveCrate(); }
}
function fillSingleMeta() {
  const al = curAlbum();
  if (!al || al.kind !== 'single' || !al.pending || !player.getVideoData) return;
  const vd = player.getVideoData();
  if (!vd || !vd.title) return;
  const m = cleanMeta(vd.title, vd.author);
  Object.assign(al, { title: m.title, artist: m.artist, pending: false });
  al.sides[0].tracks[0].title = m.title;
  saveCrate();
  renderCrate();
  renderNow();
}

let fadeVol = null;
async function fadeOutAndPause() {
  if (!playerReady) return;
  if (playerState() === 1) {
    const v = settings.vol;
    for (let i = 1; i <= 6; i++) { player.setVolume(Math.round(v * (1 - i / 6))); await sleep(40); }
    fadeVol = v;
  }
  player.pauseVideo();
}
function restoreVolume() {
  if (fadeVol != null && playerReady) { player.setVolume(settings.vol); fadeVol = null; }
}

// ───────────────────────── 재생 엔진 ─────────────────────────
const desired = { key: null, side: 0, track: 0, playing: false };
let inRunout = false;
const cur = { key: null, side: -1, track: -1, vid: null, st: null, armOn: false };
let busy = false;
let switching = false;
let pausedAt = 0;
let pendingFrac = null;  // 바늘을 내릴 트랙 안 위치(0~1)
let needleJump = false;  // 재생 중 다른 위치로 바늘 옮기기
let resumeAt = 0;
let autoplayCheck = 0;

async function liftToRest() {
  if (cur.armOn) {
    await fadeOutAndPause();
    setSpin(false, true);
    await armTo(ARM_REST);
    cur.armOn = false;
  } else if (playerReady && playerState() === 1) {
    player.pauseVideo();
  }
}

async function reconcile() {
  if (busy) return;
  busy = true;
  try {
    for (let guard = 0; guard < 60; guard++) {
      updatePlayingUI();
      if (desired.key && !findAlbum(desired.key)) desired.key = null;

      // 0) 판 내리기(레코드장에서 뺐을 때)
      if (!desired.key && cur.key) {
        switching = true;
        await liftToRest();
        if (playerReady) player.stopVideo();
        setSpin(false, true);
        const prev = cur.key;
        await discOut();
        markSleeve(prev, false);
        Object.assign(cur, { key: null, side: -1, track: -1, vid: null });
        switching = false;
        restoreVolume();
        renderNow();
        renderTracks();
        continue;
      }

      // 1) 다른 LP 로 교체
      if (desired.key && desired.key !== cur.key) {
        switching = true;
        await liftToRest();
        if (cur.key) {
          setSpin(false, true);
          const prev = cur.key;
          await discOut();
          markSleeve(prev, false);
        }
        const al = findAlbum(desired.key);
        Object.assign(cur, { key: desired.key, side: desired.side, track: -1, vid: null });
        viewSide = cur.side;
        applyFace(al, cur.side);
        setGlow(al);
        markSleeve(cur.key, true);
        renderNow();
        renderTracks();
        await discIn();
        switching = false;
        restoreVolume();
        continue;
      }
      if (!cur.key) break;
      const al = curAlbum();

      // 2) 다른 면: 같은 판이면 뒤집고, 다른 판(2LP)이면 바꿔 올리기
      if (desired.side !== cur.side) {
        switching = true;
        await liftToRest();
        const from = al.sides[cur.side], to = al.sides[desired.side];
        setSpin(false, true);
        await sleep(450);
        if (from && to && from.disc === to.disc) await discFlip(() => applyFace(al, desired.side));
        else { await discOut(); applyFace(al, desired.side); await discIn(); }
        Object.assign(cur, { side: desired.side, track: -1, vid: null });
        viewSide = cur.side;
        renderNow();
        renderTracks();
        switching = false;
        restoreVolume();
        continue;
      }

      // 3) 재생: 음원 준비 → 플래터 회전 → 톤암이 트랙 위치로 → 바늘이 닿는 순간 재생
      if (desired.playing) {
        pausedAt = 0;
        const tr = al.sides[cur.side].tracks[desired.track];
        if (!tr) { desired.track = 0; continue; }
        if (!tr.vid) {
          switching = true;
          const res = await ensureVid(al, cur.side, desired.track);
          switching = false;
          if (res !== true) {
            if (res === 'nokey') { desired.playing = false; continue; }
            tr.bad = true;
            saveCrate();
            renderTracks();
            const n = nextPos(al, desired.side, desired.track);
            if (n) { desired.side = n.s; desired.track = n.t; pendingFrac = null; } else desired.playing = false;
            continue;
          }
          renderTracks();
        }
        setSpin(true);
        if (!cur.armOn || needleJump) {
          const jumping = cur.armOn && needleJump;
          needleJump = false;
          if (jumping && playerState() === 1) { switching = true; player.pauseVideo(); }
          const sameTrack = cur.track === desired.track;
          const f = pendingFrac != null ? pendingFrac : sameTrack ? currentFrac() : 0;
          await armTo(angleForP(sideP(al, cur.side, desired.track, f)), jumping);
          cur.armOn = true;
          if (!desired.playing) { switching = false; continue; }
          startTrack(al, desired.track, f);
          switching = false;
          continue;
        }
        if (cur.track !== desired.track) { startTrack(al, desired.track, pendingFrac != null ? pendingFrac : 0); continue; }
        break;
      }

      // 4) 일시정지: 감속 → 잠시 뒤 톤암 복귀
      setSpin(false);
      if (cur.armOn) {
        if (!pausedAt) pausedAt = performance.now();
        const left = ARM_LIFT_DELAY - (performance.now() - pausedAt);
        if (left > 0) { await sleep(Math.min(left, 200)); continue; }
        await armTo(ARM_REST);
        cur.armOn = false;
        continue;
      }
      break;
    }
  } finally {
    busy = false;
    switching = false;
    updatePlayingUI();
  }
}

// 트랙 재생 시작(같은 트랙이면 이어서, 다른 트랙이면 새로 불러오기)
function startTrack(al, t, f) {
  const tr = al.sides[cur.side].tracks[t];
  if (!playerReady || !tr || !tr.vid) return;
  const sg = segOf(tr);
  const lenS = trackLen(tr) / 1000;
  const at = (sg ? sg.st : 0) + (f > 0.003 ? f * lenS : 0);
  const onVid = player.getVideoData && (player.getVideoData() || {}).video_id === tr.vid && [1, 2, 3, 5].includes(playerState());
  if (cur.vid === tr.vid && cur.track === t && cur.st === (sg ? sg.st : null)) {
    if (pendingFrac != null) { const d = duration(); if (d) seekIn(f * d); }
    player.playVideo();
  } else if (sg && onVid) {
    // 같은 영상의 다른 곡: 바로 이어지는 자리면 그대로 흘려보내고(끊김 없이), 아니면 그 곡 위치로
    if (Math.abs(rawTime() - at) > 1.5) player.seekTo(at, true);
    player.playVideo();
  } else {
    player.loadVideoById({ videoId: tr.vid, startSeconds: at });
  }
  restoreVolume();
  cur.track = t;
  cur.vid = tr.vid;
  cur.st = sg ? sg.st : null;
  segEndTok = '';
  pendingFrac = null;
  renderNow();
  renderTracks();
  watchAutoplay();
}

function watchAutoplay() {
  clearTimeout(autoplayCheck);
  autoplayCheck = setTimeout(() => {
    const s = playerState();
    if (desired.playing && cur.armOn && s !== 1 && s !== 3 && !busy) {
      toast(t('autoplayBlocked'));
      desired.playing = false;
      reconcile();
    }
  }, 4000);
}

function updatePlayingUI() {
  document.body.classList.toggle('is-playing', desired.playing);
  tt.classList.toggle('powered', desired.playing && !!cur.key);
  $('#play').setAttribute('aria-label', desired.playing ? t('pause') : t('play'));
  updateDocTitle();
}

// ───────────────────────── 조작 ─────────────────────────
function nextPos(al, s, t) {
  t++;
  if (t >= al.sides[s].tracks.length) { s++; t = 0; if (s >= al.sides.length) return null; }
  return { s, t };
}
function prevPos(al, s, t) {
  t--;
  if (t < 0) { s--; if (s < 0) return null; t = al.sides[s].tracks.length - 1; }
  return { s, t };
}

function selectAlbum(key, { side = 0, track = 0, play = true } = {}) {
  if (!findAlbum(key)) return;
  if (key === cur.key && key === desired.key) { if (play && !desired.playing) togglePlay(); return; }
  Object.assign(desired, { key, side, track, playing: play });
  pendingFrac = null;
  reconcile();
}
function selectTrack(s, t, f = 0) {
  if (!cur.key) return;
  desired.side = s;
  desired.track = t;
  pendingFrac = f;
  desired.playing = true;
  if (cur.armOn && cur.side === s) needleJump = true;
  reconcile();
}
function play() {
  if (!desired.key) {
    const first = crate[0];
    if (first) selectAlbum(first.key);
    else toast(t('crateFirst'));
    return;
  }
  desired.playing = true;
  reconcile();
}
function pause() {
  stopRunout();
  desired.playing = false;
  if (playerReady) player.pauseVideo();
  reconcile();
}
const togglePlay = () => (desired.playing ? pause() : play());

function nextAlbumKey(step) {
  if (!crate.length) return null;
  const i = crate.findIndex((a) => a.key === desired.key);
  if (settings.shuffle && crate.length > 1) {
    let j;
    do { j = Math.floor(Math.random() * crate.length); } while (j === i);
    return crate[j].key;
  }
  return crate[(i + step + crate.length) % crate.length].key;
}

// 다음 트랙 → 면 끝이면 뒤집기 → 판 끝이면 다음 LP
let runoutTok = 0;
function stopRunout() {
  if (!inRunout) return;
  runoutTok++;
  inRunout = false;
  VinylFX.setRunout(false);
}
async function advance() {
  const al = findAlbum(desired.key);
  if (!al) return;
  const n = nextPos(al, desired.side, desired.track);
  // 면이 끝났으면 런아웃 홈에서 두 바퀴쯤 돈 뒤에 바늘을 듦
  if ((!n || n.s !== desired.side) && cur.armOn && !settings.repeat) {
    const tok = ++runoutTok;
    const snap = `${desired.key}|${desired.side}|${desired.track}`;
    inRunout = true;
    arm.classList.add('track');
    arm.style.transform = `rotate(${thetaForRadius(R_IN - 4).toFixed(2)}deg)`;
    VinylFX.setRunout(true);
    await sleep(VinylFX.REV * 2 * 1000);
    if (tok !== runoutTok) return;
    stopRunout();
    if (snap !== `${desired.key}|${desired.side}|${desired.track}` || !desired.playing) return;
  }
  if (n) {
    desired.side = n.s;
    desired.track = n.t;
    desired.playing = true;
    pendingFrac = null;
    reconcile();
    return;
  }
  const nk = nextAlbumKey(1);
  if (nk && nk !== desired.key) selectAlbum(nk, { play: true });
  else { desired.playing = false; reconcile(); }
}
function next() {
  const al = findAlbum(desired.key);
  if (!al) { play(); return; }
  const n = nextPos(al, desired.side, desired.track);
  if (n) selectTrack(n.s, n.t, 0);
  else { const nk = nextAlbumKey(1); if (nk) selectAlbum(nk === desired.key ? nk : nk, { play: true }); }
}
function prev() {
  const al = findAlbum(desired.key);
  if (!al) return;
  if (currentTime() > 3 && cur.track === desired.track) { selectTrack(desired.side, desired.track, 0); return; }
  const p = prevPos(al, desired.side, desired.track);
  if (p) selectTrack(p.s, p.t, 0);
  else selectTrack(desired.side, desired.track, 0);
}

// ───────────────────────── 검색 · LP 정보 (MusicBrainz) ─────────────────────────
// MusicBrainz 는 초당 1회 제한 → 요청을 줄 세워 보내고 503 이면 잠시 뒤 재시도
let mbChain = Promise.resolve();
let mbLast = 0;
function mb(path, params) {
  const run = async () => {
    for (let attempt = 0; attempt < 9; attempt++) {
      const wait = mbLast + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      mbLast = Date.now();
      const res = await fetch(`https://musicbrainz.org/ws/2/${path}?${new URLSearchParams({ ...params, fmt: 'json' })}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 503 || res.status === 429) {
        // 공개 DB 라 사람이 몰리면 잠깐씩 거절함 → 알려주고 천천히 다시
        if (!resultsEl.hidden && attempt >= 1) $('#resultsLabel').textContent = t('mbRetry', { n: attempt });
        await sleep(Math.min(1200 + attempt * 1000, 5000));
        continue;
      }
      if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
      return res.json();
    }
    throw new Error(t('mbBusy'));
  };
  const p = mbChain.then(run, run);
  mbChain = p.catch(() => {});
  return p;
}
const luceneEscape = (s) => s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');
const creditName = (ac) => (ac || []).map((c) => (c.name || c.artist?.name || '') + (c.joinphrase || '')).join('').trim();

// ───────── 인기도: ListenBrainz(MusicBrainz 자매 서비스)의 누적 재생 수 ─────────
// 키 없이 쓸 수 있고, 실패하면 인기도 없이(-1) 원래 순서대로
const popCache = new Map();
async function popularity(kind, ids) {
  const need = [...new Set(ids)].filter((id) => id && !popCache.has(kind + id));
  for (let i = 0; i < need.length; i += 100) {
    const chunk = need.slice(i, i + 100);
    try {
      const r = await fetch(`https://api.listenbrainz.org/1/popularity/${kind}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [kind === 'recording' ? 'recording_mbids' : 'release_group_mbids']: chunk }),
      });
      if (!r.ok) break;
      for (const x of await r.json()) popCache.set(kind + (x.release_group_mbid || x.recording_mbid), x.total_listen_count || 0);
      for (const id of chunk) if (!popCache.has(kind + id)) popCache.set(kind + id, 0);
    } catch { break; }
  }
  return (id) => popCache.get(kind + id) ?? -1;
}
const NOT_ALBUM = /compilation|live|remix|dj-mix|mixtape|karaoke|demo/i;

async function searchAlbums(q) {
  const esc = luceneEscape(q);
  const [rg, ar] = await Promise.all([
    mb('release-group', { query: `(${esc}) AND (primarytype:album OR primarytype:ep)`, limit: '25' }),
    mb('artist', { query: esc, limit: '3' }),
  ]);
  const toItem = (r, artistName) => ({
    rg: r.id,
    title: r.title,
    artist: artistName || creditName(r['artist-credit']),
    arid: (r['artist-credit'] && r['artist-credit'][0] && r['artist-credit'][0].artist && r['artist-credit'][0].artist.id) || '',
    year: (r['first-release-date'] || '').slice(0, 4),
    type: r['primary-type'] || 'Album',
    secondary: r['secondary-types'] || [],
    releases: (r.releases || []).length,
    score: r.score || 0,
  });
  let artistItems = [];
  let artistName = '';
  const top = ar.artists && ar.artists[0];
  if (top && top.score >= 95) {
    const br = await mb('release-group', {
      query: `arid:${top.id} AND (primarytype:album OR primarytype:ep) AND status:official`, limit: '100',
    });
    artistName = top.name;
    artistItems = (br['release-groups'] || []).map((r) => toItem(r, top.name));
  }
  const seen = new Set(artistItems.map((i) => i.rg));
  // 제목 검색은 이름이 실제로 맞거나 MusicBrainz 점수가 높은 것만(인기순으로 정렬하면 엉뚱한 유명 앨범이 끼어들 수 있어서)
  const titleItems = (rg['release-groups'] || [])
    .map((r) => toItem(r))
    .filter((i) => !seen.has(i.rg) && (titleMatch(q, i.title) || i.score >= 90));
  // 가장 유명한 LP 먼저: 재생 수 → (없으면) 발매반 수. 아티스트 목록은 정규작을 먼저
  const pop = await popularity('release-group', [...artistItems, ...titleItems].map((i) => i.rg));
  for (const i of [...artistItems, ...titleItems]) i.pop = pop(i.rg);
  const extra = (i) => i.secondary.some((t) => !/soundtrack/i.test(t));
  artistItems.sort((a, b) => extra(a) - extra(b) || b.pop - a.pop || b.releases - a.releases);
  titleItems.sort((a, b) => b.pop - a.pop || b.score - a.score || b.releases - a.releases);
  return { artistName, artistItems, titleItems, songItems: [] };
}

// iTunes 검색(키 없음): 노래를 인기순으로 돌려줘서 '그 제목의 원곡 아티스트'를 알아내는 데 씀
async function itunesSongs(q) {
  try {
    const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ term: q, entity: 'song', limit: '10', country: 'US' }));
    return r.ok ? (await r.json()).results || [] : [];
  } catch { return []; }
}
const cleanSong = (s) => String(s || '').replace(/\s*[([][^)\]]*(feat|with|remaster|version|edit|mix)[^)\]]*[)\]]/gi, '').trim();

// 노래 제목으로 검색: 그 곡이 실린 앨범·EP·싱글
//   1) 원곡 아티스트 찾기: iTunes 인기순 1위 곡(제목이 맞을 때) → 아니면 MusicBrainz 같은 제목 녹음 중 가장 많이 들은 것
//   2) 그 아티스트의 그 곡이 실린 앨범을 인기순으로 (다른 아티스트의 같은 제목 곡은 뒤로)
async function searchSongs(q) {
  const filter = ' AND status:official AND (primarytype:album OR primarytype:ep OR primarytype:single)'
    + ' AND NOT secondarytype:compilation AND NOT secondarytype:live';
  let titles = [q];
  let arid = '';
  let recs = [];
  let own = [];
  // "아티스트 곡명" 처럼 쳐도 되게: iTunes 결과의 곡명이 검색어 안에 있으면 그 곡
  const songs = await itunesSongs(q);
  const qn = normFull(q);
  const hit = songs.find((x) => { const n = normTitle(cleanSong(x.trackName)); return titleMatch(q, x.trackName) || (n.length >= 3 && qn.includes(n)); });
  if (hit) {
    const name = String(hit.artistName).split(/\s*(?:,|&|\bfeat\.?|\bx\b)\s*/i)[0];
    const ar = await mb('artist', { query: luceneEscape(name), limit: '3' }).catch(() => ({}));
    const top = ar.artists && ar.artists[0];
    if (top && top.score >= 90) {
      arid = top.id;
      titles = [...new Set([cleanSong(hit.trackName), titleMatch(q, hit.trackName) ? q : null].filter(Boolean))];
    }
  }
  const tq = titles.map((x) => `recording:"${luceneEscape(x)}"`).join(' OR ');
  const okTitle = (r) => titles.some((x) => titleMatch(x, r.title));
  if (arid) {
    const r2 = await mb('recording', { query: `(${tq}) AND arid:${arid}${filter}`, limit: '100' });
    own = (r2.recordings || []).filter(okTitle);
  }
  if (!own.length) {
    // iTunes 로 못 찾았으면: 같은 제목의 공식 녹음 중 가장 많이 들은 녹음의 아티스트
    arid = '';
    titles = [q];
    const r1 = await mb('recording', { query: `recording:"${luceneEscape(q)}"${filter}`, limit: '100' });
    recs = (r1.recordings || []).filter((r) => titleMatch(q, r.title));
    if (!recs.length) return [];
    const rp = await popularity('recording', recs.map((r) => r.id));
    const best = recs.slice().sort((a, b) => rp(b.id) - rp(a.id))[0];
    arid = (best['artist-credit'] && best['artist-credit'][0] && best['artist-credit'][0].artist && best['artist-credit'][0].artist.id) || '';
    own = recs.filter((r) => (r['artist-credit'] || []).some((c) => c.artist && c.artist.id === arid));
  }
  const map = new Map();
  for (const r of [...own, ...recs]) {
    for (const x of r.releases || []) {
      // 앨범 자체의 아티스트(커버 앨범·OST 모음에 원곡 녹음이 섞여 있는 경우 걸러냄)
      const ac = x['artist-credit'] || r['artist-credit'] || [];
      if (own.includes(r) && !ac.some((c) => c.artist && c.artist.id === arid)) continue;
      const g = x['release-group'];
      if (!g || !/^(Album|EP|Single)$/.test(g['primary-type'] || '')) continue;
      if ((g['secondary-types'] || []).some((t) => NOT_ALBUM.test(t))) continue;
      const year = (x.date || '').slice(0, 4);
      const had = map.get(g.id);
      if (had) { if (year && (!had.year || year < had.year)) had.year = year; had.releases++; continue; }
      map.set(g.id, {
        rg: g.id, title: g.title, artist: creditName(ac), arid: (ac[0] && ac[0].artist && ac[0].artist.id) || '',
        year, type: g['primary-type'], secondary: g['secondary-types'] || [], releases: 1, score: 100,
        original: !!arid && ac.some((c) => c.artist && c.artist.id === arid),
      });
    }
  }
  const items = [...map.values()];
  const pop = await popularity('release-group', items.map((i) => i.rg));
  for (const i of items) i.pop = pop(i.rg);
  // 원곡 아티스트 먼저, 그 안에서 앨범 > EP > 싱글은 인기 순
  return items.sort((a, b) => b.original - a.original || b.pop - a.pop || b.releases - a.releases).slice(0, 24);
}

const VINYL_COLORS = [
  [/picture\s*disc|픽처/i, { picture: true, color: '#111' }],
  [/clear|transparent|crystal|투명/i, { clear: true }],
  [/red|crimson|빨강|레드/i, { color: '#a8172a' }],
  [/blue|navy|파랑|블루/i, { color: '#1d4aa8' }],
  [/green|초록|그린/i, { color: '#1c6e3a' }],
  [/yellow|노랑|옐로/i, { color: '#d6aa1c' }],
  [/orange|주황|오렌지/i, { color: '#d6611c' }],
  [/pink|분홍|핑크/i, { color: '#d97aa4' }],
  [/purple|violet|lilac|lavender|보라|퍼플/i, { color: '#6a3aa0' }],
  [/white|흰|화이트/i, { color: '#e8e5df' }],
  [/gr[ae]y|silver|그레이|실버/i, { color: '#8b8e92' }],
  [/gold|골드/i, { color: '#c39b3a' }],
];
function vinylFrom(text) {
  if (/vinyl|lp|disc|바이닐|컬러/i.test(text)) for (const [re, v] of VINYL_COLORS) if (re.test(text)) return { color: '#0e0e0e', ...v };
  return { color: '#0e0e0e' };
}

// 트랙을 LP 면으로 나누기: 바이닐 발매반은 A1·B2 같은 실제 표기 사용, 아니면 길이로 균형 있게 분할
function buildSides(media, real) {
  const sides = [];
  const pool = [];
  for (const [mi, m] of media.entries()) {
    const tracks = (m.tracks || []).map((t) => ({
      n: String(t.number || '').trim(),
      title: t.title || t.recording?.title || '',
      len: t.length || t.recording?.length || 0,
    }));
    if (!tracks.length) continue;
    const lettered = real && tracks.every((t) => /^[A-Z]{1,2}\d{0,2}$/i.test(t.n));
    if (lettered) {
      for (const tr of tracks) {
        const letter = tr.n.match(/^[A-Z]+/i)[0].toUpperCase();
        let sd = sides.find((s) => s.name === letter);
        if (!sd) { sd = { name: letter, disc: mi + 1, tracks: [] }; sides.push(sd); }
        sd.tracks.push({ ...tr, n: tr.n.toUpperCase().replace(/^([A-Z]+)$/, '$11') });
      }
    } else if (real) {
      splitInto(tracks, 2).forEach((ts) => sides.push({ name: '', disc: mi + 1, tracks: ts }));
    } else {
      pool.push(...tracks);
    }
  }
  if (!real) {
    const total = pool.reduce((s, t) => s + trackLen(t), 0);
    let n = Math.max(2, 2 * Math.ceil(total / (44 * 60000)));
    n = Math.min(n, 26, Math.max(1, pool.length)); // 면 이름은 A~Z 까지
    splitInto(pool, n).forEach((ts, i) => sides.push({ name: '', disc: Math.floor(i / 2) + 1, tracks: ts }));
  }
  // 이름 없는 면에 A, B, C… 붙이고 트랙 번호 다시 매기기
  sides.forEach((sd, i) => {
    if (!sd.name) {
      sd.name = String.fromCharCode(65 + i);
      sd.tracks.forEach((t, j) => { t.n = sd.name + (j + 1); });
    }
  });
  return sides.filter((s) => s.tracks.length);
}
function splitInto(tracks, n) {
  const total = tracks.reduce((s, t) => s + trackLen(t), 0);
  const target = total / n;
  const out = Array.from({ length: n }, () => []);
  let acc = 0;
  for (const t of tracks) {
    const L = trackLen(t);
    out[Math.min(n - 1, Math.floor((acc + L / 2) / target))].push(t);
    acc += L;
  }
  return out.filter((x) => x.length);
}

// 라벨 사진을 면에 배정: 설명에 "Side B" 같은 표기가 있으면 그걸 따르고, 없으면 순서대로
function assignLabels(mediums, sides) {
  const labels = sides.map(() => null);
  const left = [];
  for (const m of mediums) {
    const hit = (m.comment || '').match(/side\s*([a-h])\b|\b([a-h])\s*side\b|^\s*([a-h])\s*$/i);
    const name = hit && (hit[1] || hit[2] || hit[3]).toUpperCase();
    const i = name ? sides.findIndex((s) => s.name === name) : -1;
    if (i >= 0 && !labels[i]) labels[i] = { src: m.src, zoom: 1.15 };
    else left.push(m);
  }
  for (let i = 0; i < labels.length && left.length; i++) if (!labels[i]) labels[i] = { src: left.shift().src, zoom: 1.15 };
  return labels;
}

// ───────────────────────── Discogs (선택: MusicBrainz 에 LP 가 없을 때) ─────────────────────────
// 개인 토큰이 필요(무료). 분당 60회 제한 → 1초에 한 번씩
let dcChain = Promise.resolve();
let dcLast = 0;
function dc(path, params = {}, token = '') {
  const run = async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const wait = dcLast + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      dcLast = Date.now();
      let res;
      try {
        res = await fetch(`https://api.discogs.com/${path}?${new URLSearchParams(params)}`, {
          headers: { Authorization: `Discogs token=${token || settings.discogsToken}` }, // 토큰은 주소가 아니라 헤더로
        });
      } catch {
        // Discogs 는 토큰을 거부할 때 브라우저용 헤더를 빼고 답해서 'Failed to fetch' 로만 보여요.
        // 토큰 없이 한 번 물어봐서 닿으면 → 토큰 문제, 안 닿으면 → 연결 문제(차단 확장 프로그램 등)
        const reachable = await fetch('https://api.discogs.com/').then(() => true, () => false);
        throw new ApiError(t(reachable ? 'discogsInvalid' : 'discogsBlocked'));
      }
      if (res.status === 401 || res.status === 403) throw new ApiError(t('discogsInvalid'));
      if (res.status === 429) { await sleep(3000 + attempt * 2000); continue; }
      if (!res.ok) throw new Error(`Discogs ${res.status}`);
      return res.json();
    }
    throw new Error(t('discogsBusy'));
  };
  const p = dcChain.then(run, run);
  dcChain = p.catch(() => {});
  return p;
}

const msFromDur = (d) => {
  const m = String(d || '').match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  return m ? ((+m[1] || 0) * 3600 + +m[2] * 60 + +m[3]) * 1000 : 0;
};

// Discogs 에서 이 앨범의 바이닐 발매반 찾기 → { sides, cover, labels, vinyl, discs, discogs }
// 앨범 제목의 여러 표기: 원래 제목, 한국어·영어 제목, 유튜브 뮤직 제목('LEGEND(전설)' → LEGEND, 전설)
function albumTitles(al) {
  const xs = [al.title, al.loc && al.loc.ko, al.loc && al.loc.en, ...(al.altTitles || [])];
  return [...new Set(xs.filter(Boolean).flatMap((x) => titleVariants(x)))];
}
// Discogs 제목 'Jannabi (2) - 전설 = Legend' → ['전설 = Legend', '전설', 'Legend']
function discogsTitleParts(raw) {
  const parts = String(raw || '').split(' - ');
  const t = (parts.slice(1).join(' - ') || parts[0]).trim();
  return [...new Set([t, ...t.split(/\s+[=\/]\s+/), ...titleVariants(t)].map((x) => x.trim()).filter(Boolean))];
}
// 제목이 같은지: 짧은 제목(전설)도 표기 하나가 정확히 같으면 같다고 봐요
const sameAlbumTitle = (mine, theirs) => mine.some((a) => theirs.some((b) =>
  titleMatch(a, b) || (normFull(a) && normFull(a) === normFull(b))));

// 마지막 Discogs 검색 기록(실제 LP 를 못 찾았을 때 무엇을 찾아봤는지 보여 주려고)
let dcTrace = [];
const dcTraceText = () => (dcTrace.length > 3 ? [dcTrace[0], `…${dcTrace.length - 2}…`, dcTrace[dcTrace.length - 1]] : dcTrace).join(' · ');
async function discogsLp(al, mbTracks) {
  if (!settings.discogsToken) return null;
  const names = await artistNames(al);
  const titles = albumTitles(al);
  dcTrace = [];
  const dcSearch = async (params, label) => {
    const j = await dc('database/search', params);
    const rs = j.results || [];
    dcTrace.push(`${label} → ${rs.length}${rs[0] ? ` (${rs[0].title})` : ''}`);
    return rs;
  };
  let hits = [];
  const ok = (r) => sameAlbumTitle(titles, discogsTitleParts(r.title));
  // 아티스트 없이 검색한 결과는 'Artist - Title' 의 아티스트도 맞아야 함
  const okArtist = (r) => {
    const who = String(r.title || '').split(' - ')[0].replace(/\s*\(\d+\)$/, '').replace(/\*$/, '');
    return names.some((n) => isArtist(who, [n]) || isArtist(n, [who]));
  };
  // 아티스트 이름 × 제목 표기로 차례로 검색(찾으면 멈춤)
  search: for (const name of names.slice(0, 3)) {
    for (const title of titles.slice(0, 3)) {
      const rs = await dcSearch({ type: 'release', format: 'Vinyl', artist: name, release_title: title, per_page: '25' }, `${name} / ${title}`);
      hits = rs.filter(ok);
      if (hits.length) break search;
    }
  }
  if (!hits.length) {
    search2: for (const name of names.slice(0, 2)) {
      for (const title of titles.slice(0, 3)) {
        const rs = await dcSearch({ type: 'release', format: 'Vinyl', q: `${name} ${title}`, per_page: '25' }, `"${name} ${title}"`);
        hits = rs.filter((r) => ok(r) && okArtist(r));
        if (hits.length) break search2;
      }
    }
  }
  if (!hits.length) return null;
  // 가장 많이 소장된(=대표) 발매반, 같으면 커버 이미지 있는 것
  hits.sort((a, b) => ((b.community && b.community.have) || 0) - ((a.community && a.community.have) || 0)
    || (b.cover_image ? 1 : 0) - (a.cover_image ? 1 : 0));
  // 맞는 발매본 몇 개를 차례로 열어 바이닐 + 트랙 목록이 있는 첫 번째를 씀
  let rel = null, fmtV = null, raw = [];
  for (const h of hits.slice(0, 3)) {
    const r = await dc(`releases/${h.id}`);
    const f = (r.formats || []).find((x) => /vinyl/i.test(x.name || ''));
    const tl = (r.tracklist || []).filter((x) => (x.type_ || 'track') === 'track' && String(x.position || '').trim());
    dcTrace.push(`release ${h.id}: ${r.title || ''}${f ? '' : ' (not vinyl)'} · ${tl.length} tracks`);
    if (f && tl.length) { rel = r; fmtV = f; raw = tl; break; }
  }
  if (!rel) return null;
  hits = [hits.find((h) => h.id === rel.id) || hits[0]];

  // 트랙: A1·B2 같은 실제 면 표기
  const tracks = raw.map((x) => ({ pos: String(x.position).trim().toUpperCase(), title: x.title, len: msFromDur(x.duration) }));
  // 길이·제목은 MusicBrainz 쪽(원래 언어 표기)을 우선, Discogs 제목은 다른 표기로 같이 저장
  const sameCount = mbTracks.length === tracks.length;
  for (const [i, tr] of tracks.entries()) {
    const m = sameCount ? mbTracks[i] : mbTracks.find((x) => titleMatch(x.title, tr.title));
    if (m) {
      if (!tr.len) tr.len = m.len;
      if (sameCount && normFull(m.title) !== normFull(tr.title)) { tr.alt = tr.title; tr.title = m.title; }
    }
  }
  const discs = clamp(parseInt(fmtV.qty, 10) || 1, 1, 4);
  let sides = [];
  if (tracks.every((x) => /^[A-H]{1,2}\s*-?\s*\d*$/.test(x.pos))) {
    for (const x of tracks) {
      const letter = x.pos.match(/^[A-H]+/)[0];
      let sd = sides.find((q) => q.name === letter);
      if (!sd) { sd = { name: letter, disc: 0, tracks: [] }; sides.push(sd); }
      const num = (x.pos.match(/\d+/) || [String(sd.tracks.length + 1)])[0];
      sd.tracks.push({ n: letter + num, title: x.title, alt: x.alt, len: x.len });
    }
    sides.forEach((sd, i) => { sd.disc = Math.floor(i / 2) + 1; });
  } else {
    sides = splitInto(tracks, discs * 2).map((ts, i) => {
      const name = String.fromCharCode(65 + i);
      return { name, disc: Math.floor(i / 2) + 1, tracks: ts.map((x, j) => ({ n: name + (j + 1), title: x.title, alt: x.alt, len: x.len })) };
    });
  }
  if (!sides.length) return null;

  // 사진: 대표 사진 = 재킷, 나머지 중 둥근 라벨이 가운데 있는 사진 = 라벨
  const imgs = rel.images || [];
  const primary = imgs.find((x) => x.type === 'primary') || imgs[0];
  const cover = primary ? primary.uri : hits[0].cover_image;
  const mediums = [];
  for (const im of imgs.filter((x) => x !== primary).slice(0, 8)) {
    const L = await detectLabel(im.uri);
    if (L) mediums.push({ src: im.uri, comment: '', zoom: L.zoom });
    if (mediums.length >= sides.length) break;
  }
  const labels = assignLabels(mediums, sides);
  labels.forEach((L, i) => { if (L) { const m = mediums.find((x) => x.src === L.src); L.zoom = m ? m.zoom : 1.15; } });
  const colorText = ['vinyl', fmtV.text || '', ...(fmtV.descriptions || [])].join(' ');
  const artist = (rel.artists || []).map((a) => (a.anv || a.name || '').replace(/\s*\(\d+\)$/, '') + (a.join ? ` ${a.join} ` : '')).join('').replace(/\s+,/g, ',').trim();
  return {
    sides, cover, labels, vinyl: vinylFrom(colorText), discs: Math.max(discs, ...sides.map((x) => x.disc)), discogs: rel.id,
    title: rel.title || '', artist, year: rel.year ? String(rel.year) : '',
  };
}

async function resolveAlbum(item) {
  const rel = await mb('release', { 'release-group': item.rg, inc: 'media+url-rels', limit: '100' });
  const releases = (rel.releases || []).filter((r) => (r.media || []).length);
  if (!releases.length) throw new Error(t('noRelease'));

  // YouTube Music 앨범 재생목록 링크(있으면 API 키 없이 음원 매칭)
  let playlist = null;
  for (const r of releases) {
    for (const x of r.relations || []) {
      const m = String((x.url && x.url.resource) || '').match(/[?&]list=(OLAK5uy_[\w-]+)/);
      if (m) { playlist = m[1]; break; }
    }
    if (playlist) break;
  }

  // 바이닐 발매반 고르기: 커버 이미지가 많고(라벨 사진 가능성↑) 공식 발매인 것 우선
  const isVinyl = (r) => r.media.every((m) => /vinyl/i.test(m.format || ''));
  const caa = (r) => r['cover-art-archive'] || {};
  const score = (r) => (caa(r).front ? 5 : 0) + Math.min(caa(r).count || 0, 12) * 0.25 + (r.status === 'Official' ? 1 : 0);
  const vinyls = releases.filter((r) => isVinyl(r) && r.media.length <= 4);
  const real = vinyls.length > 0;
  const pool = (real ? vinyls : releases).slice();
  pool.sort((a, b) => score(b) - score(a) || String(a.date || '9').localeCompare(String(b.date || '9')));
  const chosen = pool[0];

  const full = await mb(`release/${chosen.id}`, { inc: 'recordings' });
  const sides = buildSides(full.media || [], real);
  if (!sides.length) throw new Error(t('noTracks'));

  // 커버 · 라벨 사진
  let cover = `https://coverartarchive.org/release-group/${item.rg}/front-500`;
  const mediums = [];
  if (caa(chosen).count) {
    try {
      const res = await fetch(`https://coverartarchive.org/release/${chosen.id}`);
      if (res.ok) {
        const j = await res.json();
        let gotFront = false;
        for (const im of j.images || []) {
          const u = https((im.thumbnails && (im.thumbnails['500'] || im.thumbnails.large)) || im.image);
          if (!gotFront && (im.front || (im.types || []).includes('Front'))) { cover = u; gotFront = true; }
          if ((im.types || []).includes('Medium')) mediums.push({ src: u, comment: im.comment || '' });
        }
      }
    } catch { /* 커버아트 없음 */ }
  }
  const labels = real ? assignLabels(mediums, sides) : sides.map(() => null);
  for (const L of labels) if (L) L.zoom = await analyzeLabel(L.src);

  const discs = Math.max(...sides.map((s) => s.disc));
  const al = {
    key: 'mb:' + item.rg, kind: 'album', rg: item.rg, release: chosen.id, matchVer: 4,
    title: item.title, artist: item.artist, arid: item.arid, year: item.year, type: item.type, altTitles: item.altTitles || [],
    cover, vinyl: real ? vinylFrom(chosen.disambiguation || '') : { color: '#0e0e0e' },
    real, src: real ? 'musicbrainz' : 'virtual', discs, labels, sides, playlist, plMb: !!playlist, mapped: false,
  };
  // MusicBrainz 에 LP 가 없으면 Discogs 에서 한 번 더
  if (!real && settings.discogsToken) {
    const mbTracks = (full.media || []).flatMap((m) => (m.tracks || []).map((x) => ({ title: x.title || (x.recording && x.recording.title) || '', len: x.length || (x.recording && x.recording.length) || 0 })));
    try {
      const d = await discogsLp(al, mbTracks);
      if (d) Object.assign(al, d, { real: true, src: 'discogs', cover: d.cover || al.cover });
    } catch (e) {
      dcTrace.push(`error: ${e.message || e}`);
      if (e instanceof ApiError) toast(e.message);
    }
  }
  return al;
}

// 이미 담아 둔 가상 LP 를 Discogs 정보로 다시 만들기(토큰을 새로 넣었을 때)
async function upgradeVirtualLps() {
  const targets = crate.filter((a) => a.kind === 'album' && !a.real && a.rg);
  if (!targets.length) return;
  toast(t('discogsChecking', { n: targets.length }));
  let up = 0;
  for (const al of targets) {
    try {
      if (await upgradeToDiscogs(al)) up++;
    } catch (e) {
      if (e instanceof ApiError) { toast(e.message); return; }
    }
  }
  toast(up ? t('discogsUpgraded', { n: up }) : t('discogsNone'));
}

// 가상 LP 한 장을 Discogs 의 실제 LP 정보로 바꾸기 → 바꿨으면 true
async function upgradeToDiscogs(al) {
  const full = await mb(`release/${al.release}`, { inc: 'recordings' });
  const mbTracks = (full.media || []).flatMap((m) => (m.tracks || []).map((x) => ({ title: x.title || '', len: x.length || 0 })));
  const d = await discogsLp(al, mbTracks);
  if (!d) return false;
  const onDeck = al.key === cur.key;
  const wasPlaying = onDeck && desired.playing;
  if (onDeck) { desired.key = null; desired.playing = false; await reconcile(); while (busy) await sleep(100); }
  Object.assign(al, d, { real: true, src: 'discogs', cover: d.cover || al.cover, mapped: false, labelColor: null });
  // 면이 바뀌었으니 곡 연결은 다시
  for (const sd of al.sides) for (const tr of sd.tracks) { delete tr.vid; delete tr.via; delete tr.ch; delete tr.bad; delete tr.nf; }
  saveCrate();
  renderCrate();
  if (onDeck) selectAlbum(al.key, { play: wasPlaying });
  return true;
}

// ───────────────────────── 음원 매칭 (YouTube) ─────────────────────────
class ApiError extends Error {}
// 오늘(미국 태평양 시간 기준, 구글 할당량이 그때 초기화) 이 브라우저에서 쓴 양 — 검색 100, 나머지 1
const ptDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
function quotaState() {
  const q = LS.get('quota', null);
  return q && q.day === ptDay() ? q : { day: ptDay(), used: 0, out: false };
}
async function api(path, params) {
  const q = quotaState();
  if (q.out) throw new ApiError(t('quota')); // 오늘 한도를 다 썼으면 더 요청하지 않음
  q.used += path === 'search' ? 100 : 1;
  LS.set('quota', q);
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(params)}`, {
    headers: { 'X-Goog-Api-Key': settings.apiKey }, // 키는 주소가 아니라 헤더로
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = j.error || {};
    const reasons = [...(e.errors || []).map((x) => x.reason), ...(e.details || []).map((x) => x.reason)].join(' ');
    const msg = `${reasons} ${e.message || ''}`;
    if (/API_KEY_INVALID|keyInvalid|API key not valid/i.test(msg)) throw new ApiError(t('keyInvalid'));
    if (/quota/i.test(msg)) { q.out = true; LS.set('quota', q); throw new ApiError(t('quota')); }
    if (/SERVICE_DISABLED|accessNotConfigured|has not been used|disabled/i.test(msg)) throw new ApiError(t('serviceDisabled'));
    if (/REFERRER|referer|blocked/i.test(msg)) throw new ApiError(t('referrer'));
    throw new ApiError(t('ytFailed', { status: res.status }));
  }
  return j;
}
const decodeHtml = (s) => new DOMParser().parseFromString(String(s || ''), 'text/html').documentElement.textContent;
const normTitle = (s) => String(s || '').normalize('NFKC').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\b(feat|ft)\b\.?.*$/, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
const normFull = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const trackMatch = (tr, s) => titleMatch(tr.title, s) || (!!tr.alt && titleMatch(tr.alt, s))
  || (!!(tr.loc && tr.loc.en) && titleMatch(tr.loc.en, s)) || (!!(tr.loc && tr.loc.ko) && titleMatch(tr.loc.ko, s));
const titleMatch = (a, b) => {
  const x = normTitle(a), y = normTitle(b), xf = normFull(a), yf = normFull(b);
  if (!x || !y) return false;
  return x === y || xf === yf || (x.length >= 3 && y.includes(x)) || (y.length >= 3 && x.includes(y));
};

const NOT_FOUND_TTL = 3 * 24 * 3600 * 1000;
// 반환: true(찾음) / false(이 트랙만 못 찾음) / 'nokey'(키가 있어야 찾을 수 있음)
async function ensureVid(al, s, ti) {
  const tr = al.sides[s].tracks[ti];
  if (tr.vid) return true;
  if (!al.mapped) {
    toast(t('findingAudio'));
    try { await mapAlbum(al); } catch (e) { if (e instanceof ApiError) toast(e.message); }
    al.mapped = true;
    saveCrate();
    if (tr.vid) return true;
  }
  if (!settings.apiKey) {
    if (!al.sides.some((sd) => sd.tracks.some((x) => x.vid))) {
      openKeyBox(t('needKeyBox'));
      toast(t('needKeyToast'));
      return 'nokey';
    }
    toast(t('trackNotFound', { t: dTitle(tr) }));
    return false;
  }
  // 며칠 안에 이미 찾아봤는데 없던 곡은 다시 검색하지 않음(검색 한도 아끼기)
  if (tr.nf && Date.now() - tr.nf < NOT_FOUND_TTL) { toast(t('trackNotFound', { t: dTitle(tr) })); return false; }
  try {
    const hit = await searchTrackApi(al, tr);
    if (hit) { Object.assign(tr, hit); delete tr.nf; saveCrate(); return true; }
  } catch (e) {
    if (e instanceof ApiError) toast(e.message);
    return 'nokey';
  }
  tr.nf = Date.now();
  saveCrate();
  toast(t('trackNotFound', { t: dTitle(tr) }));
  return false;
}

// 아티스트의 다른 표기(예: 검정치마 ↔ The Black Skirts). YouTube Music 채널명·곡명이 영어일 때가 많아서
// ───────────────────────── 제목 언어: 한국어 → 영어 → 원래 언어 ─────────────────────────
// MusicBrainz 의 같은 앨범 다른 발매반(한국반·영어반)과 별칭에서 한국어·영어 제목을 가져와요. 키 없음
//   al.loc / al.aloc / tr.loc = { ko, en }  (원래 제목 al.title · tr.title 은 그대로 두고 매칭에도 써요)
const latin = (x) => /[a-z]/i.test(x || '') && !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(x || '');
const hangul = (x) => /[\uac00-\ud7af]/.test(x || '');
function pickLang(loc, orig, extraEn) {
  if (LANG === 'ko' && hangul(orig)) return orig;
  for (const k of LANG === 'ko' ? ['ko', 'en'] : ['en']) {
    if (k === 'en' && latin(orig)) return orig; // 원래 영어면 그대로
    if (loc && loc[k]) return loc[k];
    if (k === 'en' && latin(extraEn)) return extraEn;
  }
  return orig;
}
const dTitle = (tr) => (tr ? pickLang(tr.loc, tr.title, tr.alt) : '');
const dAlbum = (al) => (al ? pickLang(al.loc, al.title) : '');
const dArtist = (al) => (al ? pickLang(al.aloc, al.artist) : '');
// 원래 제목이 다를 때 마우스를 올리면 보이도록
const origTip = (shown, orig) => (shown && orig && shown !== orig ? orig : '');

const LOC_VER = 1;
const localizing = new Map();
function localize(al) {
  if (!al || al.kind !== 'album' || !al.rg || al.locVer === LOC_VER) return Promise.resolve();
  if (!localizing.has(al.key)) localizing.set(al.key, doLocalize(al).finally(() => localizing.delete(al.key)));
  return localizing.get(al.key);
}
async function doLocalize(al) {
  const all = al.sides.flatMap((sd) => sd.tracks);
  const aliasOf = (list, loc) => {
    const xs = (list || []).filter((x) => (x.locale || '').startsWith(loc));
    return (xs.find((x) => x.primary) || xs[0] || {}).name || '';
  };
  try {
    // 앨범 제목: 릴리스 그룹 별칭(ko·en)
    const rg = await mb(`release-group/${al.rg}`, { inc: 'aliases+artist-credits' });
    al.loc = { ko: aliasOf(rg.aliases, 'ko'), en: aliasOf(rg.aliases, 'en') };
    // 아티스트: 별칭(ko·en)
    const arid = al.arid || (rg['artist-credit'] && rg['artist-credit'][0] && rg['artist-credit'][0].artist.id);
    if (arid) {
      al.arid = arid;
      const a = await mb(`artist/${arid}`, { inc: 'aliases' });
      al.aloc = { ko: aliasOf(a.aliases, 'ko'), en: aliasOf(a.aliases, 'en') };
    }
    // 곡 제목: 같은 앨범의 한국어반·영어반(곡 수가 같고 길이가 맞는 것)
    const rel = await mb('release', { 'release-group': al.rg, limit: '100' });
    const rels = (rel.releases || []).filter((r) => r.id !== al.release);
    const lang = (r) => (r['text-representation'] || {}).language || '';
    const script = (r) => (r['text-representation'] || {}).script || '';
    const cands = {
      ko: rels.filter((r) => lang(r) === 'kor' || (r.country === 'KR' && /Kore|Hang/.test(script(r)))),
      en: rels.filter((r) => lang(r) === 'eng' && (!script(r) || script(r) === 'Latn'))
        .sort((x, y) => (y.country === 'XW') - (x.country === 'XW')), // 디지털 발매(XW) = 스트리밍 제목과 같음
    };
    for (const k of ['ko', 'en']) {
      const c0 = cands[k][0];
      if (!al.loc[k] && c0 && (k === 'ko' ? hangul(c0.title) : latin(c0.title))) al.loc[k] = c0.title;
      for (const r of cands[k].slice(0, 2)) {
        const full = await mb(`release/${r.id}`, { inc: 'recordings' });
        const ts = (full.media || []).flatMap((m) => m.tracks || []);
        if (ts.length !== all.length) continue;
        const lens = all.map((tr, i) => [tr.len, ts[i].length || (ts[i].recording && ts[i].recording.length) || 0]).filter(([a, b]) => a && b);
        if (lens.length && lens.filter(([a, b]) => Math.abs(a - b) <= 5000).length < lens.length * 0.7) continue;
        all.forEach((tr, i) => {
          const v = ts[i].title || (ts[i].recording && ts[i].recording.title) || '';
          if (!v || normFull(v) === normFull(tr.title) || (k === 'ko' ? !hangul(v) : !latin(v))) return;
          tr.loc = Object.assign(tr.loc || {}, { [k]: v });
        });
        break;
      }
    }
    al.locVer = LOC_VER;
    saveCrate();
  } catch { /* 다음에 다시 시도 */ }
}
// 제목을 받아 오면 화면 다시 그리기
function localizeAndRender(al) {
  if (!al || al.kind !== 'album' || al.locVer === LOC_VER) return;
  localize(al).then(() => {
    if (al.locVer !== LOC_VER) return;
    designCache.clear();
    renderCrate(); renderNow(); renderTracks();
    if (curAlbum() === al) setLabel(al, cur.side);
  });
}

async function artistNames(al) {
  if (al.names && al.names.length) return al.names;
  const names = new Set([al.artist]);
  try {
    let arid = al.arid;
    if (!arid && al.rg) {
      const rg = await mb(`release-group/${al.rg}`, { inc: 'artist-credits' });
      arid = rg['artist-credit'] && rg['artist-credit'][0] && rg['artist-credit'][0].artist.id;
    }
    if (arid) {
      al.arid = arid;
      const a = await mb(`artist/${arid}`, { inc: 'aliases' });
      names.add(a.name);
      const al2 = (a.aliases || []).filter((x) => x.primary || /^(en|ko|ja)/.test(x.locale || ''));
      al2.sort((x, y) => (y.primary ? 1 : 0) - (x.primary ? 1 : 0));
      for (const x of al2) names.add(x.name);
    }
  } catch { /* 별칭 없이 진행 */ }
  al.names = [...names].filter(Boolean).slice(0, 8);
  saveCrate();
  return al.names;
}

// Wikidata(위키백과의 공개 데이터)에서 앨범의 YouTube 재생목록 ID(P4300) 찾기 — 키 없음
//   앨범 항목은 MusicBrainz 릴리스 그룹 ID(P436)로 찾아요. 없으면 일주일 뒤에 다시 확인
const WD_RETRY = 7 * 24 * 3600 * 1000;
async function wikidataPlaylist(al) {
  if (!al.rg || (al.wdAt && Date.now() - al.wdAt < WD_RETRY)) return null;
  al.wdAt = Date.now();
  const w = (p) => fetch('https://www.wikidata.org/w/api.php?' + new URLSearchParams({ ...p, format: 'json', origin: '*' }))
    .then((r) => (r.ok ? r.json() : null));
  try {
    const found = await w({ action: 'query', list: 'search', srsearch: `haswbstatement:P436=${al.rg}`, srlimit: '3' });
    const ids = ((found && found.query && found.query.search) || []).map((x) => x.title).join('|');
    if (!ids) return null;
    const ent = await w({ action: 'wbgetentities', ids, props: 'claims' });
    const pls = Object.values((ent && ent.entities) || {})
      .flatMap((e) => ((e.claims && e.claims.P4300) || []).map((c) => c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value))
      .filter((x) => typeof x === 'string' && /^[\w-]{10,}$/.test(x));
    return pls.find((x) => x.startsWith('OLAK5uy_')) || pls[0] || null;
  } catch { return null; }
}

// 앨범 재생목록 찾는 순서(앞의 셋은 키도 검색 한도도 안 씀)
//   MusicBrainz 에 연결된 링크 → 사용자가 붙여넣은 링크 → Wikidata → (키가 있으면) 유튜브 검색
async function mapAlbum(al, given = null) {
  let pl = al.playlist;
  if (!pl) {
    const wd = await wikidataPlaylist(al);
    if (wd) { pl = wd; al.plWd = true; }
  }
  if (!pl && settings.apiKey) pl = await findPlaylistApi(al);
  if (!pl) return;
  // 공식 앨범 재생목록(OLAK5uy_)이 MusicBrainz·사용자·Wikidata 에서 왔으면 믿을 수 있음
  const trusted = al.plMb || ((al.plUser || al.plWd) && /^OLAK5uy_/.test(pl));
  al.playlist = pl;
  let items = given;
  if (!items && settings.apiKey) items = await playlistItemsApi(pl).catch(() => null);
  if (!items || !items.length) items = await playlistViaPlayer(pl);
  // 비었거나 지워진 재생목록(Wikidata 정보가 낡은 경우 등)은 잊고 다음 방법으로
  if (!items || !items.length) { if (!al.plMb) { al.playlist = null; al.plWd = false; } return; }
  // 재생목록 제목이 다른 언어일 수 있으니(예: 일본어 LP ↔ 영어 재생목록) 한국어·영어 제목을 먼저 받아 둠
  await localize(al);
  // 재생목록 영상들이 정말 이 아티스트 것인지(검색으로 찾은 재생목록만) 한 번 더 확인
  if (!trusted) {
    const names = await artistNames(al);
    const own = items.filter((it) => isArtist(it.ch, names)).length;
    if (own < items.length * 0.6) { al.playlist = null; al.plWd = false; al.plUser = false; return; }
  }
  matchTracks(al, items, trusted);
}

// API 키 없이: 플레이어에 재생목록을 올려 영상 ID 순서를 받고, 제목은 oEmbed 로
//   음악을 틀고 있는 플레이어는 건드리지 않도록, 읽을 때마다 화면 밖에 따로 만든 플레이어를 써요
async function playlistViaPlayer(pl) {
  if (!window.YT || !YT.Player) return null;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:200px;height:200px;pointer-events:none;opacity:0';
  const el = document.createElement('div');
  host.append(el);
  document.body.append(host);
  let p = null;
  try {
    p = await new Promise((res) => {
      const pp = new YT.Player(el, { width: 200, height: 200, playerVars: { origin: location.origin }, events: { onReady: () => res(pp) } });
      setTimeout(() => res(null), 12000);
    });
    if (!p) return null;
    if (p.mute) p.mute();
    p.cuePlaylist({ list: pl, listType: 'playlist' });
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      const ids = p.getPlaylist && p.getPlaylist();
      if (ids && ids.length) {
        const meta = await Promise.all(ids.map((id) => oembedMeta(id)));
        return ids.map((id, k) => ({ vid: id, title: meta[k].title, ch: meta[k].author }))
          .filter((x) => x.title); // 지워졌거나 비공개인 영상은 제목이 없음
      }
    }
    return null;
  } finally {
    try { if (p && p.destroy) p.destroy(); } catch { /* 이미 사라짐 */ }
    host.remove();
  }
}
// 공개 재생목록 피드(최대 15곡) — LP Room 서버(serve.py)가 전달해 줄 때만. 다른 서버면 조용히 건너뜀
async function playlistViaFeed(pl) {
  try {
    const r = await fetch('yt-feed?list=' + encodeURIComponent(pl));
    if (!r.ok) return null;
    const doc = new DOMParser().parseFromString(await r.text(), 'application/xml');
    const items = [...doc.getElementsByTagName('entry')].map((e) => ({
      vid: (e.getElementsByTagName('yt:videoId')[0] || {}).textContent || '',
      title: (e.getElementsByTagName('title')[0] || {}).textContent || '',
      ch: ((e.getElementsByTagName('author')[0] || { getElementsByTagName: () => [] }).getElementsByTagName('name')[0] || {}).textContent || '',
    })).filter((x) => x.vid && x.title);
    return items.length ? items : null;
  } catch { return null; }
}
// 이 영상을 다른 사이트(LP Room)에서 재생할 수 있나? 권리자가 막아 두면 오류 101/150
//   → { ok, blocked, dur(초) }
async function probeVideo(vid) {
  if (!window.YT || !YT.Player) return { ok: true, blocked: false, dur: 0 };
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:200px;height:200px;pointer-events:none;opacity:0';
  const el = document.createElement('div');
  host.append(el);
  document.body.append(host);
  let p = null;
  try {
    return await new Promise((res) => {
      const dur = () => (p && p.getDuration ? p.getDuration() || 0 : 0);
      p = new YT.Player(el, {
        width: 200, height: 200, playerVars: { origin: location.origin },
        events: {
          onReady: () => { p.mute(); p.loadVideoById(vid); },
          onError: (e) => { const b = [100, 101, 150].includes(e.data); res({ ok: !b, blocked: b, dur: 0 }); },
          onStateChange: (e) => { if (e.data === 1) res({ ok: true, blocked: false, dur: dur() }); },
        },
      });
      setTimeout(() => res({ ok: true, blocked: false, dur: dur() }), 9000);
    });
  } finally {
    try { if (p && p.destroy) p.destroy(); } catch { /* 이미 사라짐 */ }
    host.remove();
  }
}
const embeddable = async (vid) => (await probeVideo(vid)).ok;
async function oembedMeta(id) {
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
    if (!r.ok) return { title: '', author: '' };
    const j = await r.json();
    return { title: j.title || '', author: j.author_name || '' };
  } catch { return { title: '', author: '' }; }
}
async function findPlaylistApi(al) {
  const names = await artistNames(al);
  for (const name of names.slice(0, 2)) {
    const j = await api('search', { part: 'snippet', type: 'playlist', q: `${name} ${al.title}`, maxResults: '10' });
    const items = (j.items || []).filter((it) => it.id && it.id.playlistId);
    // OLAK5uy_ = YouTube Music 의 공식 앨범 재생목록(레이블이 올린 음원). 앨범 제목이 맞는 것만
    // 같은 제목의 다른 아티스트 앨범을 피하려고, 올린 채널(보통 '아티스트 - Topic')이나 설명에 아티스트가 있어야 함
    const pick = items.find((it) => it.id.playlistId.startsWith('OLAK5uy_')
      && titleMatch(al.title, decodeHtml(it.snippet.title).replace(/^album\s*[-–:]\s*/i, ''))
      && (isArtist(it.snippet.channelTitle, names) || names.some((n) => isArtist(n, [it.snippet.description || '']))));
    if (pick) return pick.id.playlistId;
  }
  return null;
}
async function playlistItemsApi(pl) {
  const out = [];
  let token = '';
  for (let page = 0; page < 3; page++) {
    const params = { part: 'snippet', playlistId: pl, maxResults: '50' };
    if (token) params.pageToken = token;
    const j = await api('playlistItems', params);
    for (const it of j.items || []) {
      const vid = it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId;
      const title = decodeHtml(it.snippet && it.snippet.title);
      if (vid && !/^(deleted|private) video$/i.test(title)) out.push({ vid, title, ch: it.snippet.videoOwnerChannelTitle || '' });
    }
    token = j.nextPageToken;
    if (!token) break;
  }
  // 영상 길이(곡 길이와 맞춰 보기용, 50개당 1단위)
  for (let i = 0; i < out.length; i += 50) {
    const d = await api('videos', { part: 'contentDetails', id: out.slice(i, i + 50).map((x) => x.vid).join(',') });
    for (const v of d.items || []) { const x = out.find((o) => o.vid === v.id); if (x) x.dur = isoSec(v.contentDetails.duration); }
  }
  return out;
}
// 곡 하나 찾기: 공식 음원만 고르고, 확신이 없으면 틀지 않음(남이 올린 커버·연주 영상 방지)
//   + YouTube Music 자동 생성 음원('아티스트 - Topic' 채널, "Provided to YouTube by …")
//   + 아티스트 공식 채널 / VEVO
//   + 영상 길이가 MusicBrainz 의 곡 길이와 거의 같음
//   − cover / guitar / piano / 연주 / 커버 / karaoke / live / remix … (원곡 제목에 없는데 붙어 있으면)
const NOT_ORIGINAL = /\b(cover(ed)?|guitar|piano|violin|cello|ukulele|kalimba|harp|fingerstyle|tutorial|lesson|karaoke|instrumental|reaction|remix|sped ?up|slowed|nightcore|8d|lyrics?|live|concert|arrange(ment)?|medley|tab|sheet|midi|synthesia|music ?box|orgel|1 ?hour|loop)\b|커버|연주|기타|피아노|바이올린|노래방|가사|라이브|편곡|오르골|反応|弾いてみた|歌ってみた|カバー|ピアノ|ギター/i;
const VERIFY_MIN = 70;

// 이름이 이 아티스트(다른 표기 포함) 중 하나인지
function isArtist(text, names) {
  const c = normTitle(String(text || '').replace(/\s-\sTopic$/i, ''));
  return c.length >= 2 && names.some((n) => { const a = normTitle(n); return a.length >= 2 && (c.includes(a) || a.includes(c)); });
}

function scoreCandidate(al, tr, v, names = [al.artist]) {
  const sn = v.snippet || {};
  const title = decodeHtml(sn.title);
  const ch = sn.channelTitle || '';
  const desc = sn.description || '';
  const titleOk = trackMatch(tr, title);
  let score = 0;
  const why = [];
  const topic = /\s-\sTopic$/i.test(ch);
  const provided = /^(Provided to YouTube by|Auto-generated by YouTube)/i.test(desc);
  // 누구의 곡인지: 채널 이름, 또는 자동 생성 음원 설명의 "곡명 · 아티스트" 줄
  const artistCh = isArtist(ch, names);
  const creditLine = provided ? (desc.split('\n').find((l) => l.includes(' · ')) || '') : '';
  const artistCredit = !!creditLine && creditLine.split(' · ').slice(1).some((x) => isArtist(x, names));
  const artistOk = artistCh || artistCredit;
  // 다른 아티스트의 같은 제목 곡은 공식 음원이어도 탈락
  if (!artistOk) return { score: -999, why: ['other-artist'] };
  if (topic) { score += 60; why.push('topic'); }
  if (provided) { score += 60; why.push('provided'); }
  score += topic ? 25 : 35;
  why.push(artistCh ? 'artist-channel' : 'artist-credit');
  if (/vevo$/i.test(ch)) { score += 25; why.push('vevo'); }
  const officialAudio = /official\s*audio|오디오|audio\)|\[audio\]/i.test(title);
  if (officialAudio) { score += 20; why.push('official-audio'); }
  // 원곡 제목·앨범·아티스트에 없는 '커버/연주/라이브…' 단어가 붙어 있으면 탈락에 가깝게
  const context = `${tr.title} ${tr.alt || ''} ${al.title} ${names.join(' ')}`;
  const bad = (title.match(new RegExp(NOT_ORIGINAL.source, 'gi')) || []).filter((w) => !new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(context));
  if (bad.length) { score -= 150; why.push('not-original:' + bad.join(',')); }
  // 길이 비교
  const dur = isoSec(v.contentDetails && v.contentDetails.duration);
  if (tr.len && dur) {
    const diff = Math.abs(dur - tr.len / 1000);
    if (diff <= 2) score += 40; else if (diff <= 6) score += 25; else if (diff <= 15) score += 5; else score -= 30;
    why.push(`len±${Math.round(diff)}s`);
  }
  // 제목이 다른 언어로 올라온 경우(난 아니에요 ↔ That's Not Me, Just Another Day ↔ 그저 그런 날):
  // 같은 아티스트의 공식 음원(Topic·자동 생성·아티스트 채널의 Official Audio) + 길이 ±2초 일 때만 후보
  let foreign = false;
  if (!titleOk) {
    const sameLen = tr.len && dur && Math.abs(dur - tr.len / 1000) <= 2;
    if (!(sameLen && (topic || provided || (artistCh && officialAudio)))) return { score: -999, why: ['title'] };
    score -= 20;
    foreign = true;
    why.push('foreign-title');
  }
  return { score, why, ch, foreign, title, via: topic || provided ? 'topic' : 'official' };
}
const isoSec = (d) => {
  const m = String(d || '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

// 곡 제목이 일본어·한국어뿐일 때 영어 제목을 iTunes 의 같은 앨범에서 가져옴(트랙 번호·길이로 맞춤)
//   예: 人生のメリーゴーランド → "Opening Song - Merry-Go-Round of Life"
//   아티스트 공식 채널의 영상 제목이 영어인 경우가 많아서, 다른 녹음을 찾을 때 씀
async function englishTitles(al, names) {
  if (al.enTried) return;
  al.enTried = true;
  const all = al.sides.flatMap((sd) => sd.tracks);
  if (!all.some((x) => !/[a-z]/i.test(x.title) && !x.alt)) return;
  const en = names.find((n) => /^[\x20-\x7e]+$/.test(n));
  if (!en) return;
  try {
    const q = (params) => fetch('https://itunes.apple.com/' + params).then((r) => (r.ok ? r.json() : { results: [] }));
    const a = await q('search?' + new URLSearchParams({ term: en, entity: 'musicArtist', limit: '1', country: 'US' }));
    const id = a.results && a.results[0] && a.results[0].artistId;
    if (!id) return;
    const albums = (await q(`lookup?id=${id}&entity=album&limit=200&country=US`)).results
      .filter((x) => x.wrapperType === 'collection' && x.trackCount === all.length).slice(0, 6);
    let best = null;
    for (const c of albums) {
      const songs = (await q(`lookup?id=${c.collectionId}&entity=song&country=US`)).results.filter((x) => x.wrapperType === 'track');
      songs.sort((x, y) => x.discNumber - y.discNumber || x.trackNumber - y.trackNumber);
      if (songs.length !== all.length) continue;
      const ok = songs.filter((x, i) => all[i].len && Math.abs(x.trackTimeMillis - all[i].len) <= 4000).length;
      if (!best || ok > best.ok) best = { ok, songs };
    }
    if (!best || best.ok < all.length * 0.7) return;
    best.songs.forEach((x, i) => { if (!all[i].alt && !titleMatch(all[i].title, x.trackName)) all[i].alt = x.trackName; });
    saveCrate();
  } catch { /* 영어 제목 없이 진행 */ }
}

// 공식 원곡 음원이 없을 때만: 그 아티스트 자신의 채널(공식 채널·Topic)에 올라온 다른 녹음
//   (작곡가의 콘서트·피아노·재녹음 버전 등). 커버·편집·반복 영상은 여전히 제외
const NEVER = /\b(cover(ed)?|karaoke|reaction|remix|sped ?up|slowed|nightcore|8d|lyrics?|tutorial|lesson|medley|1 ?hour|loop|asmr|bgm|sheet|midi|synthesia)\b|커버|노래방|메들리|反応|弾いてみた|歌ってみた|カバー|耐久|メドレー|作業用|楽譜/i;
function reRecording(al, tr, v, names) {
  const sn = v.snippet || {};
  const title = decodeHtml(sn.title);
  if (!isArtist(sn.channelTitle, names) || NEVER.test(title)) return null;
  const core = coreTitle(title, names);
  const like = (x) => { const n = normTitle(x); return n && (n === core || (Math.min(n.length, core.length) >= 6 && (n.includes(core) || core.includes(n)))); };
  if (!like(tr.title) && !(tr.alt && like(tr.alt))) return null;
  const dur = isoSec(v.contentDetails && v.contentDetails.duration);
  const len = tr.len ? tr.len / 1000 : 0;
  if (len && dur && (dur > len * 2.5 + 60 || dur < len * 0.4)) return null; // 모음곡·짧은 클립 제외
  let score = 100 - (len && dur ? Math.min(60, Math.abs(dur - len) / 3) : 20);
  if (/\b(live|concert|version|ver\.|piano|orchestra|symphonic|arrange)/i.test(title)) score -= 10;
  return { score, vid: v.id, ch: sn.channelTitle || '', via: 'rerec' };
}

async function searchTrackApi(al, tr) {
  const names = await artistNames(al);
  await englishTitles(al, names);
  const alt = names.find((n) => n !== al.artist);
  // 1) "아티스트 곡명"  2) "다른 표기의 아티스트 곡명"  3) "다른 표기의 아티스트 앨범명"(곡명이 다른 언어로만 올라온 경우)
  const queries = [`${al.artist} ${tr.title}`];
  // 영어 제목이 있으면 그걸로(앞의 "Opening Song - " 같은 머리말은 빼고)
  if (alt) queries.push(`${alt} ${(tr.alt || tr.title).replace(/^(opening|ending)( song| theme)?\s*[-–:]\s*/i, '')}`);
  queries.push(`${alt || al.artist} ${al.title}`);
  const pool = new Map();
  for (const q of queries) {
    const j = await api('search', {
      part: 'snippet', type: 'video', q, maxResults: '25', // 검색 1번 비용은 개수와 상관없이 100
      videoEmbeddable: 'true', videoSyndicated: 'true', videoCategoryId: '10',
    });
    const ids = (j.items || []).map((it) => it.id && it.id.videoId).filter((id) => id && !pool.has(id));
    if (ids.length) {
      const d = await api('videos', { part: 'snippet,contentDetails', id: ids.join(',') });
      for (const v of d.items || []) pool.set(v.id, { ...scoreCandidate(al, tr, v, names), vid: v.id, rank: pool.size, v });
    }
    const pick = choose([...pool.values()], names);
    if (pick) return { vid: pick.vid, via: pick.via, ch: pick.ch };
    // 이 앨범이 이미 여러 곡을 다른 녹음으로 틀고 있으면(=원곡이 유튜브에 없는 앨범) 검색을 아껴서 바로
    if ((al.rerecs || 0) >= 2) { const r = bestReRecording(); if (r) return r; }
  }
  // 공식 원곡이 없으면: 아티스트 본인 채널의 다른 녹음(이미 받은 후보 중에서, 추가 검색 없이)
  return bestReRecording();
  function bestReRecording() {
    const r = [...pool.values()].map((x) => reRecording(al, tr, x.v, names)).filter(Boolean).sort((a, b) => b.score - a.score)[0];
    if (!r) return null;
    al.rerecs = (al.rerecs || 0) + 1;
    return { vid: r.vid, via: r.via, ch: r.ch };
  }
}
// 기준 점수를 넘는 것 중 최고점. 제목이 다른 언어인 후보만 있을 때, 서로 다른 곡이 둘 이상이면(길이가 우연히 같은 다른 곡) 고르지 않음
function choose(list, names = []) {
  const ok = list.filter((x) => x.score >= VERIFY_MIN).sort((a, b) => b.score - a.score || a.rank - b.rank);
  if (!ok.length) return null;
  if (!ok.some((x) => !x.foreign)) {
    const titles = new Set(ok.map((x) => coreTitle(x.title, names)));
    if (titles.size > 1) return null;
  }
  return ok[0];
}
// 영상 제목에서 곡명만: [Official Audio]·(Car, the garden) 같은 괄호, 아티스트 이름, 구분자 제거
function coreTitle(title, names) {
  let x = String(title || '').toLowerCase().replace(/[\[(（【][^\])）】]*[\])）】]/g, ' ');
  for (const n of names) if (n && n.length >= 2) x = x.split(n.toLowerCase()).join(' ');
  x = x.replace(/official\s*(audio|video|m\/?v)|lyrics?|가사/gi, ' ');
  return normTitle(x);
}
// 앨범 재생목록의 영상들을 LP 트랙에 연결
//   1) 제목이 같은 것  2) 곡 수가 같으면 순서대로 — 단, 믿을 수 있는 재생목록이거나 제목·길이가 대부분 맞을 때만
//   3) 길이가 ±2초로 딱 하나만 맞는 것(제목이 다른 언어로 올라온 경우)
function matchTracks(al, items, trusted = false) {
  const all = al.sides.flatMap((s) => s.tracks);
  const used = new Set();
  const take = (tr, i) => { Object.assign(tr, { vid: items[i].vid, via: 'album', ch: items[i].ch || '' }); used.add(i); };
  for (const tr of all) {
    if (tr.vid) continue;
    const i = items.findIndex((it, k) => !used.has(k) && trackMatch(tr, it.title));
    if (i >= 0) take(tr, i);
  }
  const lenOk = (tr, it, tol) => tr.len && it.dur && Math.abs(it.dur - tr.len / 1000) <= tol;
  if (items.length === all.length) {
    const withLen = all.filter((tr, i) => tr.len && items[i].dur);
    const lenAligned = withLen.length >= all.length * 0.6 && withLen.filter((tr) => lenOk(tr, items[all.indexOf(tr)], 3)).length >= withLen.length * 0.8;
    if (trusted || lenAligned || used.size >= all.length * 0.6) {
      all.forEach((tr, i) => { if (!tr.vid && !used.has(i)) take(tr, i); });
    }
  }
  for (const tr of all) {
    if (tr.vid) continue;
    const hits = items.map((it, k) => k).filter((k) => !used.has(k) && lenOk(tr, items[k], 2));
    if (hits.length === 1) take(tr, hits[0]);
  }
}

// ───────────────────────── 유튜브 링크 → 싱글 ─────────────────────────
// 유튜브 뮤직 앨범 링크(…list=OLAK5uy_…)를 붙여넣으면 턴테이블 위 앨범에 연결 — 키 없이, 검색 한도도 안 씀
// 붙여넣은 유튜브(뮤직) 앨범 재생목록 → 그 앨범을 레코드장에 담고 음원까지 연결
//   재생목록 이름·채널로 MusicBrainz 에서 앨범을 찾아 실제 LP 정보로 담고, 못 찾으면 재생목록 그대로 가상 LP 로
async function playlistMeta(list) {
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/playlist?list=' + list));
    if (r.ok) { const j = await r.json(); return { title: j.title || '', author: j.author_name || '' }; }
  } catch { /* 이름 없이 진행 */ }
  return { title: '', author: '' };
}
const cleanAlbumTitle = (x) => String(x || '')
  .replace(/^(album|full album|앨범)\s*[-–:]\s*/i, '')
  .replace(/\s*[[(](full album|official audio|audio|playlist|전곡|앨범 전곡)[\])]\s*/gi, ' ')
  .trim();
function playlistArtists(items, author) {
  const count = new Map();
  for (const it of items) {
    const ch = String(it.ch || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
    if (ch) count.set(ch, (count.get(ch) || 0) + 1);
  }
  const out = [...count.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]);
  if (author && !out.includes(author)) out.push(author);
  return out.slice(0, 3);
}
const luceneQ = (x) => '"' + String(x).replace(/["\\]/g, ' ').trim() + '"';
// 'LEGEND(전설)' → ['LEGEND(전설)', 'LEGEND', '전설'] : 유튜브 뮤직은 영어·원어 제목을 같이 쓰는 일이 많아요
function titleVariants(title) {
  const out = [title];
  const m = String(title).match(/^(.*?)\s*[(\[]([^()\[\]]+)[)\]]\s*$/);
  if (m) out.push(m[1].trim(), m[2].trim());
  return [...new Set(out.filter((x) => x && x.length >= 1))];
}
// 채널 이름(예: 'Jannabi')으로 MusicBrainz 아티스트 찾기 — 별칭(잔나비 ↔ JANNABI)까지 검색돼요
async function mbArtistFor(name) {
  const j = await mb('artist', { query: `artist:${luceneQ(name)} OR alias:${luceneQ(name)}`, limit: '5' });
  const hit = (j.artists || []).find((a) => a.score >= 90 && (isArtist(a.name, [name])
    || (a.aliases || []).some((x) => isArtist(x.name, [name])) || isArtist(a['sort-name'] || '', [name])));
  return hit ? { id: hit.id, name: hit.name, aliases: (hit.aliases || []).map((x) => x.name).slice(0, 6) } : null;
}
//   찾으면 앨범 정보, 못 찾으면 { miss, names(알아낸 아티스트 이름들), busy(MusicBrainz 가 계속 거절) }
async function findAlbumForPlaylist(title, artists, n) {
  const learned = new Set(artists.slice(0, 1));
  let errors = 0, tries = 0;
  const miss = () => ({ miss: true, names: [...learned], busy: tries > 0 && errors === tries });
  if (!title) return miss();
  const titles = titleVariants(title);
  for (const artist of artists.slice(0, 2)) {
    tries++;
    let a = null;
    try { a = await mbArtistFor(artist); } catch { errors++; continue; }
    if (a) { learned.add(a.name); a.aliases.forEach((x) => learned.add(x)); }
    const by = a ? `arid:${a.id}` : `artist:${luceneQ(artist)}`;
    const q = titles.map((x) => `release:${luceneQ(x)}`).join(' OR ');
    let j;
    tries++;
    try { j = await mb('release', { query: `(${q}) AND ${by}`, limit: '25' }); } catch { errors++; continue; }
    const rels = (j.releases || []).filter((r) => r.score >= 70 && r['release-group']
      && titles.some((x) => titleMatch(x, r.title) || titleMatch(x, r['release-group'].title || ''))
      && (a ? (r['artist-credit'] || []).some((c) => c.artist && c.artist.id === a.id) : isArtist(creditName(r['artist-credit']), [artist])));
    if (!rels.length) continue;
    // 곡 수가 같은 발매반을 먼저
    rels.sort((x, y) => (Math.abs((x['track-count'] || 0) - n) - Math.abs((y['track-count'] || 0) - n)) || y.score - x.score);
    const r = rels[0];
    const g = r['release-group'];
    const ac = r['artist-credit'] || [];
    return {
      rg: g.id, title: g.title || r.title, artist: creditName(ac),
      arid: (a && a.id) || (ac[0] && ac[0].artist && ac[0].artist.id) || '',
      year: String(r.date || '').slice(0, 4), type: g['primary-type'] || '',
    };
  }
  return miss();
}
// MusicBrainz 에 앨범이 없을 때: Discogs 에서 바로 실제 LP 찾기(토큰이 있을 때)
async function discogsAlbumForPlaylist(title, names, items) {
  const stub = { title, artist: names[0] || '', names, altTitles: titleVariants(title), sides: [] };
  const d = await discogsLp(stub, []);
  if (!d) return null;
  const key = 'dc:' + d.discogs;
  const have = findAlbum(key);
  if (have) return { al: have, added: false };
  return {
    added: true,
    al: {
      key, kind: 'album', title: d.title || title, artist: d.artist || stub.artist, year: d.year || '', type: 'Album', matchVer: 4,
      cover: d.cover, vinyl: d.vinyl, real: true, src: 'discogs', discs: d.discs, labels: d.labels, sides: d.sides,
      names: names.slice(0, 8), mapped: false, locVer: LOC_VER,
    },
  };
}
// 앨범이 아닌 재생목록(모음집 등)은 실제 박스 세트처럼: 한 세트에 LP 최대 4장(8면, 약 3시간),
//   그보다 길면 Vol. 1, Vol. 2… 로 나눠 담아요
const VOL_MS = 4 * 44 * 60000;
function albumsFromPlaylist(list, title, artist, items, keyBase = 'yt:' + list) {
  const strip = (x) => String(x || '').replace(new RegExp('^' + artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[-–]\\s*', 'i'), '').trim();
  const lenOf = (it) => (it.dur || 0) * 1000 || 210000;
  const total = items.reduce((s, it) => s + lenOf(it), 0);
  const vols = Math.max(1, Math.ceil(total / VOL_MS));
  const target = total / vols;
  const chunks = [];
  let cur = [], acc = 0;
  for (const it of items) {
    if (cur.length && acc + lenOf(it) / 2 > target * (chunks.length + 1) && chunks.length < vols - 1) { chunks.push(cur); cur = []; }
    cur.push(it);
    acc += lenOf(it);
  }
  if (cur.length) chunks.push(cur);
  const name = title || strip(items[0].title);
  return chunks.map((part, v) => {
    const sides = buildSides([{ tracks: part.map((x, k) => ({ number: String(k + 1), title: strip(x.title), length: (x.dur || 0) * 1000 })) }], false);
    let k = 0;
    for (const sd of sides) for (const tr of sd.tracks) {
      const it = part[k++];
      Object.assign(tr, { vid: it.vid, via: 'album', ch: it.ch || '' }, it.st != null ? { st: it.st, en: it.en } : {});
    }
    return {
      key: keyBase + (chunks.length > 1 ? ':' + (v + 1) : ''), kind: 'album',
      title: chunks.length > 1 ? `${name} Vol. ${v + 1}` : name, artist, year: '', type: 'Album', matchVer: 4,
      cover: `https://i.ytimg.com/vi/${part[0].vid}/mqdefault.jpg`, vinyl: { color: '#0e0e0e' },
      real: false, src: 'youtube', discs: Math.max(1, Math.ceil(sides.length / 2)), labels: sides.map(() => null), sides,
      playlist: list, plUser: !!list, plMb: false, mapped: true, locVer: LOC_VER,
    };
  });
}
// 여러 아티스트가 섞인 재생목록이면 대표 아티스트(60% 이상) 아니면 '여러 아티스트'
function playlistArtist(items, artists, author) {
  const main = artists[0] || author || '';
  const share = items.filter((it) => String(it.ch || '').replace(/\s*-\s*Topic$/i, '').trim() === main).length / items.length;
  return share >= 0.6 ? main : t('variousArtists');
}
const pastingLists = new Set();
async function addAlbumFromPlaylist(list) {
  dcTrace = [];
  if (pastingLists.has(list)) return;
  pastingLists.add(list);
  try {
    // 이 재생목록으로 이미 만든 LP(세트)가 있어도, 실제 앨범을 다시 한 번 찾아봐요(찾으면 그걸로 바꿔요)
    const made = crate.filter((a) => a.key === 'yt:' + list || a.key.startsWith('yt:' + list + ':'));
    toast(t('plReading'));
    const meta = await playlistMeta(list);
    let items = null;
    if (settings.apiKey) items = await playlistItemsApi(list).catch(() => null);
    if (!items || !items.length) items = await playlistViaPlayer(list);
    if (!items || !items.length) {
      // 플레이어가 못 읽는 재생목록은 보통 권리자가 외부 재생을 막아 둔 앨범이에요 → 피드로 확인
      const feed = await playlistViaFeed(list);
      if (feed && !(await embeddable(feed[0].vid))) { toast(t('plNoEmbed', { a: cleanAlbumTitle(meta.title) || '' }), 10000); return; }
      items = feed;
    }
    if (!items || !items.length) { toast(t('plUnreadable')); return; }
    const title = cleanAlbumTitle(meta.title);
    const artists = playlistArtists(items, meta.author);

    // 이미 담아 둔 앨범이면 그 앨범에, 아니면 MusicBrainz 에서 찾아 새로 담기
    let al = crate.find((a) => a.playlist === list && !made.includes(a)) || null;
    let added = false;
    let names = artists;
    if (!al) {
      let found = await findAlbumForPlaylist(title, artists, items.length);
      if (found && found.miss) {
        names = [...new Set([...found.names, ...artists])];
        // MusicBrainz 가 계속 거절했으면 재생목록 LP 로 굳히지 말고 다시 시도하게
        if (found.busy) { toast(t('mbBusy'), 6000); return; }
        found = null;
        if (settings.discogsToken) {
          toast(t('plDiscogs'));
          const d = await discogsAlbumForPlaylist(title, names, items).catch((e) => { if (e instanceof ApiError) toast(e.message); return null; });
          if (d) { al = d.al; added = d.added; }
        }
      }
      if (found) {
        al = findAlbum('mb:' + found.rg);
        if (!al) {
          toast(t('plFound', { a: found.title }));
          found.altTitles = titleVariants(title);
          resultMap.set(found.rg, found);
          al = await resolveAlbum(found);
          added = true;
        }
      }
    }
    if (al && !added && !al.real && al.rg && settings.discogsToken) {
      // 가상 LP 로 담겨 있던 앨범이면 유튜브 뮤직 제목도 써서 Discogs 에서 실제 LP 를 한 번 더 찾기
      al.altTitles = [...new Set([...(al.altTitles || []), ...titleVariants(title)])];
      await upgradeToDiscogs(al).catch((e) => { if (e instanceof ApiError) toast(e.message); });
    }
    if (al) {
      // 재생목록 연결(지금 나오는 곡은 그대로 두고)
      const playingIt = desired.playing && cur.key === al.key;
      al.sides.forEach((sd, si) => sd.tracks.forEach((tr, ti) => {
        if (playingIt && si === cur.side && ti === cur.track) return;
        delete tr.vid; delete tr.via; delete tr.ch; delete tr.bad; delete tr.nf;
      }));
      Object.assign(al, { playlist: list, plUser: true, plMb: false, plWd: false });
      await mapAlbum(al, items);
      al.mapped = true;
      const all = al.sides.flatMap((sd) => sd.tracks);
      if (!all.some((x) => x.vid)) {
        // 앨범은 찾았지만 곡이 하나도 안 맞으면: 새로 담은 경우엔 재생목록 그대로의 LP 로
        if (!added) { al.playlist = null; al.plUser = false; al.mapped = false; saveCrate(); toast(t('linkNoMatch')); return; }
        al = null;
      }
    }
    if (al && made.length) {
      // 예전에 재생목록 그대로 만든 LP 는 실제 앨범 LP 로 바꾸기
      if (made.some((m) => m.key === cur.key)) { desired.key = null; desired.playing = false; await reconcile(); }
      for (const m of made) crate.splice(crate.indexOf(m), 1);
      if (!added) { saveCrate(); renderCrate(); }
    }
    if (!al && made.length) { toast(t('plAlready', { a: dAlbum(made[0]) })); if (!curAlbum()) selectAlbum(made[0].key, { play: false }); return; }
    if (!al) {
      // 앨범을 못 찾으면 재생목록 그대로 가상 LP(길면 여러 장 세트)로
      const set = albumsFromPlaylist(list, title, playlistArtist(items, artists, meta.author), items);
      crate.unshift(...set);
      saveCrate();
      renderCrate();
      if (!curAlbum()) selectAlbum(set[0].key, { play: false });
      const why = settings.discogsToken
        ? ` · ${t('noLpOnDiscogs')}${dcTrace.length ? ` [${dcTraceText()}]` : ''}`
        : ` · ${t('noDiscogsToken')}`;
      console.info('[LP Room] Discogs lookup:', dcTrace.length ? dcTrace : '(not run)', { token: !!settings.discogsToken, album: title });
      toast((set.length > 1
        ? t('plAddedSet', { a: title || set[0].title, v: set.length, total: items.length })
        : t('plAdded', { a: dAlbum(set[0]), n: items.length, total: items.length, real: false })) + why, 12000);
      return;
    }
    if (added) crate.unshift(al);
    saveCrate();
    renderCrate();
    if (!curAlbum()) selectAlbum(al.key, { play: false });
    else if (curAlbum() === al) { renderTracks(); renderNow(); }
    const all = al.sides.flatMap((sd) => sd.tracks);
    const n = all.filter((x) => x.vid).length;
    // 가상 LP 로 남았으면 이유를 알려 주기(Discogs 토큰이 없거나, Discogs 에도 LP 가 없음)
    const why = al.real ? '' : ' · ' + (settings.discogsToken
      ? t('noLpOnDiscogs') + (dcTrace.length ? ` [${dcTraceText()}]` : ` [${t('dcNotTried')}]`)
      : t('noDiscogsToken'));
    if (!al.real) console.info('[LP Room] Discogs lookup:', dcTrace.length ? dcTrace : '(not run)', { token: !!settings.discogsToken, album: al.title });
    toast((added
      ? t('plAdded', { a: dAlbum(al), n, total: all.length, real: al.real })
      : t('linked', { n, total: all.length })) + why, why ? 12000 : undefined);
    localizeAndRender(al);
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t('plUnreadable'));
  } finally {
    pastingLists.delete(list);
  }
}

function parseYouTube(text) {
  const s = text.trim();
  if (!/[./]/.test(s)) return null;
  try {
    const u = new URL(/^https?:\/\//.test(s) ? s : 'https://' + s);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    const ok = (v) => (v && /^[\w-]{11}$/.test(v) ? { id: v } : null);
    if (host === 'youtu.be') return ok(u.pathname.slice(1, 12));
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v) return ok(v);
      const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{11})/);
      if (m) return { id: m[2] };
      const list = u.searchParams.get('list');
      if (list && /^[\w-]{10,}$/.test(list)) return { playlist: true, list };
    }
  } catch { /* 주소 아님 */ }
  return null;
}

// ───────── 한 영상 = 여러 곡 (메들리·전곡 영상) ─────────
// 설명란·댓글의 '0:00 곡 이름' 시간표를 곡 목록으로 → [{ title, st, en }]
const TS_G = /(?:\d{1,2}:)?\d{1,2}:\d{2}/g;
const tsSec = (x) => x.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
function parseChapters(text, totalSec = 0) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/(?:^|[\s[(（【])((?:\d{1,2}:)?\d{1,2}:\d{2})(?![\d:])/);
    if (!m) continue;
    const st = tsSec(m[1]);
    if ((out.length && st <= out[out.length - 1].st) || (totalSec && st >= totalSec - 1)) continue;
    const title = line.replace(TS_G, ' ')
      .replace(/[[(（【]\s*[\])）】]/g, ' ')            // 시간만 들어 있던 괄호
      .replace(/^[\s\-–—|:~.)\]•·▶►]+|[\s\-–—|:~([•·]+$/g, '')
      .replace(/^\d{1,2}[.)]\s+/, '')                // 01. 곡 이름
      .replace(/\s+/g, ' ').trim();
    out.push({ title: title || `Track ${out.length + 1}`, st });
  }
  out.forEach((c, i) => { c.en = i + 1 < out.length ? out[i + 1].st : (totalSec || 0); });
  return out.length >= 2 ? out : [];
}
// API 키가 있으면: 설명란 → 없으면 인기 댓글에서 시간표 찾기(합쳐서 2단위)
async function chaptersViaApi(vid) {
  const j = await api('videos', { part: 'snippet,contentDetails', id: vid });
  const it = (j.items || [])[0];
  if (!it) return { chapters: [], dur: 0 };
  const dur = isoSec(it.contentDetails && it.contentDetails.duration);
  let chapters = parseChapters(it.snippet && it.snippet.description, dur);
  if (chapters.length < 3) {
    try {
      const c = await api('commentThreads', { part: 'snippet', videoId: vid, order: 'relevance', maxResults: '20', textFormat: 'plainText' });
      for (const x of c.items || []) {
        const cc = parseChapters(x.snippet.topLevelComment.snippet.textDisplay, dur);
        if (cc.length >= 3) { chapters = cc; break; }
      }
    } catch (e) { if (e instanceof ApiError && /quota|키|key/i.test(e.message)) throw e; } // 댓글이 꺼진 영상
  }
  return { chapters, dur };
}
// 시간표를 직접 붙여넣는 창 → { mode: 'lp', chapters } | { mode: 'single' } | null(취소)
const chapDlg = $('#chapDlg');
function askChapters(title, dur, why) {
  $('#chapVideo').textContent = title;
  $('#chapWhy').textContent = t(why === 'noKey' ? 'chapWhyNoKey' : 'chapWhyNotFound');
  $('#chapText').value = '';
  $('#chapMsg').textContent = '';
  chapDlg.showModal();
  $('#chapText').focus();
  return new Promise((res) => {
    const done = (v) => { cleanup(); if (chapDlg.open) chapDlg.close(); res(v); };
    const onInput = () => {
      const n = parseChapters($('#chapText').value, dur).length;
      $('#chapMsg').textContent = $('#chapText').value.trim() ? (n ? t('chapFound', { n }) : t('chapTooFew')) : '';
    };
    const onOk = () => {
      const chapters = parseChapters($('#chapText').value, dur);
      if (!chapters.length) { $('#chapMsg').textContent = t('chapTooFew'); $('#chapText').focus(); return; }
      done({ mode: 'lp', chapters });
    };
    const onSingle = () => done({ mode: 'single' });
    const onClose = () => done(null);
    const onBackdrop = (e) => { if (e.target === chapDlg) done(null); };
    function cleanup() {
      $('#chapText').removeEventListener('input', onInput);
      $('#chapOk').removeEventListener('click', onOk);
      $('#chapSingle').removeEventListener('click', onSingle);
      $('#chapClose').removeEventListener('click', onClose);
      chapDlg.removeEventListener('cancel', onClose);
      chapDlg.removeEventListener('click', onBackdrop);
    }
    $('#chapText').addEventListener('input', onInput);
    $('#chapOk').addEventListener('click', onOk);
    $('#chapSingle').addEventListener('click', onSingle);
    $('#chapClose').addEventListener('click', onClose);
    chapDlg.addEventListener('cancel', onClose);
    chapDlg.addEventListener('click', onBackdrop);
  });
}
// 8분 넘는 영상은 곡 시간표가 있는지 보고, 있으면 LP 로(길면 여러 장 세트)
const CHAP_MIN_SEC = 8 * 60;
const addingVideos = new Set();
async function addVideo(vid) {
  if (findAlbum('yt:' + vid) || crate.some((a) => a.key === 'yv:' + vid || a.key.startsWith('yv:' + vid + ':'))) { toast(t('alreadyInCrate')); return; }
  if (addingVideos.has(vid)) return;
  addingVideos.add(vid);
  try {
    toast(t('vidChecking'));
    const pr = await probeVideo(vid);
    if (pr.blocked) { toast(t('vidNoEmbed'), 9000); return; }
    if (!pr.dur || pr.dur < CHAP_MIN_SEC) { addSingle(vid); return; }
    const meta = await oembedMeta(vid);
    let chapters = [];
    let dur = pr.dur;
    if (settings.apiKey) {
      try { const r = await chaptersViaApi(vid); chapters = r.chapters; dur = r.dur || dur; } catch (e) { if (e instanceof ApiError) toast(e.message); }
    }
    if (chapters.length < 3) {
      const r = await askChapters(meta.title || vid, dur, settings.apiKey ? 'notFound' : 'noKey');
      if (!r) return;
      if (r.mode === 'single') { addSingle(vid); return; }
      chapters = r.chapters;
    }
    const m = cleanMeta(meta.title, meta.author);
    const title = m.title.replace(/^\s*[[(【][^\])】]*[\])】]\s*/, '').trim() || m.title;
    const items = chapters.map((c) => ({ vid, title: c.title, dur: ((c.en || dur) - c.st), st: c.st, en: c.en || dur, ch: meta.author }));
    const set = albumsFromPlaylist(null, title, m.artist, items, 'yv:' + vid);
    for (const al of set) al.cover = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    crate.unshift(...set);
    saveCrate();
    renderCrate();
    if (!curAlbum()) selectAlbum(set[0].key, { play: false });
    toast(set.length > 1 ? t('chapAddedSet', { a: title, n: items.length, v: set.length }) : t('chapAdded', { a: title, n: items.length }));
  } finally {
    addingVideos.delete(vid);
  }
}

function cleanMeta(rawTitle, rawAuthor = '') {
  let title = String(rawTitle || '');
  let artist = String(rawAuthor || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  title = title
    .replace(/[([【][^)\]】]*(official|mv|m\/v|video|audio|lyric|visuali[sz]er|remaster|ver\.|4k|hd|가사|뮤직비디오)[^)\]】]*[)\]】]/gi, '')
    .replace(/\s+(official\s+)?(music\s+video|m\/v|mv)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const dash = title.match(/^(.+?)\s+[-–—_]\s+(.+)$/) || title.match(/^([^_]+?)\s*_\s*([^_]+)$/);
  const quoted = title.match(/^(.+?)\s*['‘"“](.+?)['’"”]\s*$/);
  if (dash) { artist = dash[1].trim(); title = dash[2].trim(); }
  else if (quoted) { artist = quoted[1].trim(); title = quoted[2].trim(); }
  return { title: title || rawTitle, artist };
}

async function addSingle(vid) {
  const key = 'yt:' + vid;
  if (findAlbum(key)) { toast(t('alreadyInCrate')); return; }
  const al = makeSingle(vid);
  crate.unshift(al);
  saveCrate();
  renderCrate();
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + vid));
    if (r.status === 401 || r.status === 403) { al.sides[0].tracks[0].bad = true; toast(t('videoBlocked')); }
    else if (r.status === 404 || r.status === 400) { crate = crate.filter((a) => a !== al); toast(t('videoNotFound')); }
    else if (r.ok) {
      const j = await r.json();
      const m = cleanMeta(j.title, j.author_name);
      Object.assign(al, { title: m.title, artist: m.artist, pending: false });
      al.sides[0].tracks[0].title = m.title;
      toast(t('singleAdded'));
    }
  } catch { /* 재생할 때 플레이어 정보로 채움 */ }
  saveCrate();
  renderCrate();
}

// ───────────────────────── 레코드장 · 검색 결과 화면 ─────────────────────────
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function coverImg(src) {
  const img = el('img');
  img.loading = 'lazy';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => img.replaceWith(el('div', 'cover-ph', '♪'));
  if (src) img.src = src; else setTimeout(() => img.onerror());
  return img;
}
function sleeveBase({ key, title, sub, cover, badges = [], vinylColor, clear, labelSrc }) {
  const s = el('div', 'sleeve');
  s.tabIndex = 0;
  s.setAttribute('role', 'button');
  s.dataset.key = key;
  s.setAttribute('aria-label', t('putOn', { title, sub }));
  const jacket = el('div', 'jacket');
  const vinyl = el('div', 'vinyl' + (clear ? ' clear' : ''));
  if (vinylColor) vinyl.style.setProperty('--vc', vinylColor);
  vinyl.style.setProperty('--lab', labelSrc ? `url("${labelSrc}")` : `hsl(${hashHue(title)} 60% 50%)`);
  const cv = el('div', 'cover');
  cv.append(coverImg(cover));
  const onair = el('div', 'onair');
  const eq = el('div', 'eq');
  for (let i = 0; i < 4; i++) eq.append(el('i'));
  onair.append(eq, t('onTurntable'));
  cv.append(onair);
  if (badges.length) {
    const b = el('div', 'badges');
    for (const [t, c] of badges) b.append(el('span', c || '', t));
    cv.append(b);
  }
  jacket.append(vinyl, cv);
  s.append(jacket, el('div', 's-title', title || t('loading')), el('div', 's-artist', sub || ' '));
  if (key === cur.key) s.classList.add('on');
  return s;
}
function albumBadges(al) {
  if (al.kind === 'single') return [[t('single')]];
  const b = [];
  if (al.real) b.push([al.discs > 1 ? `${al.discs}LP` : 'LP', 'real']);
  else b.push([t('virtualLp')]);
  if (al.type === 'EP') b.push(['EP']);
  return b;
}
function crateSleeve(al) {
  const L = al.labels && al.labels.find((x) => x && x.src);
  const s = sleeveBase({
    key: al.key,
    title: al.kind === 'album' ? dAlbum(al) : al.title,
    sub: `${(al.kind === 'album' ? dArtist(al) : al.artist) || ''}${al.year ? ' · ' + al.year : ''}`,
    cover: al.cover,
    badges: albumBadges(al),
    vinylColor: al.vinyl && !al.vinyl.clear ? al.vinyl.color : null,
    clear: al.vinyl && al.vinyl.clear,
    labelSrc: (L && L.src) || al.cover,
  });
  const del = el('button', 'del', '✕');
  del.type = 'button';
  del.title = t('removeTitle');
  del.setAttribute('aria-label', t('removeAria', { t: dAlbum(al) }));
  $('.jacket', s).append(del);
  if (al.sides.every((sd) => sd.tracks.every((t) => t.bad))) s.classList.add('bad');
  return s;
}
function renderCrate() {
  if (!crate.length) {
    const empty = el('div', 'crate-empty', t('crateEmpty'));
    const g = el('button', 'crate-guide', t('openGuide'));
    g.type = 'button';
    g.addEventListener('click', openGuide);
    empty.append(document.createElement('br'), g);
    sleevesEl.replaceChildren(empty);
  } else {
    sleevesEl.replaceChildren(...crate.map(crateSleeve));
  }
  $('#count').textContent = crate.length ? t('count', { n: crate.length }) : '';
}
function markSleeve(key, on) {
  for (const s of document.querySelectorAll(`.sleeve[data-key="${CSS.escape(key)}"]`)) s.classList.toggle('on', on);
}

function removeAlbum(key) {
  const al = findAlbum(key);
  if (!al) return;
  if (key === cur.key || key === desired.key) {
    // 턴테이블 위에 있는 판이면 내리고 빼기
    desired.key = null;
    desired.playing = false;
  }
  crate = crate.filter((a) => a.key !== key);
  saveCrate();
  renderCrate();
  if (!resultsEl.hidden) renderResults();
  reconcile();
  toast(t('removed', { t: dAlbum(al) }));
}

sleevesEl.addEventListener('click', (e) => {
  const s = e.target.closest('.sleeve');
  if (!s) return;
  const key = s.dataset.key;
  if (e.target.closest('.del')) { removeAlbum(key); return; }
  if (key === cur.key) togglePlay();
  else selectAlbum(key);
});
sleevesEl.addEventListener('keydown', (e) => {
  const s = e.target.closest('.sleeve');
  if (!s) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.click(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeAlbum(s.dataset.key); }
});

// 검색
const addInput = $('#addInput');
const resultsEl = $('#results');
const resultsHead = $('#resultsHead');
let lastQuery = '';
let lastResults = null;
let searchSeq = 0;
const resolving = new Set();
const resultMap = new Map();

$('#addForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = addInput.value.trim();
  if (!v) return;
  const tokens = v.split(/[\s,]+/).filter(Boolean);
  const links = tokens.map(parseYouTube).filter(Boolean);
  if (links.length) {
    for (const l of links) {
      if (l.playlist) addAlbumFromPlaylist(l.list);
      else addVideo(l.id);
    }
    addInput.value = '';
    syncAddButton();
    closeResults();
    return;
  }
  search(v);
});
function syncAddButton() {
  $('#addBtn').textContent = addInput.value.split(/[\s,]+/).some((x) => parseYouTube(x)) ? t('add') : t('search');
}
addInput.addEventListener('input', syncAddButton);
syncAddButton();

async function search(q) {
  const seq = ++searchSeq;
  lastQuery = q;
  lastResults = null;
  renderResults(true);
  try {
    const r = await searchAlbums(q);
    if (seq !== searchSeq) return;
    lastResults = r;
    resultMap.clear();
    for (const it of [...r.artistItems, ...r.titleItems]) resultMap.set(it.rg, it);
    renderResults();
    // 노래 제목으로도 찾아서 뒤이어 붙임(조금 더 걸려요)
    const shown = new Set(resultMap.keys());
    const songs = await searchSongs(q).catch(() => []);
    if (seq !== searchSeq) return;
    r.songItems = songs.filter((i) => !shown.has(i.rg));
    for (const it of r.songItems) resultMap.set(it.rg, it);
    renderResults();
  } catch (err) {
    if (seq !== searchSeq) return;
    closeResults();
    toast(err.message || t('searchError'));
  }
}

function resultSleeve(it) {
  const key = 'mb:' + it.rg;
  const inCrate = !!findAlbum(key);
  const badges = [];
  if (it.type === 'EP') badges.push(['EP']);
  const s = sleeveBase({
    key,
    title: it.title,
    sub: `${it.artist}${it.year ? ' · ' + it.year : ''}`,
    cover: `https://coverartarchive.org/release-group/${it.rg}/front-250`,
    badges,
  });
  s.dataset.rg = it.rg;
  if (resolving.has(it.rg)) s.classList.add('busy');
  const pick = el('button', 'pick' + (inCrate ? ' in' : ''), inCrate ? '✓' : '+');
  pick.type = 'button';
  pick.title = inCrate ? t('inCrate') : t('addToCrate');
  pick.setAttribute('aria-label', pick.title);
  $('.jacket', s).append(pick);
  return s;
}
function renderResults(loading = false) {
  sleevesEl.hidden = true;
  resultsEl.hidden = false;
  resultsHead.hidden = false;
  $('#resultsLabel').textContent = t('resultsFor', { q: lastQuery });
  if (loading) {
    const sk = [];
    for (let i = 0; i < 6; i++) {
      const s = sleeveBase({ key: '', title: t('loading'), sub: '…' });
      s.classList.add('skeleton');
      s.removeAttribute('tabindex');
      sk.push(s);
    }
    resultsEl.replaceChildren(...sk);
    resultsEl.scrollTop = 0;
    return;
  }
  const r = lastResults;
  if (!r) return;
  const nodes = [];
  // 아티스트 이름과 딱 맞으면 그 아티스트 앨범이 먼저. 나머지(앨범 제목 / 노래 제목)는 더 유명한 쪽이 먼저
  const sections = [];
  const topPop = (list) => (list.length ? Math.max(...list.map((i) => i.pop ?? -1)) : -2);
  if (r.artistItems.length) sections.push({ label: t('albumsBy', { a: r.artistName }), items: r.artistItems.slice(0, 30), pin: true });
  const rest = [
    { label: t('similarTitles'), items: r.titleItems.slice(0, 18) },
    { label: t('withSong', { q: lastQuery }), items: (r.songItems || []).slice(0, 18) },
  ].filter((x) => x.items.length).sort((a, b) => topPop(b.items) - topPop(a.items));
  sections.push(...rest);
  for (const sec of sections) {
    if (sections.length > 1) nodes.push(el('div', 'results-section', sec.label));
    nodes.push(...sec.items.map(resultSleeve));
  }
  if (!nodes.length) nodes.push(el('div', 'crate-empty', t('noResults')));
  const keep = resultsEl.scrollTop;
  resultsEl.replaceChildren(...nodes);
  resultsEl.scrollTop = keep;
}
function closeResults() {
  searchSeq++;
  resultsEl.hidden = true;
  resultsHead.hidden = true;
  sleevesEl.hidden = false;
}

async function addAlbumFromResult(rg, { thenPlay }) {
  const key = 'mb:' + rg;
  if (findAlbum(key)) { if (thenPlay) selectAlbum(key); return; }
  if (resolving.has(rg)) return;
  const it = resultMap.get(rg);
  if (!it) return;
  resolving.add(rg);
  renderResults();
  try {
    const al = await resolveAlbum(it);
    crate.unshift(al);
    saveCrate();
    renderCrate();
    toast(al.real
      ? t('addedReal', { info: t('realInfo', { discs: al.discs, sides: al.sides.length }) + (al.src === 'discogs' ? ' · Discogs' : '') })
      : settings.discogsToken ? t('addedVirtual') : t('addedVirtualHint'));
    if (thenPlay) selectAlbum(key);
  } catch (err) {
    toast(err.message || t('lpInfoFailed'));
  } finally {
    resolving.delete(rg);
    if (!resultsEl.hidden) renderResults();
  }
}
resultsEl.addEventListener('click', (e) => {
  const s = e.target.closest('.sleeve');
  if (!s || s.classList.contains('skeleton') || !s.dataset.rg) return;
  addAlbumFromResult(s.dataset.rg, { thenPlay: !e.target.closest('.pick') });
});
resultsEl.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('sleeve')) { e.preventDefault(); e.target.click(); }
});
$('#resultsClose').addEventListener('click', closeResults);

// ───────────────────────── API 키 (선택) ─────────────────────────
const keyBox = $('#keyBox');
const keyBtn = $('#keyBtn');
const keyInput = $('#keyInput');
function openKeyBox(msg) {
  keyBox.hidden = false;
  keyBtn.setAttribute('aria-expanded', 'true');
  $('#keyMsg').textContent = msg || (settings.apiKey
    ? t('keyStored')
    : t('keyIntro'));
  keyInput.value = '';
  keyInput.placeholder = settings.apiKey ? t('keySavedPh', { last: settings.apiKey.slice(-4) }) : t('keyPh');
  const q = quotaState();
  const qu = $('#quotaUse');
  qu.hidden = !settings.apiKey;
  qu.textContent = q.out ? t('quotaOut') : t('quotaUsed', { n: q.used.toLocaleString(), left: Math.max(0, 10000 - q.used).toLocaleString() });
  $('#dcMsg').textContent = t(settings.discogsToken ? 'dcStored' : 'dcIntro');
  $('#dcInput').value = '';
  $('#dcInput').placeholder = settings.discogsToken ? t('keySavedPh', { last: settings.discogsToken.slice(-4) }) : t('dcPh');
}
function closeKeyBox() {
  keyBox.hidden = true;
  keyBtn.setAttribute('aria-expanded', 'false');
}
keyBtn.addEventListener('click', () => (keyBox.hidden ? openKeyBox() : closeKeyBox()));
function saveKey() {
  const k = keyInput.value.trim();
  if (!k) { keyInput.focus(); return; }
  settings.apiKey = k;
  saveSettings();
  closeKeyBox();
  // 키가 생겼으니 못 찾았던 LP 들을 다시 매칭할 수 있게
  for (const al of crate) if (al.kind === 'album' && al.sides.some((s) => s.tracks.some((t) => !t.vid))) al.mapped = false;
  saveCrate();
  toast(t('keySaved'));
}
$('#keySave').addEventListener('click', saveKey);
keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveKey(); } });
$('#keyDel').addEventListener('click', () => {
  settings.apiKey = '';
  saveSettings();
  openKeyBox(t('keyDeleted'));
});

// Discogs 토큰
async function saveDiscogs() {
  const v = $('#dcInput').value.trim().replace(/^Discogs\s+token=/i, '').replace(/^["']|["']$/g, '');
  if (!v) { $('#dcInput').focus(); return; }
  // 저장하기 전에 Discogs 에 토큰이 맞는지 물어보기
  toast(t('dcChecking'));
  try {
    const me = await dc('oauth/identity', {}, v);
    settings.discogsToken = v;
    saveSettings();
    closeKeyBox();
    toast(t('dcSavedAs', { u: me.username || '' }));
    upgradeVirtualLps();
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t('discogsBusy'), 8000);
    $('#dcInput').focus();
  }
}
$('#dcSave').addEventListener('click', saveDiscogs);
// Discogs 검색이 나아졌을 때(짧은 제목·번역 제목) 가상 LP 들을 한 번 다시 확인
if (settings.discogsToken && LS.get('dcRetry', 0) < 2) {
  LS.set('dcRetry', 2);
  setTimeout(() => upgradeVirtualLps(), 4000);
}
$('#dcInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveDiscogs(); } });
$('#dcDel').addEventListener('click', () => {
  settings.discogsToken = '';
  saveSettings();
  openKeyBox();
  $('#dcMsg').textContent = t('dcDeleted');
});

// ───────────────────────── 진행률 · 컨트롤 ─────────────────────────
const setFill = (e) => e.style.setProperty('--p', `${((e.value - e.min) / (e.max - e.min)) * 100}%`);
let seekDragging = false;

function renderProgress() {
  const d = duration();
  const live = d > LIVE_SEC;
  if (!seekDragging) {
    const f = live ? 1 : currentFrac();
    seekEl.value = String(Math.round((cur.vid && d ? f : 0) * 1000));
    setFill(seekEl);
    $('#tCur').textContent = live ? 'LIVE' : fmt(cur.vid && d ? f * d : 0);
  }
  $('#tDur').textContent = live ? '∞' : fmt(cur.vid ? d : 0);
}

// 잡음: 바늘이 돌고 있는 판 위에 있을 때만. 곡 시작 직후·영상 로딩 중엔 곡 사이 무음 홈처럼 조금 더 크게
function syncNoise() {
  const on = needleDown && !armMoving && desired.playing && !!cur.key;
  const st = playerState();
  const gap = on && !inRunout && (st !== 1 || !playerOnCur() || currentTime() < 1.2);
  VinylFX.setNeedle(on, gap);
}

let lastSave = 0;
setInterval(() => {
  syncNoise();
  if (!cur.key) return;
  checkSegEnd();
  renderProgress();
  const al = curAlbum();
  // 톤암: 면 전체에서의 위치를 따라 조금씩 안쪽으로
  if (al && cur.armOn && !armMoving && !busy && !inRunout && cur.track >= 0 && playerOnCur()) {
    arm.classList.add('track');
    arm.style.transform = `rotate(${angleForP(sideP(al, cur.side, cur.track, currentFrac())).toFixed(2)}deg)`;
  }
  if (performance.now() - lastSave > 2000 && playerReady && cur.track >= 0) {
    lastSave = performance.now();
    LS.set('last', { key: cur.key, side: cur.side, track: cur.track, t: isLive() ? 0 : currentTime() });
  }
  reconcile();
}, 250);

seekEl.addEventListener('input', () => {
  seekDragging = true;
  setFill(seekEl);
  $('#tCur').textContent = fmt((seekEl.value / 1000) * duration());
});
seekEl.addEventListener('change', () => {
  seekDragging = false;
  if (!cur.key || isLive()) return;
  const f = seekEl.value / 1000;
  if (desired.playing) selectTrack(desired.side, desired.track, f);
  else { pendingFrac = f; renderProgress(); }
});

volEl.value = String(settings.vol);
setFill(volEl);
volEl.addEventListener('input', () => {
  settings.vol = Number(volEl.value);
  setFill(volEl);
  VinylFX.setVolume(settings.vol / 100);
  if (playerReady) { player.setVolume(settings.vol); if (settings.vol > 0) player.unMute(); }
  saveSettings();
});

// LP 잡음 세기 노브: 0(끔) ~ 100%. 0.33 = 예전 '은은하게', 0.6 = 예전 '진하게'
const NOISE_DEFAULT = 0.33;
// 예전 3단계(0·1·2) 설정 → 노브 값
if (Number.isInteger(settings.noise) && settings.noise >= 1) settings.noise = [0, 0.33, 0.6][settings.noise] ?? NOISE_DEFAULT;
const noiseKnob = $('#noise');
const noiseText = (a) => (a <= 0 ? t('noiseOff') : `${Math.round(a * 100)}%`);
function syncNoiseBtn() {
  const a = settings.noise;
  $('#noiseFill').style.strokeDasharray = `${a * 100} 100`;
  $('#noiseHand').style.transform = `rotate(${-135 + a * 270}deg)`;
  noiseKnob.classList.toggle('off', a <= 0);
  noiseKnob.setAttribute('aria-valuenow', String(Math.round(a * 100)));
  noiseKnob.setAttribute('aria-valuetext', noiseText(a));
  $('#noiseLabel').textContent = noiseText(a);
}
let noiseSaveTimer = 0;
function setNoise(a) {
  a = clamp(Math.round(a * 100) / 100, 0, 1);
  if (a === settings.noise) return;
  settings.noise = a;
  VinylFX.unlock();
  VinylFX.setLevel(a);
  syncNoiseBtn();
  clearTimeout(noiseSaveTimer);
  noiseSaveTimer = setTimeout(saveSettings, 300);
}
// 끌기: 위·오른쪽으로 올리면 세게 (160px = 0~100%)
noiseKnob.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  noiseKnob.focus();
  noiseKnob.setPointerCapture(e.pointerId);
  const x0 = e.clientX, y0 = e.clientY, a0 = settings.noise;
  noiseKnob.classList.add('turning');
  const move = (ev) => setNoise(a0 + ((ev.clientX - x0) - (ev.clientY - y0)) / 160);
  const up = () => {
    noiseKnob.classList.remove('turning');
    noiseKnob.removeEventListener('pointermove', move);
    noiseKnob.removeEventListener('pointerup', up);
    noiseKnob.removeEventListener('pointercancel', up);
  };
  noiseKnob.addEventListener('pointermove', move);
  noiseKnob.addEventListener('pointerup', up);
  noiseKnob.addEventListener('pointercancel', up);
});
noiseKnob.addEventListener('wheel', (e) => {
  e.preventDefault();
  setNoise(settings.noise + (e.deltaY < 0 ? 0.03 : -0.03));
}, { passive: false });
noiseKnob.addEventListener('dblclick', () => setNoise(NOISE_DEFAULT));
noiseKnob.addEventListener('keydown', (e) => {
  const step = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05, PageUp: 0.2, PageDown: -0.2 }[e.key];
  if (step != null) { e.preventDefault(); e.stopPropagation(); setNoise(settings.noise + step); }
  else if (e.key === 'Home') { e.preventDefault(); setNoise(0); }
  else if (e.key === 'End') { e.preventDefault(); setNoise(1); }
});
VinylFX.setLevel(settings.noise);
VinylFX.setVolume(settings.vol / 100);
syncNoiseBtn();
// 브라우저는 사용자가 한 번 누른 뒤에야 소리를 허락함
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => VinylFX.unlock(), { capture: true });

function syncModeButtons() {
  for (const [id, on] of [['#shuffle', settings.shuffle], ['#repeat', settings.repeat]]) {
    $(id).classList.toggle('on', on);
    $(id).classList.toggle('off', !on);
    $(id).setAttribute('aria-pressed', String(on));
  }
}
$('#shuffle').addEventListener('click', () => { settings.shuffle = !settings.shuffle; saveSettings(); syncModeButtons(); toast(settings.shuffle ? t('shuffleOn') : t('shuffleOff')); });
$('#repeat').addEventListener('click', () => { settings.repeat = !settings.repeat; saveSettings(); syncModeButtons(); toast(settings.repeat ? t('repeatOn') : t('repeatOff')); });
$('#play').addEventListener('click', togglePlay);
$('#next').addEventListener('click', next);
$('#prev').addEventListener('click', prev);
$('#power').addEventListener('click', togglePlay);
arm.addEventListener('click', () => { if (cur.key) togglePlay(); });

// 판 위를 클릭하면 그 자리(그 트랙의 그 시점)에 바늘 내리기
function discHit(e) {
  if (!cur.key || !disc.classList.contains('seekable')) return null;
  const r = disc.getBoundingClientRect();
  const k = r.width / (DISC_R * 2);
  const dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / k;
  if (dist < R_IN - 4 || dist > R_OUT + 4) return null;
  return pForRadius(dist);
}
disc.addEventListener('mousemove', (e) => {
  const p = discHit(e);
  const al = curAlbum();
  if (p == null || !al || (al.kind === 'single' && isLive())) { needleTip.hidden = true; disc.style.cursor = 'default'; return; }
  disc.style.cursor = '';
  const { t, f } = trackAt(al, cur.side, p);
  const tr = al.sides[cur.side].tracks[t];
  const fr = frame.getBoundingClientRect();
  needleTip.hidden = false;
  needleTip.style.left = `${e.clientX - fr.left}px`;
  needleTip.style.top = `${e.clientY - fr.top}px`;
  needleTip.textContent = `${tr.n} ${dTitle(tr)} · ${fmt((f * trackLen(tr)) / 1000)}`;
});
disc.addEventListener('mouseleave', () => { needleTip.hidden = true; });
disc.addEventListener('click', (e) => {
  const p = discHit(e);
  const al = curAlbum();
  if (p == null || !al) return;
  needleTip.hidden = true;
  const { t, f } = trackAt(al, cur.side, p);
  selectTrack(cur.side, t, f);
});

// 키보드: Space 재생/정지, ←/→ 10초, N/P 다음/이전 곡, Esc 검색 닫기
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !resultsEl.hidden) { closeResults(); return; }
  if (e.target.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space' && !e.target.closest('button, [role=button], li')) { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    if (!playerReady || !cur.vid || isLive()) return;
    e.preventDefault();
    seekIn(clamp(currentTime() + (e.key === 'ArrowRight' ? 10 : -10), 0, duration()));
  } else if (e.key === 'n' || e.key === 'N') next();
  else if (e.key === 'p' || e.key === 'P') prev();
});

// ───────────────────────── 기타 ─────────────────────────
let toastTimer = 0;
function toast(msg, ms = 3000) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms || 3000);
}

function fitTurntable() {
  const stage = $('.stage');
  const kW = (stage.clientWidth - 8) / 500;
  const kH = (innerHeight - 330) / 432;
  const k = clamp(Math.min(kW, Math.max(kH, 0.8)), 0.55, 1.3);
  document.documentElement.style.setProperty('--k', k.toFixed(3));
}
addEventListener('resize', fitTurntable);
fitTurntable();

// 언어 전환(기본 영어)
function setLang(lang) {
  LANG = lang;
  settings.lang = lang;
  saveSettings();
  applyStaticText();
  syncNoiseBtn();
  syncAddButton();
  renderCrate();
  renderNow();
  renderTracks();
  updatePlayingUI();
  if (!resultsEl.hidden && lastResults) renderResults();
  if (!keyBox.hidden) openKeyBox();
  if (guideEl.open) fillGuide();
}
$('#langBtn').addEventListener('click', () => setLang(LANG === 'en' ? 'ko' : 'en'));

// ───────────────────────── 사용 가이드 ─────────────────────────
const guideEl = $('#guide');
function fillGuide() {
  $('#guideBody').innerHTML = GUIDE[LANG] || GUIDE.ko;
  const h = $('#guideBody h2');
  if (h) h.id = 'guideTitle';
}
function openGuide() {
  fillGuide();
  if (!guideEl.open) guideEl.showModal();
  $('#guideBody').scrollTop = 0;
  LS.set('guideSeen', true);
}
$('#guideBtn').addEventListener('click', openGuide);
$('#guideClose').addEventListener('click', () => guideEl.close());
// 바깥(어두운 배경)을 누르면 닫기
guideEl.addEventListener('click', (e) => { if (e.target === guideEl) guideEl.close(); });
// 처음 온 사람(레코드장이 비어 있음)에게는 한 번 자동으로 보여 주기
if (!crate.length && !LS.get('guideSeen', false)) setTimeout(openGuide, 600);
applyStaticText();
syncModeButtons();
renderCrate();
renderNow();

for (const al of oversized()) {
  const items = al.sides.flatMap((sd) => sd.tracks).filter((tr) => tr.vid)
    .map((tr) => ({ vid: tr.vid, title: tr.title, ch: tr.ch, dur: (tr.len || 0) / 1000 }));
  if (!items.length) continue;
  const set = albumsFromPlaylist(al.playlist || al.key.slice(3), al.title, al.artist, items);
  crate.splice(crate.indexOf(al), 1, ...set);
  const was = LS.get('last', null);
  if (was && was.key === al.key) LS.set('last', { ...was, key: set[0].key, side: 0, track: 0 });
  saveCrate();
  renderCrate();
}

// 지난번에 듣던 판·면·트랙을 턴테이블에 올려두기(자동 재생은 안 함)
const last = LS.get('last', null);
if (last && last.key && findAlbum(last.key)) {
  const al = findAlbum(last.key);
  const side = clamp(last.side || 0, 0, al.sides.length - 1);
  const track = clamp(last.track || 0, 0, al.sides[side].tracks.length - 1);
  resumeAt = last.t || 0;
  const len = trackLen(al.sides[side].tracks[track]) / 1000;
  if (resumeAt && len) pendingFrac = clamp(resumeAt / len, 0, 0.99);
  selectAlbum(last.key, { side, track, play: false });
}

setTimeout(() => { if (!window.YT || !playerReady) toast(t('ytLoadFail')); }, 8000);

// 트랙 목록의 '유튜브 뮤직 앨범 연결' 버튼: 검색창에 링크를 붙여넣도록 안내
$('#ytLinkBtn').addEventListener('click', () => {
  addInput.placeholder = t('linkPh');
  addInput.focus();
  toast(t('linkHow'));
});
addInput.addEventListener('blur', () => { if (!addInput.value) addInput.placeholder = t('addPh'); });
