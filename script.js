(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const scene = $('scene'), rig = $('rig'), armA = $('armA'), armB = $('armB'),
        kb = $('keyboard'), eyesO = $('eyesOpen'), eyesC = $('eyesClosed'),
        canvas = $('sky'), ctx = canvas.getContext('2d');

  const params = new URLSearchParams(location.search);
  const SKY = params.has('sky');          // ?sky  -> langit senja + bintang jatuh
  const EXPORT = params.has('export');    // ?export -> mode render frame (untuk GIF/APNG)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (SKY) document.documentElement.classList.add('sky');
  if (EXPORT) document.documentElement.classList.add('export');

  // RNG: acak biasa saat live, deterministik saat export
  let seed = 20261215;
  const rnd = EXPORT ? () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } : Math.random;
  const rand = (a, b) => a + rnd() * (b - a);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // Semua gerak periodik dipakai kelipatan 2π/LOOP supaya GIF bisa looping mulus
  const LOOP = 8, W0 = (2 * Math.PI) / LOOP;
  const wBreath = W0 * 3, wSway = W0, wLook = W0, wLook2 = W0, wArm = W0 * 3, wShake = W0 * 38, wHop = W0 * 19;

  /* ---------- langit (hanya mode ?sky) ---------- */
  let W = 0, H = 0, DPR = 1, stars = [], meteors = [], nextMeteor = 1.2;
  function resizeSky() {
    if (!SKY) return;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const n = Math.round(clamp(W * H / 7000, 70, 220));
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * W, y: Math.pow(Math.random(), 1.4) * H * 0.78,
      r: 0.4 + Math.random() * 1.1, ph: Math.random() * 6.28, sp: 0.6 + Math.random() * 1.6
    }));
  }
  function spawnMeteor(delay = 0) {
    const ang = 0.42 + Math.random() * 0.2, sp = (0.7 + Math.random() * 0.4) * Math.max(W, 700);
    meteors.push({ x: W * (0.45 + Math.random() * 0.6), y: -20 + Math.random() * H * 0.3,
      vx: -Math.cos(ang) * sp, vy: Math.sin(ang) * sp, len: 120 + Math.random() * 100,
      t: -delay, life: 0.9 + Math.random() * 0.5 });
  }
  function drawSky(t, dt) {
    ctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      const fade = clamp(1 - s.y / (H * 0.85), 0, 1);
      ctx.globalAlpha = fade * (reduce ? 0.8 : 0.55 + 0.45 * Math.sin(t * s.sp + s.ph));
      ctx.fillStyle = '#fff4e2';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (reduce) return;
    nextMeteor -= dt;
    if (nextMeteor <= 0) {
      const burst = Math.random() < 0.25 ? 3 : 1;
      for (let i = 0; i < burst; i++) spawnMeteor(i * (0.15 + Math.random() * 0.2));
      nextMeteor = 4 + Math.random() * 5;
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i]; m.t += dt;
      if (m.t < 0) continue;
      const k = m.t / m.life;
      if (k >= 1) { meteors.splice(i, 1); continue; }
      const hx = m.x + m.vx * m.t, hy = m.y + m.vy * m.t, sp = Math.hypot(m.vx, m.vy);
      const tx = hx - (m.vx / sp) * m.len, ty = hy - (m.vy / sp) * m.len, a = Math.sin(k * Math.PI);
      const g = ctx.createLinearGradient(hx, hy, tx, ty);
      g.addColorStop(0, `rgba(255,244,226,${a})`); g.addColorStop(0.35, `rgba(255,190,170,${a * 0.5})`); g.addColorStop(1, 'rgba(255,170,160,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
      const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
      glow.addColorStop(0, `rgba(255,248,235,${a})`); glow.addColorStop(1, 'rgba(255,248,235,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(hx, hy, 9, 0, 6.2832); ctx.fill();
    }
  }

  /* ---------- karakter ---------- */
  // armA = tangan dekat (kanan cewenya, paling atas); armB = tangan jauh (kiri, di bawahnya)
  const arm = (rot, amp) => ({ v: 0, target: 0, rot, amp });
  const A = arm(-0.6, 2.4), B = arm(-0.4, 2.0);
  let S = 1, burstLeft = 0, nextTap = 0.8, lastHand = 0, thinking = false;
  let kbJolt = 0, nudge = 0, lift = 0, liftTarget = 0;
  let tX = 0, tY = 0, lookX = 0, lookY = 0;
  let nextBlink = rand(2, 4), blinkEnd = 0, giggleEnd = 0, nextGiggle = rand(14, 26), hoverCooldown = 0;

  function tap(hand) {
    lastHand = hand; (hand ? A : B).target = 1;
    kbJolt = Math.max(kbJolt, 0.6 + rnd() * 0.4); nudge = 1;
  }
  function giggle(now, dur = 1.6) { giggleEnd = now + dur; liftTarget = 1; }

  // jadwal untuk loop GIF (detik dalam 0..8): burst ketik, jeda, ketawa, kedip
  const EX = (() => {
    const taps = []; let h = 0;
    for (const [s, e] of [[0.4, 1.9], [2.8, 4.3], [6.5, 7.3]]) {
      for (let t = s; t < e; t += 0.075 + rnd() * 0.095) { h = rnd() < 0.75 ? 1 - h : h; taps.push([t, h]); }
    }
    return { taps, blinks: [2.35, 3.55, 7.65], giggle: [4.7, 1.4], think: [1.9, 2.8] };
  })();
  let exTapI = 0, exBlinkI = 0, exGiggleDone = false;

  function schedule(t, dt) {
    if (EXPORT) {
      thinking = t >= EX.think[0] && t < EX.think[1];
      while (exTapI < EX.taps.length && EX.taps[exTapI][0] <= t) { tap(EX.taps[exTapI][1]); exTapI++; }
      if (!exGiggleDone && t >= EX.giggle[0]) { giggle(t, EX.giggle[1]); exGiggleDone = true; }
      if (exBlinkI < EX.blinks.length && t >= EX.blinks[exBlinkI]) { blinkEnd = t + 0.13; exBlinkI++; }
      if (t >= giggleEnd) liftTarget = thinking ? 0.45 : 0;
      return;
    }
    if (t < giggleEnd) { burstLeft = 0; nextTap = giggleEnd + 0.3; }
    else {
      liftTarget = thinking ? 0.45 : 0;
      if (t >= nextTap) {
        if (burstLeft > 0) {
          tap(rnd() < 0.75 ? 1 - lastHand : lastHand); burstLeft--; thinking = false;
          nextTap = t + rand(0.075, 0.17);
        } else { burstLeft = Math.floor(rand(7, 24)); thinking = rnd() < 0.5; nextTap = t + rand(0.6, 2.0); }
      }
    }
    if (t >= nextBlink && t >= giggleEnd) { blinkEnd = t + 0.13; nextBlink = t + (rnd() < 0.12 ? 0.3 : rand(2.4, 5)); }
    if (t >= nextGiggle) { giggle(t, rand(1.1, 1.8)); nextGiggle = t + rand(16, 30); }
  }

  function step(t, dt) {
    S = scene.clientWidth / 950;
    schedule(t, dt);

    const laughing = t < giggleEnd, closed = laughing || t < blinkEnd;
    eyesO.style.opacity = closed ? 0 : 1;
    eyesC.style.opacity = closed ? 1 : 0;

    for (const a of [A, B]) {
      a.v += (a.target - a.v) * (1 - Math.exp(-dt * 38));
      if (a.v > 0.85) a.target = 0;
    }
    kbJolt *= Math.exp(-dt * 16);
    nudge *= Math.exp(-dt * 12);
    lift += (liftTarget - lift) * (1 - Math.exp(-dt * 6));
    const fk = 1 - Math.exp(-dt * 7);
    lookX += (tX - lookX) * fk; lookY += (tY - lookY) * fk;

    const breath = Math.sin(t * wBreath) * 1.6 * S;
    const shake = laughing ? Math.sin(t * wShake) * 0.7 * Math.min(1, (giggleEnd - t) * 4) : 0;
    const sway = Math.sin(t * wSway) * 0.45 + nudge * 0.18 + shake + (thinking ? -0.5 : 0) + lookX * 0.8;
    const hop = laughing ? -Math.abs(Math.sin(t * wHop)) * 3 * S : 0;
    rig.style.transform = `translate3d(0,${(breath + hop).toFixed(2)}px,0) rotate(${sway.toFixed(3)}deg)`;

    const look = (1.4 + Math.sin(t * wLook) * 0.9 + (thinking ? 1.5 : 0) + lookX * 5) * S;
    eyesO.style.transform = `translate3d(${look.toFixed(2)}px,${((Math.sin(t * wLook2 + 1) * 0.6 + lookY * 3) * S).toFixed(2)}px,0)`;

    const place = (el, a, baseY) => {
      const r = a.rot + a.v * a.amp - lift * 4.5;
      const y = breath + a.v * 2.2 * S - lift * 7 * S + baseY * S;
      el.style.transform = `translate3d(0,${y.toFixed(2)}px,0) rotate(${r.toFixed(3)}deg)`;
    };
    place(armA, A, Math.sin(t * wArm) * 0.4);
    place(armB, B, Math.sin(t * wArm + 1.2) * 0.4);
    kb.style.transform = `translate3d(0,${(kbJolt * 1.5 * S).toFixed(2)}px,0)`;
  }

  /* ---------- hover: ketawa saat kursor mendekat ---------- */
  function onPointer(e) {
    if (reduce || EXPORT) return;
    const r = scene.getBoundingClientRect();
    // mata & kepala mengikuti arah kursor
    const hx = r.left + r.width * 0.5, hy = r.top + r.height * 0.4;
    tX = clamp((e.clientX - hx) / (innerWidth * 0.5), -1, 1);
    tY = clamp((e.clientY - hy) / (innerHeight * 0.5), -1, 1);
    const now = performance.now() / 1000;
    if (now < hoverCooldown || now < giggleEnd) return;
    const m = r.width * 0.12;
    if (e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m) {
      giggle(now); hoverCooldown = now + 4;
    }
  }
  document.addEventListener('pointerleave', () => { tX = 0; tY = 0; });
  addEventListener('pointermove', onPointer, { passive: true });
  scene.addEventListener('pointerdown', onPointer);   // tap di layar sentuh
  addEventListener('resize', resizeSky);

  /* ---------- jalankan ---------- */
  let last = 0;
  function frame(ms) {
    const t = ms / 1000, dt = Math.min(t - last, 0.05); last = t;
    if (SKY) drawSky(t, dt);
    step(t, dt);
    requestAnimationFrame(frame);
  }

  // API untuk render frame (dipakai skrip ekspor GIF/APNG): maju ke detik ke-t dengan langkah kecil
  let exT = 0;
  window.__advance = (t) => {
    const sub = 1 / 120;
    while (exT < t - 1e-9) { exT += sub; step(exT, sub); }
  };

  resizeSky();
  const imgs = [...scene.querySelectorAll('img')];
  Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()))).then(() => {
    scene.classList.add('ready');
    if (EXPORT) { window.__loop = LOOP; window.__ready = true; return; }
    if (reduce) { if (SKY) drawSky(0, 0); step(0, 0); return; }
    last = performance.now() / 1000; nextMeteor = 0.8;
    requestAnimationFrame(frame);
  });
})();
