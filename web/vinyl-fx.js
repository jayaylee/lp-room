/*
 * VinylFX — LP 특유의 '지직' 소리를 브라우저에서 직접 만들어 재생
 *
 * 유튜브 소리는 다른 출처의 iframe 안에서 나와서 직접 가공할 수 없음.
 * 그래서 잡음을 따로 합성해 바늘 상태에 맞춰 같이 틀어줌.
 *   - 깔리는 쉬익 소리(화이트 노이즈)는 없음
 *   - 먼지가 바늘에 걸리는 '틱', '지직', 가끔 큰 '탁' 을 불규칙한 간격으로 하나씩 만들어 재생
 *     (반복 재생하는 녹음이 아니라 매번 새로 뽑으므로 같은 패턴이 되풀이되지 않음)
 *   - 바늘 내릴 때 '툭', 들 때 '틱', 면 끝 런아웃 홈의 '툭… 툭…'
 * 소리 샘플 파일 없이 전부 코드로 생성.
 */
'use strict';

const VinylFX = (() => {
  const REV = 60 / (100 / 3);    // 33⅓ RPM 한 바퀴 1.8초
  // 잡음 세기(0~1, 노브) → 음량 · 초당 평균 '지직' 횟수
  //   0.33 = 예전 '은은하게', 0.6 = 예전 '진하게', 그 위로는 더 세게
  const CURVE = [[0, 0, 0], [0.33, 0.5, 0.7], [0.6, 0.85, 1.6], [1, 1.5, 4]];
  const along = (a, col) => {
    for (let i = 1; i < CURVE.length; i++) {
      const [x0, ...p0] = CURVE[i - 1];
      const [x1, ...p1] = CURVE[i];
      if (a <= x1) return p0[col] + ((a - x0) / (x1 - x0)) * (p1[col] - p0[col]);
    }
    return CURVE[CURVE.length - 1][col + 1];
  };
  let ctx = null;
  let out = null;
  let bus = null;
  let level = 0.33; // 잡음 세기 0~1
  let vol = 0.8;
  let needle = false;
  let leadIn = false;
  let runout = false;
  let runTimer = 0;
  let schedTimer = 0;
  let nextAt = 0;
  let dropBuf = null;
  let tickBuf = null;
  const pool = { tick: [], crack: [], pop: [] };

  const rnd = () => Math.random() * 2 - 1;
  const between = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  // 지수분포: 평균 간격이 mean 인 무작위 대기 시간(사람이 패턴을 느끼지 못함)
  const expo = (mean) => -Math.log(1 - Math.random()) * mean;

  // 바늘이 먼지에 걸리는 순간의 짧은 충격
  function addTick(d, i0, amp, tau, sr) {
    const T = Math.max(1, tau * sr);
    const len = Math.min(d.length - i0, Math.floor(T * 7));
    for (let k = 0; k < len; k++) d[i0 + k] += amp * Math.exp(-k / T) * (k === 0 ? 1 : 0.6 * rnd());
  }
  function buffer(sec, fill) {
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, Math.max(1, Math.floor(sr * sec)), sr);
    fill(buf.getChannelData(0), sr);
    return buf;
  }

  // 소리 조각 미리 여러 개 만들어 두고, 재생할 때마다 음높이·크기·좌우를 또 무작위로
  function makePool() {
    for (let i = 0; i < 16; i++) {
      // 틱: 아주 짧은 '틱'
      pool.tick.push(buffer(0.012, (d, sr) => addTick(d, 0, Math.random() < 0.5 ? 1 : -1, between(0.0001, 0.00035), sr)));
      // 지직: 작은 틱들이 수십 ms 안에 몰려서 '지직'
      pool.crack.push(buffer(0.09, (d, sr) => {
        const n = 2 + Math.floor(Math.random() * 6);
        const span = between(0.012, 0.07);
        for (let k = 0; k < n; k++) {
          const at = Math.floor(Math.pow(Math.random(), 1.6) * span * sr);
          addTick(d, at, between(0.25, 1) * (Math.random() < 0.5 ? 1 : -1), between(0.00008, 0.0004), sr);
        }
      }));
      // 탁: 드물게 오는 조금 굵은 소리
      pool.pop.push(buffer(0.05, (d, sr) => {
        addTick(d, 0, Math.random() < 0.5 ? 1 : -1, between(0.0006, 0.0016), sr);
        let lp = 0;
        for (let k = 0; k < d.length; k++) { lp += 0.2 * (d[k] - lp); d[k] = d[k] * 0.5 + lp * 1.4; }
      }));
    }
  }

  // 바늘 내릴 때: 낮은 '툭' + 리드인 홈의 지직 몇 개
  function makeDrop() {
    return buffer(0.7, (d, sr) => {
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        d[i] = Math.sin(2 * Math.PI * (95 - 40 * t) * t) * Math.exp(-t / 0.05) * 0.45
          + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.02) * 0.12;
      }
      addTick(d, 0, 0.5, 0.0006, sr);
      for (let k = 0; k < 6; k++) {
        addTick(d, Math.floor(between(0.05, 0.65) * sr), between(0.05, 0.18) * (Math.random() < 0.5 ? -1 : 1), between(0.0001, 0.0004), sr);
      }
    });
  }
  // 짧은 '툭'(바늘 들 때, 런아웃 홈)
  function makeThump() {
    return buffer(0.15, (d, sr) => {
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        d[i] = Math.sin(2 * Math.PI * 120 * t) * Math.exp(-t / 0.025) * 0.22;
      }
      addTick(d, 0, 0.3, 0.0005, sr);
    });
  }

  function init() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    out = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000;
    out.connect(lp);
    lp.connect(ctx.destination);
    // 먼지 소리는 저음을 걷어 가볍게
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 250;
    bus = ctx.createGain();
    bus.connect(hp);
    hp.connect(out);
    makePool();
    dropBuf = makeDrop();
    tickBuf = makeThump();
    applyOut(true);
    schedTimer = setInterval(schedule, 60);
    return true;
  }

  // 0.25초 앞까지 다음 '지직'들을 예약
  function schedule() {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (!needle || level === 0) { nextAt = now + expo(0.5); return; }
    if (nextAt < now) nextAt = now + expo(0.3);
    while (nextAt < now + 0.25) {
      crackle(nextAt);
      const rate = along(level, 1) * (runout ? 2.2 : leadIn ? 2.6 : 1);
      // 가끔은 바로 뒤에 한 번 더(먼지가 몰린 자리), 보통은 띄엄띄엄
      nextAt += Math.random() < 0.18 ? between(0.04, 0.22) : expo(1 / rate);
    }
  }
  function crackle(when) {
    const r = Math.random();
    const kind = r < 0.07 ? 'pop' : r < 0.45 ? 'crack' : 'tick';
    const amp = kind === 'pop' ? between(0.22, 0.45) : kind === 'crack' ? between(0.08, 0.3) : between(0.06, 0.28) * (Math.random() < 0.15 ? 1.8 : 1);
    play(pick(pool[kind]), amp, when, bus, between(0.75, 1.35), rnd() * 0.7);
  }
  function play(buf, gain, when = 0, dest = out, rate = 1, pan = 0) {
    if (!ctx || level === 0 || ctx.state !== 'running') return;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    s.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(dest);
    } else {
      g.connect(dest);
    }
    s.start(when || ctx.currentTime);
  }

  function applyOut(now) {
    if (!ctx) return;
    const g = along(level, 0) * vol;
    if (now) out.gain.value = g;
    else out.gain.setTargetAtTime(g, ctx.currentTime, 0.05);
    if (level === 0 && ctx.state === 'running') ctx.suspend();
    else if (level > 0 && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  return {
    REV,
    // 브라우저 자동재생 정책: 사용자가 클릭/키 입력을 한 뒤에만 소리를 낼 수 있음
    unlock() {
      if (!init()) return;
      if (level > 0 && ctx.state === 'suspended') ctx.resume().catch(() => {});
    },
    get level() { return level; },
    setLevel(a) { level = Math.min(1, Math.max(0, Number(a) || 0)); applyOut(); },
    setVolume(v) { vol = v; applyOut(); },
    setNeedle(on, isLeadIn = false) { needle = on; leadIn = isLeadIn; },
    drop() { play(dropBuf, 1, 0, out, between(0.92, 1.08)); },
    lift() { play(tickBuf, 0.6, 0, out, between(0.92, 1.08)); },
    // 면 끝: 소리골이 끝난 런아웃 홈에서 한 바퀴마다 '툭'
    setRunout(on) {
      if (on === runout) return;
      runout = on;
      clearInterval(runTimer);
      if (on) {
        play(tickBuf, 0.8, 0, out);
        runTimer = setInterval(() => play(tickBuf, 0.8, 0, out, between(0.95, 1.05)), REV * 1000);
      }
    },
  };
})();
