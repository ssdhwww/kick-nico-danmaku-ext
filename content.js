
(function () {
  "use strict";

  // Built-in presets (verified 2026-12-12 via kick.com/api/v2/channels/<slug>)
  const PRESETS = {
    ner2525:        { label: "NER",    roomid: 143836841, channelid: 144134885 },
    yokoyamamidori: { label: "横山緑", roomid: 55094405,  channelid: 55382785 }
  };

  // Extension overlay elements (created by the bootstrap below)
  let stage = null, overlay = null, fx = null, front = null;
  let connState = { text: "待機中", mode: "none" };
  let msgCount = 0;

  // ---------- settings ----------

  function num(v, d) { const n = parseFloat(v); return (v !== null && v !== undefined && v !== "" && isFinite(n)) ? n : d; }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  const DEFAULTS = {
    enabled: true, style: "classic", font: "gothic", area: 100, outline: "nico", size: 1, dur: 4, opacity: 1, max: 50,
    emoteMode: "fall", emoteSize: 68, emoteSpeed: 1, physics: "on", pile: 8, fallWords: "", hype: true,
    autoNico: true, tierGate: true, roleColor: true,
    portrait: false, vbBg: "original", vbDim: 0.18, vbBlur: 0, smoothSkin: 0, brightenSkin: 0
  };
  let customBgUrl = "";
  const settings = Object.assign({}, DEFAULTS);
  function normalizeSettings() {
    settings.size = clamp(num(settings.size, 1), 0.6, 1.6);
    settings.dur = clamp(num(settings.dur, 4), 2, 10);
    settings.opacity = clamp(num(settings.opacity, 1), 0.1, 1);
    settings.max = clamp(num(settings.max, 50), 10, 160);
    settings.area = [50, 75, 100].includes(+settings.area) ? +settings.area : 100;
    settings.emoteSize = clamp(num(settings.emoteSize, 68), 32, 160);
    settings.emoteSpeed = clamp(num(settings.emoteSpeed, 1), 0.5, 2);
    settings.pile = clamp(num(settings.pile, 8), 3, 20);
    settings.vbDim = clamp(num(settings.vbDim, 0.18), 0, 0.7);
    settings.vbBlur = clamp(num(settings.vbBlur, 0), 0, 12);
    settings.smoothSkin = clamp(num(settings.smoothSkin, 0), 0, 1);
    settings.brightenSkin = clamp(num(settings.brightenSkin, 0), 0, 1);
    if (!["gothic", "mincho", "maru", "mspgothic"].includes(settings.font)) settings.font = "gothic";
    if (!["nico", "edge", "light"].includes(settings.outline)) settings.outline = "nico";
    if (!["fall", "scroll", "off"].includes(settings.emoteMode)) settings.emoteMode = "fall";
    if (!["on", "off"].includes(settings.physics)) settings.physics = "on";
    if (settings.vbBg === "ner") settings.vbBg = "sample"; // the old built-in room picture was replaced
    if (!["original", "sample", "custom"].includes(settings.vbBg)) settings.vbBg = "original";
    for (const k of ["enabled", "hype", "autoNico", "tierGate", "roleColor"]) settings[k] = settings[k] !== false && settings[k] !== "false";
    settings.portrait = settings.portrait === true || settings.portrait === "true";
    settings.fallWords = String(settings.fallWords || "");
  }
  normalizeSettings();

  function applySettings() {
    normalizeSettings();
    if (!overlay || !fx || !front) return;
    overlay.className = "knd-layer knd-naka knd-text font-" + settings.font + " ol-" + settings.outline;
    front.className = "knd-layer knd-front knd-text font-" + settings.font + " ol-" + settings.outline;
    fx.className = "knd-layer knd-fx font-" + settings.font + " ol-" + settings.outline;
    overlay.style.opacity = front.style.opacity = settings.opacity;
    fx.style.opacity = settings.opacity;
    overlay.style.display = front.style.display = fx.style.display = settings.enabled ? "" : "none";
    if (root) root.classList.toggle("knd-portrait", !!settings.portrait);
    layoutLanes();
  }

  // ---------- geometry ----------
  let stageW = 0, stageH = 0, laneH = 30, nLanes = 12, baseFont = 24;
  let lanes = [];   // naka lanes: { start, v, w }
  let activeUe = [], activeShita = []; // fixed ue/shita comments on screen: { top, bottom, until }
  const unit = () => stageW / 683; // niconico comment canvas is 683x384 (16:9)

  function layoutLanes() {
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    if (r.width !== stageW || r.height !== stageH) wakePile(); // floor moved: let landed emotes fall again
    stageW = r.width; stageH = r.height;
    // ~13-14 lanes of medium text over the full height (tight niconico spacing)
    baseFont = Math.max(11, stageH / 18.6) * settings.size;
    laneH = baseFont * 1.12;
    const areaH = stageH * settings.area / 100;
    nLanes = Math.max(1, Math.floor(areaH / laneH));
    const old = lanes;
    lanes = [];
    for (let i = 0; i < nLanes; i++) lanes.push(old[i] || null);
  }
  window.addEventListener("resize", layoutLanes);
  document.addEventListener("fullscreenchange", () => setTimeout(layoutLanes, 100));

  // ---------- content parsing ----------
  const EMOTE_RE = /\[emote:(\d+):([^\]]*)\]/g;
  const NICO_COLORS = {
    white: "#FFFFFF", red: "#FF1F1F", pink: "#FF66B2", orange: "#FF9900", yellow: "#FFE800",
    green: "#2EE62E", cyan: "#00F0FF", blue: "#4D8CFF", purple: "#A45CFF", black: "#000000",
    white2: "#CCCC99", niconicowhite: "#CCCC99", red2: "#CC0033", truered: "#CC0033", pink2: "#FF33CC",
    orange2: "#FF6600", passionorange: "#FF6600", yellow2: "#999900", madyellow: "#999900", green2: "#00CC66",
    elementalgreen: "#00CC66", cyan2: "#00CCCC", blue2: "#3399FF", marineblue: "#3399FF", purple2: "#6633CC",
    nobleviolet: "#6633CC", black2: "#666666"
  };
  const SIZE_MUL = { big: 1.9, medium: 1.0, small: 0.65 };

  function parseCommands(text) {
    const res = { pos: null, size: "medium", sizeSet: false, color: null, font: null, layer: null, text };
    const parts = text.split(" ");
    let i = 0;
    for (; i < parts.length && i < 6; i++) {
      const t = parts[i].toLowerCase();
      if (t === "ue" || t === "shita" || t === "naka") res.pos = t;
      else if (t === "big" || t === "medium" || t === "small") { res.size = t; res.sizeSet = true; }
      else if (NICO_COLORS[t]) res.color = NICO_COLORS[t];
      else if (t === "defont" || t === "mincho" || t === "gothic") res.font = t;
      else if (t === "back" || t === "front") res.layer = t === "back" ? "back" : "front";
      else break;
    }
    if (i > 0) res.text = parts.slice(i).join(" ");
    return res;
  }

  function extractEmotes(text) {
    const emotes = [];
    const rest = text.replace(EMOTE_RE, (_, id, name) => { emotes.push({ id, name }); return " "; });
    return { emotes, rest: rest.replace(/\s+/g, " ").trim() };
  }

  function renderInline(el, text) {
    let last = 0, m;
    EMOTE_RE.lastIndex = 0;
    while ((m = EMOTE_RE.exec(text))) {
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      el.appendChild(makeEmoteImg(m[1], m[2]));
      last = m.index + m[0].length;
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
  }
  function makeEmoteImg(id, name) {
    const img = document.createElement("img");
    img.className = "em"; img.alt = name;
    img.src = "https://files.kick.com/emotes/" + id + "/fullsize";
    img.onerror = () => { img.replaceWith(document.createTextNode(name ? ":" + name + ":" : "")); };
    return img;
  }

  // ---------- text danmaku engine ----------
  let activeText = 0;
  const queue = [];
  const MAX_QUEUE = 120;

  function enqueueText(item) {
    if (!settings.enabled) return;
    if (item.prio) {
      // high-tier / styled comments go ahead of plain ones
      let at = queue.findIndex(q => !q.prio); if (at < 0) at = queue.length;
      queue.splice(at, 0, item);
    } else queue.push(item);
    // full: drop the oldest plain comment, or the oldest priority one if there is no plain one left
    while (queue.length > MAX_QUEUE) queue.splice(Math.max(0, queue.findIndex(q => !q.prio)), 1);
    pump();
  }

  function pump() {
    const now = performance.now();
    for (let i = 0; i < queue.length;) {
      const it = queue[i];
      if (activeText >= settings.max * 1.15) { i++; continue; }
      if (it.pos === "ue" || it.pos === "shita") {
        queue.splice(i, 1); launchFixed(it, now);
      } else if (it.free) {
        queue.splice(i, 1); launchNaka(it, -1, now);
      } else {
        const l = pickLane(now, it);
        queue.splice(i, 1);
        if (typeof l === "object") launchNaka(it, l.idx, now, l.jitter); else launchNaka(it, l, now);
      }
    }
  }
  setInterval(pump, 150);

  function mulOf(item) { return item.mul != null ? item.mul : (SIZE_MUL[item.size] || 1); }
  function fontPx(item) { return baseFont * mulOf(item); }
  function laneSpan(item) { return Math.max(1, Math.ceil(mulOf(item) - 0.01)); }
  let zc = 0;

  function makeTextEl(item) {
    const el = document.createElement("div");
    el.className = "d";
    const px = fontPx(item);
    el.style.fontSize = px + "px";
    el.style.lineHeight = (px * 1.08) + "px";
    if (item.bold) el.style.fontWeight = "800";
    // v3 STRICT nico z-order: white naka 100-199 < colored naka 300-399 < big colored naka 500-599 < ue/shita 800-999 (always opaque)
    const isFixed = (item.pos === "ue" || item.pos === "shita");
    const col = item.color ? String(item.color).toLowerCase() : "#ffffff";
    const isWhite = (col === "#ffffff" || col === "#fff");
    let zb;
    if (isFixed) zb = 800 + (zc++ % 200);
    else if (mulOf(item) >= 1.5) zb = 500 + (zc++ % 100);
    else if (!isWhite) zb = 300 + (zc++ % 100);
    else zb = 100 + (zc++ % 100);
    el.style.zIndex = String(zb);
    el.style.color = item.color || "#fff";
    el.style.opacity = "1";
    if (item.font === "mincho") el.style.fontFamily = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","MS PMincho",serif';
    if (item.font === "gothic") el.style.fontFamily = '"Hiragino Maru Gothic ProN","Zen Maru Gothic","Hiragino Sans",sans-serif';
    if (settings.emoteMode === "scroll") renderInline(el, item.raw);
    else el.textContent = item.text;
    return el;
  }

  let measureEl = null;
  function estimateWidth(item) {
    if (!overlay) return fontPx(item) * 2;
    if (!measureEl) { measureEl = document.createElement("div"); measureEl.style.cssText = "position:absolute;visibility:hidden;left:-9999px;top:0"; overlay.appendChild(measureEl); }
    const el = makeTextEl(item);
    measureEl.innerHTML = ""; measureEl.appendChild(el);
    const w = el.offsetWidth || fontPx(item) * 2;
    measureEl.innerHTML = "";
    return w;
  }

  function laneFree(i, now, vNew, gap) {
    const L = lanes[i];
    if (!L) return true;
    if (L.v > 1e8) return false; // reserved, still measuring
    const tailX = stageW - L.v * (now - L.start) / 1000 + L.w;
    if (tailX > stageW - gap) return false;
    if (vNew > L.v) { // wider => faster; never let it catch the previous one
      const tEnd = L.start + settings.dur * 1000;
      const newLeftAtEnd = stageW - vNew * (tEnd - now) / 1000;
      if (newLeftAtEnd < gap) return false;
    }
    return true;
  }

  function pickLane(now, item) {
    const span = laneSpan(item);
    const wNew = estimateWidth(item);
    const vNew = (stageW + wNew) / settings.dur;
    const gap = baseFont * 0.8;
    const free = [];
    for (let i = 0; i + span <= lanes.length; i++) {
      let ok = true;
      for (let k = 0; k < span && ok; k++) ok = laneFree(i + k, now, vNew, gap);
      if (ok) free.push(i);
    }
    if (!free.length) {
      // v3 "弾幕墙": every lane busy -> pass 2 overflow. Launch immediately on the least congested band, overlapping existing text (字叠字).
      let best = 0, bestScore = -1e9;
      for (let i = 0; i + span <= lanes.length; i++) {
        let sc = 0;
        for (let k = 0; k < span; k++) { const L = lanes[i + k]; sc += L ? (L.v > 1e8 ? -stageW : (stageW - L.v * (now - L.start) / 1000 + L.w) * -1) : stageW; }
        sc += (Math.random() - 0.5) * stageW * 0.55;
        if (sc > bestScore) { bestScore = sc; best = i; }
      }
      return { idx: best, jitter: (Math.random() - 0.5) * laneH * 0.9 };
    }
    const k = Math.min(free.length - 1, Math.floor(Math.pow(Math.random(), 1.6) * free.length));
    return free[k];
  }

  function launchNaka(item, idx, now, jitter) {
    const el = makeTextEl(item);
    const span = laneSpan(item);
    const px = fontPx(item);
    if (idx >= 0) el.style.top = Math.round(Math.max(0, Math.min(stageH - px * 1.1, idx * laneH + (laneH * span - px * 1.08) / 2 + (jitter || 0)))) + "px";
    else el.style.top = Math.round(Math.random() * Math.max(1, stageH * settings.area / 100 - px * 1.1)) + "px"; // depth layer: free placement
    overlay.appendChild(el);
    activeText++;
    if (idx >= 0 && jitter === undefined) for (let k = 0; k < span; k++) lanes[idx + k] = { start: now, v: 1e9, w: 0 };
    const start = () => {
      const w = el.offsetWidth || px * 2;
      const T = settings.dur;
      const v = (stageW + w) / T;
      if (idx >= 0 && jitter === undefined) for (let k = 0; k < span; k++) lanes[idx + k] = { start: performance.now(), v, w };
      el.animate(
        [{ transform: "translateX(" + stageW + "px)" }, { transform: "translateX(" + (-w) + "px)" }],
        { duration: T * 1000, easing: "linear", fill: "forwards" }
      ).onfinish = () => { el.remove(); activeText--; pump(); };
    };
    waitImages(el, start);
  }

  const FIXED_DUR_MS = 3000; // ue/shita are fixed for 3 seconds on niconico
  function placeFixed(pos, h, now) {
    const isUe = pos === "ue";
    let list = (isUe ? activeUe : activeShita).filter(a => a.until > now);
    if (isUe) activeUe = list; else activeShita = list;
    const hits = (y) => list.find(a => a.top < y + h + 2 && a.bottom > y - 2);
    let y, a;
    if (isUe) {
      y = 4;
      while ((a = hits(y))) y = Math.max(y + 1, a.bottom + 2);
      if (y + h > stageH * 0.55) { // top half fully packed -> wrap (nico: overlap the oldest)
        const oldest = list.reduce((m, b) => (!m || b.until < m.until) ? b : m, null);
        y = oldest ? oldest.top : 4;
      }
    } else {
      y = stageH - h - 4;
      while ((a = hits(y))) y = Math.min(y - 1, a.top - h - 2);
      if (y < stageH * 0.45) {
        const oldest = list.reduce((m, b) => (!m || b.until < m.until) ? b : m, null);
        y = oldest ? oldest.top : stageH - h - 4;
      }
    }
    const rec = { top: y, bottom: y + h, until: now + FIXED_DUR_MS };
    list.push(rec);
    return rec;
  }

  function launchFixed(item, now) {
    const el = makeTextEl(item);
    const px = fontPx(item);
    el.style.visibility = "hidden";
    el.style.top = "0px";
    front.appendChild(el);
    activeText++;
    const h = el.offsetHeight || Math.ceil(px * 1.08);
    const rec = placeFixed(item.pos, h, now);
    el.style.top = Math.round(rec.top) + "px";
    const isUe = item.pos === "ue";
    const drop = () => { if (isUe) activeUe = activeUe.filter(r => r !== rec); else activeShita = activeShita.filter(r => r !== rec); };
    waitImages(el, () => {
      const w = el.offsetWidth;
      if (w > stageW * 0.96) { const sc = stageW * 0.96 / w; el.style.transform = "scale(" + sc + ")"; el.style.transformOrigin = "50% 50%"; }
      el.style.left = Math.round((stageW - w) / 2) + "px";
      el.style.visibility = "visible";
      const anim = el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.92 }, { opacity: 0 }], { duration: FIXED_DUR_MS, fill: "forwards" });
      anim.onfinish = () => { drop(); el.remove(); activeText--; pump(); };
    });
  }

  function waitImages(el, cb) {
    const imgs = Array.from(el.querySelectorAll("img")).filter(i => !i.complete);
    if (!imgs.length) { cb(); return; }
    let left = imgs.length, done = false;
    const fin = () => { if (!done && --left <= 0) { done = true; cb(); } };
    imgs.forEach(i => { i.addEventListener("load", fin); i.addEventListener("error", fin); });
    setTimeout(() => { if (!done) { done = true; cb(); } }, 400);
  }

  // ---------- falling emotes (2D circle physics, zero deps) ----------
  const MAX_EMOTES_PER_MSG = 4;
  const MAX_PILE = 24;      // oldest landed items fade out beyond this (keeps the stream visible)
  const FADE_MS = 900;
  const REST = 0.28;        // restitution
  let falling = 0;
  let fallQueueEnd = 0;
  const recentX = [];
  const bodies = [];
  let physRAF = 0, lastT = 0;

  function maxFalling() { return settings.physics === "on" ? 50 : 36; }

  function spawnFalling(em) {
    if (!settings.enabled || settings.emoteMode !== "fall") return;
    if (falling >= maxFalling()) return;
    const now = performance.now();
    const delay = Math.max(0, fallQueueEnd - now);
    if (delay > 2500) return; // too far behind: drop it without pushing the queue further back
    fallQueueEnd = Math.max(fallQueueEnd, now) + 110;
    setTimeout(() => dropEmote(em), delay);
    falling++;
  }

  function pickX(size) {
    for (let tries = 0; tries < 8; tries++) {
      const x = Math.random() * Math.max(1, stageW - size);
      if (!recentX.some(r => Math.abs(r - x) < size * 0.9)) { recentX.push(x); if (recentX.length > 5) recentX.shift(); return x; }
    }
    const x = Math.random() * Math.max(1, stageW - size);
    recentX.push(x); if (recentX.length > 5) recentX.shift();
    return x;
  }

  function makeEmoteEl(em, size) {
    const el = document.createElement("div");
    el.className = "fe";
    el.style.width = el.style.height = size + "px";
    const img = document.createElement("img");
    img.src = "https://files.kick.com/emotes/" + em.id + "/fullsize";
    img.alt = em.name;
    img.onerror = () => { const fb = document.createElement("div"); fb.className = "fb"; fb.textContent = em.name; img.replaceWith(fb); };
    el.appendChild(img);
    return el;
  }

  function dropEmote(em) {
    if (!settings.enabled) { falling--; return; }
    const size = settings.emoteSize * unit() * (0.9 + Math.random() * 0.2);
    const el = makeEmoteEl(em, size);
    fx.appendChild(el);
    if (settings.physics === "on") {
      addBody({ el: el, kind: "emote", x: pickX(size) + size / 2, y: -size * 0.55, vx: (Math.random() - 0.5) * 170 * unit(), vy: Math.random() * 140,
                w: (Math.random() - 0.5) * 260, rot: (Math.random() - 0.5) * 40, r: size * 0.42, hw: size / 2, hh: size / 2, gm: settings.emoteSpeed });
      return;
    }
    // physics OFF: simple keyframe fall with sway
    const x = pickX(size);
    const T = (4200 / settings.emoteSpeed) * (0.9 + Math.random() * 0.2);
    const sway = size * (0.15 + Math.random() * 0.3), phase = Math.random() * Math.PI * 2, cycles = 1.2 + Math.random() * 0.8;
    const tilt = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 10);
    const y0 = -size, y1 = stageH + size * 0.2, frames = [], N = 24;
    for (let i = 0; i <= N; i++) {
      const p = i / N;
      const y = y0 + (y1 - y0) * p * p * 0.55 + (y1 - y0) * p * 0.45;
      const dx = Math.sin(phase + p * cycles * Math.PI * 2) * sway;
      const rot = Math.sin(phase + p * cycles * Math.PI * 2) * tilt;
      const op = p < 0.78 ? 1 : Math.max(0, 1 - (p - 0.78) / 0.22);
      frames.push({ transform: "translate(" + (x + dx) + "px," + y + "px) rotate(" + rot + "deg)", opacity: op, offset: p });
    }
    el.animate(frames, { duration: T, easing: "linear", fill: "forwards" }).onfinish = () => { el.remove(); falling--; };
  }

  // 落っこちコメント: a short text comment that drops, bounces and piles like the nico "エモーション" falling text
  function dropText(item) {
    const el = makeTextEl(item);
    el.style.visibility = "hidden";
    el.style.zIndex = "250";
    front.appendChild(el);
    waitImages(el, () => {
      const w = el.offsetWidth || 40, h = el.offsetHeight || 30;
      el.style.visibility = "visible";
      const r = Math.max(h * 0.58, w * 0.36);
      addBody({ el: el, kind: "text", x: r + Math.random() * Math.max(1, stageW - 2 * r), y: -h, vx: (Math.random() - 0.5) * 140 * unit(), vy: Math.random() * 100,
                w: (Math.random() - 0.5) * 300, rot: (Math.random() - 0.5) * 50, r: r, hw: w / 2, hh: h / 2, gm: 1 });
    });
  }

  function addBody(b) {
    b.born = performance.now(); b.landAt = 0; b.sleep = false; b.rest = 0; b.touch = false;
    bodies.push(b);
    renderBody(b, b.born);
    if (!physRAF) { lastT = performance.now(); physRAF = requestAnimationFrame(physStep); }
  }

  function removeBody(b) {
    const i = bodies.indexOf(b);
    if (i >= 0) bodies.splice(i, 1);
    b.el.remove();
    if (b.kind === "emote") falling--;
    wakePile();
  }

  function wakePile() {
    for (const b of bodies) { b.sleep = false; b.rest = 0; }
  }

  function renderBody(b, now) {
    let p = 0;
    if (b.landAt) p = Math.min(1, Math.max(0, (now - (b.landAt + settings.pile * 1000 - FADE_MS)) / FADE_MS));
    const sc = 1 - 0.35 * p;
    b.el.style.transform = "translate(" + (b.x - b.hw) + "px," + (b.y - b.hh) + "px) rotate(" + b.rot + "deg) scale(" + sc + ")";
    b.el.style.opacity = String((b.kind === "text" && false) ? 1 : 1 - p);
  }

  function physStep(t) {
    physRAF = 0;
    const dt = Math.min(0.034, Math.max(0.001, (t - lastT) / 1000));
    lastT = t;
    const now = performance.now();
    const SUB = 3, h = dt / SUB;
    const G = Math.max(900, stageH * 2.6);
    const n = bodies.length;
    for (let s = 0; s < SUB; s++) {
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        if (b.sleep) continue;
        b.touch = false;
        b.vy += G * b.gm * h;
        b.x += b.vx * h; b.y += b.vy * h; b.rot += b.w * h;
        b.w *= (1 - 0.8 * h);
        if (b.x - b.r < 0) { b.x = b.r; if (b.vx < 0) b.vx = -b.vx * REST; }
        if (b.x + b.r > stageW) { b.x = stageW - b.r; if (b.vx > 0) b.vx = -b.vx * REST; }
        if (b.y + b.r > stageH) {
          b.y = stageH - b.r;
          if (b.vy > 0) b.vy = -b.vy * REST;
          if (Math.abs(b.vy) < G * h * 3) b.vy = 0;
          b.vx *= (1 - 3 * h);
          b.w += (b.vx / b.r * 57.3 - b.w) * Math.min(1, 10 * h);
          b.touch = true;
          if (!b.landAt) b.landAt = now;
        }
      }
      for (let i = 0; i < n; i++) {
        const a = bodies[i];
        for (let j = i + 1; j < n; j++) {
          const c = bodies[j];
          if (a.sleep && c.sleep) continue;
          let dx = c.x - a.x, dy = c.y - a.y;
          const md = a.r + c.r;
          const d2 = dx * dx + dy * dy;
          if (d2 >= md * md) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) { dx = 1; dy = 0; d = 1; }
          const nx = dx / d, ny = dy / d, pen = md - d;
          const ia = a.sleep ? 0 : 1 / (a.r * a.r), ic = c.sleep ? 0 : 1 / (c.r * c.r), tot = ia + ic;
          if (tot === 0) continue;
          a.x -= nx * pen * ia / tot * 0.9; a.y -= ny * pen * ia / tot * 0.9;
          c.x += nx * pen * ic / tot * 0.9; c.y += ny * pen * ic / tot * 0.9;
          const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
          if (rv < 0) {
            const j2 = -(1 + REST) * rv / tot;
            a.vx -= j2 * ia * nx; a.vy -= j2 * ia * ny;
            c.vx += j2 * ic * nx; c.vy += j2 * ic * ny;
            if (-rv > 90) { a.sleep = false; c.sleep = false; }
          }
          const tx = -ny, ty = nx, vt = (c.vx - a.vx) * tx + (c.vy - a.vy) * ty, f = vt * 0.12 / tot;
          a.vx += f * ia * tx; a.vy += f * ia * ty; c.vx -= f * ic * tx; c.vy -= f * ic * ty;
          a.touch = true; c.touch = true;
          if (!a.landAt && (c.landAt || c.sleep)) a.landAt = now;
          if (!c.landAt && (a.landAt || a.sleep)) c.landAt = now;
        }
      }
    }
    // sleeping, lifetime, pile cap, render
    const pileMs = settings.pile * 1000;
    let landed = 0, oldest = null;
    for (let i = bodies.length - 1; i >= 0; i--) {
      const b = bodies[i];
      if (!b.sleep) {
        if (b.touch && b.vx * b.vx + b.vy * b.vy < 400) { b.rest += dt; if (b.rest > 0.35) { b.sleep = true; b.vx = b.vy = b.w = 0; } }
        else b.rest = 0;
      }
      if ((b.landAt && now - b.landAt > pileMs) || now - b.born > 45000) { removeBody(b); continue; }
      if (b.landAt && now - b.landAt < pileMs - FADE_MS) { landed++; if (!oldest || b.landAt < oldest.landAt) oldest = b; }
    }
    if (landed > MAX_PILE && oldest) oldest.landAt = Math.min(oldest.landAt, now - pileMs + FADE_MS);
    for (const b of bodies) renderBody(b, now);
    if (bodies.length) physRAF = requestAnimationFrame(physStep);
  }

  function clearDanmaku() {
    if (!overlay) return; // nothing drawn yet
    overlay.innerHTML = ""; if (front) front.innerHTML = ""; fx.innerHTML = ""; activeText = 0; falling = 0; queue.length = 0; bodies.length = 0; measureEl = null;
    lanes = lanes.map(() => null); activeUe = []; activeShita = [];
  }

  // ---------- comment log ----------
  let count = 0;
  function addLog(text, user, tier) { count++; msgCount++; }

    // Kick tier from sender.identity.badges (+ badges_v2 "level")
  // 4 = broadcaster/moderator/staff, 3 = vip/og/founder/big gifter/veteran sub/high level,
  // 2 = regular sub/small gifter/verified/mid level, 1 = free
  function tierInfo(sender) {
    const idn = (sender && sender.identity) || {};
    const b1 = idn.badges || [], b2 = idn.badges_v2 || [];
    const has = (t) => b1.some(b => String(b.type || "").toLowerCase() === t) || b2.some(b => String(b.name || "").toLowerCase() === t);
    const cnt = (t) => { const b = b1.find(x => String(x.type || "").toLowerCase() === t) || b2.find(x => String(x.name || "").toLowerCase() === t); return b ? (Number(b.count) || 0) : 0; };
    const lvB = b2.find(b => String(b.name || "").toLowerCase() === "level");
    const level = lvB && lvB.metadata ? (Number(lvB.metadata.level) || 0) : 0;
    const info = { tier: 1, role: null, level, label: "" };
    if (has("broadcaster")) { info.tier = 4; info.role = "broadcaster"; }
    else if (has("moderator")) { info.tier = 4; info.role = "moderator"; }
    else if (has("staff")) { info.tier = 4; info.role = "staff"; }
    else if (has("vip") || has("og") || has("founder") || cnt("sub_gifter") >= 5 || cnt("subscriber") >= 6 || level >= 60) info.tier = 3;
    else if (has("subscriber") || has("sub_gifter") || has("verified") || level >= 40) info.tier = 2;
    const sub = cnt("subscriber");
    info.label = info.tier === 4 ? (info.role === "broadcaster" ? "配信者" : info.role === "moderator" ? "モデ" : "スタッフ")
      : info.tier === 3 ? (has("founder") ? "T3 創設" : has("vip") ? "T3 VIP" : sub >= 6 ? "T3 サブ" + sub + "ヶ月" : level >= 60 ? "T3 Lv" + level : "T3")
      : info.tier === 2 ? (sub ? "T2 サブ" + sub + "ヶ月" : level >= 40 ? "T2 Lv" + level : "T2")
      : "";
    return info;
  }

  // tier-gated auto styling
  function tierStyle(item, plain, ti) {
    const len = Array.from(plain).length;
    const r = Math.random();
    if (ti.tier === 4) {
      item.pos = "ue";
      if (ti.role === "broadcaster") { item.color = NICO_COLORS.yellow; item.size = "big"; item.mul = SIZE_MUL.big; item.bold = true; }
      else if (ti.role === "moderator") { item.color = NICO_COLORS.cyan; item.mul = 1.15; }
      else { item.color = NICO_COLORS.red; item.mul = 1.15; }
      return;
    }
    if (ti.tier === 3) {
      // full nico Premium privileges
      if (r < 0.40) {
        item.size = "big"; item.mul = SIZE_MUL.big; item.bold = true;
        item.color = pickC(VIVID); item.layer = Math.random() < 0.4 ? "back" : "front";
      } else if (r < 0.60 && len <= 16) {
        item.pos = "shita"; item.size = Math.random() < 0.7 ? "big" : "medium"; item.mul = SIZE_MUL[item.size]; item.bold = item.size === "big";
        item.color = pickC(["#00F0FF", "#00F0FF", "#FFE800", "#FFFFFF", "#FF66B2"]);
      } else if (r < 0.70 && len <= 16) {
        item.pos = "ue"; item.size = Math.random() < 0.5 ? "big" : "medium"; item.mul = SIZE_MUL[item.size]; item.bold = item.size === "big";
        item.color = pickC(["#FFE800", "#FF1F1F", "#FFFFFF", "#2EE62E"]);
      } else if (r < 0.85) {
        item.color = pickC(VIVID); item.mul = 1.1;
      }
      return; // otherwise white medium
    }
    if (ti.tier === 2) {
      // partial privileges
      if (r < 0.22) { item.color = pickC(VIVID); }
      else if (r < 0.28 && len <= 16) { item.pos = "shita"; item.color = pickC(["#00F0FF", "#FFE800", "#FFFFFF"]); }
      else if (r < 0.33) { item.mul = 1.2; }
      else if (r < 0.36) { item.size = "big"; item.mul = SIZE_MUL.big; item.bold = true; item.color = pickC(VIVID); }
      else if (r < 0.44) { item.size = "small"; item.mul = SIZE_MUL.small; item.layer = "back"; }
      return;
    }
    // tier 1: 一般会員 feel — white medium, occasional small, nothing special
    if (r < 0.10) { item.size = "small"; item.mul = SIZE_MUL.small; item.layer = "back"; }
  }

  const ROLE_STYLE = {
    broadcaster: { pos: "ue", color: NICO_COLORS.yellow },
    moderator:   { pos: "ue", color: NICO_COLORS.cyan },
    staff:       { pos: "ue", color: NICO_COLORS.red }
  };

  const HYPE_RE = /^(草|[wｗ]{2,}|[8８]{3,}|[kｋ]{2,}|きた|キタ|うぽつ|ナイス|はい|わこつ|初見|おめ|GJ|gj|！+|!+|ぬるぽ|ｗ)/;
  const recent = new Map();
  const VIVID = ["#FFE800", "#FF1F1F", "#A45CFF", "#00F0FF", "#2EE62E", "#FF66B2", "#FF9900"];
  const pickC = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function decorateDepth(item, cmd, plain) {
    const now = Date.now();
    const arr = (recent.get(plain) || []).filter(t => now - t < 2500);
    arr.push(now); recent.set(plain, arr);
    if (recent.size > 200) recent.clear();
    const rep = arr.length >= 3;
    let mul = cmd.sizeSet ? SIZE_MUL[cmd.size] : 1;
    let layer = cmd.layer || "mid";
    if (!cmd.layer && !cmd.sizeSet && settings.hype && !settings.autoNico) {
      const r = Math.random();
      if (HYPE_RE.test(plain) || rep) {
        if (r < 0.4 || (rep && r < 0.7)) { mul = 1.7 + Math.random() * 0.8; layer = "back"; }
        else if (r < 0.6) { mul = 0.7; layer = "back"; }
        else { mul = 1.0 + Math.random() * 0.2; layer = "front"; }
      } else {
        if (r < 0.10) { mul = 0.72; layer = "back"; }
        else if (r < 0.17) { mul = 1.45; layer = "front"; }
        else if (r < 0.35) layer = "back";
        else if (r > 0.85) layer = "front";
        if (mul === 1) mul = 0.94 + Math.random() * 0.14;
      }
    }
    if (mul >= 1.5) item.bold = true;
    item.mul = mul; item.layer = layer;
    item.free = false;
  }

  // 自動ニコ生コマンド演出: give plain Kick chat the classic nico mix
  // (~68% white medium naka, ~10% small, ~12% big colored naka, ~5% colored shita, ~5% colored ue)
  function autoStyle(item, plain) {
    // v3 classic nico live mix: ~58% white medium, ~12% white small, ~14% big vivid, ~8% ue/shita, ~8% medium/small colored
    const len = Array.from(plain).length;
    const hype = HYPE_RE.test(plain) || /[!！]$/.test(plain) || len <= 3;
    const NV = ["#00F0FF", "#FF1F1F", "#2EE62E", "#FFE800", "#A45CFF", "#FF9900"];
    let pBig = hype ? 0.17 : 0.13, pFix = hype ? 0.09 : 0.07, pCol = 0.08, pSmW = 0.12;
    if (len > 14) pFix = 0;
    if (len > 22) pBig = 0.05;
    const r = Math.random();
    let c = 0;
    if (r < (c += pBig)) {
      item.size = "big"; item.mul = SIZE_MUL.big; item.bold = true; item.color = pickC(NV);
    } else if (r < (c += pFix)) {
      item.pos = Math.random() < 0.5 ? "ue" : "shita";
      item.size = Math.random() < 0.55 ? "big" : "medium"; item.mul = SIZE_MUL[item.size]; item.bold = item.size === "big";
      item.color = pickC(["#00F0FF", "#FFE800", "#FF1F1F", "#2EE62E", "#00F0FF", "#FFE800"]);
    } else if (r < (c += pCol)) {
      if (Math.random() < 0.3) { item.pos = "shita"; item.size = "small"; item.mul = SIZE_MUL.small; item.color = pickC(["#FF1F1F", "#FF1F1F", "#00F0FF"]); }
      else if (Math.random() < 0.5) { item.size = "small"; item.mul = SIZE_MUL.small; item.color = pickC(NV); }
      else { item.size = "medium"; item.mul = 1; item.color = pickC(NV); }
    } else if (r < (c += pSmW)) {
      item.size = "small"; item.mul = SIZE_MUL.small; item.color = null;
    } else {
      item.size = "medium"; item.mul = 1; item.color = null;
    }
    item.layer = null;
  }

  // comments containing a user keyword (e.g. "www, 草") drop and pile like emotes
  function hasFallWord(text) {
    const lower = text.toLowerCase();
    return settings.fallWords.toLowerCase().split(/[\s,、]+/).some(word => word && lower.includes(word));
  }

  function onChat(text, user, sender) {
    if (typeof text !== "string") return;
    text = text.replace(/\s+/g, " ").trim();
    if (!text) return;
    const ti = tierInfo(sender);
    addLog(text, user, ti);

    const cmd = parseCommands(text);
    let body = cmd.text;
    let emotes = [];
    if (settings.emoteMode !== "scroll") {
      const ex = extractEmotes(body);
      emotes = ex.emotes; body = ex.rest;
    }
    if (settings.emoteMode === "fall") emotes.slice(0, MAX_EMOTES_PER_MSG).forEach(spawnFalling);

    if (!body && settings.emoteMode !== "scroll") return; // pure-emote message: no empty text lane
    if (!body && !emotes.length) return;

    const plain = body.replace(EMOTE_RE, "").replace(/\s+/g, " ").trim() || body;
    const item = { raw: body, text: plain, pos: cmd.pos || "naka", size: cmd.size, color: cmd.color, font: cmd.font, mul: null, layer: null, free: false, bold: false };
    if (settings.emoteMode === "scroll") item.text = body;
    const manual = !!(cmd.pos || cmd.color || cmd.sizeSet || cmd.layer || cmd.font);
    let roleApplied = false;
    if (!cmd.pos && !cmd.color && settings.roleColor) {
      const role = ti.role;
      if (role) { item.pos = ROLE_STYLE[role].pos; item.color = ROLE_STYLE[role].color; roleApplied = true; }
    }
    if (hasFallWord(plain) && settings.enabled && plain.length <= 8 && settings.physics === "on") {
      item.mul = 1; item.layer = "mid"; item.pos = "naka";
      dropText(item); return;
    }
    if (!manual && settings.autoNico && settings.tierGate) {
      tierStyle(item, plain, ti);        // explicit commands always win; style follows Kick tier
    } else if (!manual && !roleApplied && settings.autoNico) {
      autoStyle(item, plain);            // tier gating OFF: random auto-styling for everyone
    } else if (item.pos === "naka") {
      decorateDepth(item, cmd, plain);
    } else if (cmd.sizeSet) {
      item.mul = SIZE_MUL[cmd.size]; if (cmd.size === "big") item.bold = true;
    }
    item.prio = ti.tier >= 2 || item.pos !== "naka" || item.size === "big" || (item.mul != null && item.mul >= 1.5) || !!(item.color && String(item.color).toLowerCase() !== "#ffffff");
    enqueueText(item);
  }

  // a message from the history API (live polling and VOD replay)
  function showHistoryMessage(m) {
    if (!m.type || m.type === "message" || m.type === "reply") onChat(m.content, m.sender && m.sender.username, m.sender);
  }

  // ---------- connection ----------
  let conn = { gen: 0, ws: null, pollTimer: null, wsTimeout: null };
  let current = { channel: "", roomid: null, channelid: null };
  const seen = new Set();

  function setStatus(text, cls) { connState = { text: text, mode: cls === "ok" ? (text.indexOf("WebSocket") >= 0 ? "websocket" : "polling") : (cls || "info") }; }

  function stopConn() {
    conn.gen++;
    if (conn.ws) { try { conn.ws.onclose = null; conn.ws.close(); } catch (e) {} conn.ws = null; }
    clearTimeout(conn.wsTimeout);
    clearInterval(conn.pollTimer); conn.pollTimer = null;
  }

  async function fetchJSON(url, opt) {
    const r = await fetch(url, opt);
    if (!r.ok) throw new Error("HTTP " + r.status + " " + url);
    return r.json();
  }

  async function resolveChannel(channel) {
    const d = await fetchJSON("https://kick.com/api/v2/channels/" + encodeURIComponent(channel), { headers: { Accept: "application/json" } });
    return { roomid: d.chatroom && d.chatroom.id, channelid: d.id };
  }

  async function load(channel, roomid, channelid) {
    stopConn();
    const gen = conn.gen;
    channel = (channel || "").trim().toLowerCase().replace(/^@/, "");
    if (!channel && !roomid) { setStatus("channel を指定してください", "err"); return; }
    const preset = null;
    if (preset) { roomid = roomid || preset.roomid; channelid = channelid || preset.channelid; }
    current = { channel, roomid: roomid ? +roomid : null, channelid: channelid ? +channelid : null };
    count = 0; clearDanmaku(); seen.clear();
    setStatus("接続中…", "warn");

    if (channel && (!current.roomid || !current.channelid)) {
      try {
        const info = await resolveChannel(channel);
        if (gen !== conn.gen) return;
        current.roomid = current.roomid || info.roomid;
        current.channelid = current.channelid || info.channelid;
          } catch (e) { /* ignore */ }
    }
    if (gen !== conn.gen) return;
    connectWS(gen);
  }

  async function connectWS(gen) {
    if (!current.roomid) { startPolling(gen, "roomid 不明"); return; }
    let opened = false, gotSub = false;
    const fail = (why) => { if (!gotSub) fallback(gen, why); };
    try {
      const tokRes = await fetchJSON("https://web.kick.com/api/v1/realtime/auth/connection", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", "x-app-platform": "web" },
        body: JSON.stringify({ client_id: "knd-" + Math.random().toString(36).slice(2) })
      });
      if (gen !== conn.gen) return;
      const token = tokRes && tokRes.data && tokRes.data.token;
      const ws = new WebSocket("wss://realtime.us-east-1.platform.kick.com/connection/websocket");
      conn.ws = ws;
      conn.wsTimeout = setTimeout(() => { if (!gotSub && gen === conn.gen) { try { ws.close(); } catch (e) {} fail("WS timeout"); } }, 6000);
      ws.onopen = () => {
        opened = true;
        ws.send(JSON.stringify({ id: 1, connect: { token: token, name: "js" } }));
        ws.send(JSON.stringify({ id: 2, subscribe: { channel: "chatrooms." + current.roomid + ".v2" } }));
      };
      ws.onmessage = (ev) => {
        if (gen !== conn.gen) return;
        String(ev.data).split("\n").forEach(line => {
          if (!line.trim()) return;
          let m; try { m = JSON.parse(line); } catch (e) { return; }
          if (m && Object.keys(m).length === 0) { ws.send("{}"); return; }
          if (m.id === 2) {
            if (m.subscribe) { gotSub = true; clearTimeout(conn.wsTimeout); setStatus("接続済み (WebSocket)", "ok"); }
            else if (m.error) fail("WS subscribe error");
          }
          if (m.error && m.id === 1) fail("WS connect error");
          const pub = m.push && m.push.pub;
          if (pub && pub.data && pub.data.event === "App\\Events\\ChatMessageEvent") {
            let d = pub.data.data; if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return; } }
            if (d && d.content !== undefined) { seen.add(d.id); onChat(d.content, d.sender && d.sender.username, d.sender); }
          }
        });
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        if (gen !== conn.gen) return;
        if (gotSub) { setStatus("WS切断・再接続中…", "warn"); setTimeout(() => { if (gen === conn.gen) connectWS(gen); }, 3000); }
        else fail(opened ? "WS closed" : "WS blocked");
      };
    } catch (e) {
      if (gen === conn.gen) fallback(gen, "token取得失敗");
    }
  }

  function fallback(gen, why) {
    if (gen !== conn.gen || conn.pollTimer) return;
    clearTimeout(conn.wsTimeout);
    if (conn.ws) { try { conn.ws.onclose = null; conn.ws.close(); } catch (e) {} conn.ws = null; }
    startPolling(gen, why);
  }

  async function startPolling(gen, why) {
    if (!current.channelid && current.channel) {
      try { const info = await resolveChannel(current.channel); current.channelid = info.channelid; } catch (e) {}
    }
    if (gen !== conn.gen) return;
    if (!current.channelid) { setStatus("エラー: channel 不明 (" + why + ")", "err"); return; }
    let first = true, fails = 0;
    const tick = async () => {
      if (gen !== conn.gen) return;
      try {
        const d = await fetchJSON("https://web.kick.com/api/v1/chat/" + current.channelid + "/history", { headers: { Accept: "application/json" } });
        if (gen !== conn.gen) return;
        fails = 0;
        const msgs = ((d.data && d.data.messages) || []).slice().reverse();
        const fresh = msgs.filter(m => !seen.has(m.id));
        fresh.forEach(m => seen.add(m.id));
        if (seen.size > 3000) { const arr = Array.from(seen); seen.clear(); arr.slice(-1000).forEach(x => seen.add(x)); }
        const show = first ? fresh.slice(-5) : fresh;
        first = false;
        show.forEach(showHistoryMessage);
        setStatus("接続済み (ポーリング)", "ok");
      } catch (e) {
        fails++;
        if (fails >= 2) setStatus("エラー: コメント取得失敗", "err");
      }
    };
    await tick();
    if (gen !== conn.gen) return;
    conn.pollTimer = setInterval(tick, 1500);
  }

  // Rich test: varied-size layered text + ue/shita + 15 bouncing/piling emotes
  const E = ["3467766:yokoyamamidoriankoku23", "5747923:collectiblesseemsgood", "4773808:yokoyamamidori87", "5747869:collectiblesFeelsGladMan", "6488376:hashimotokun7814", "6490310:hashimotokun7838"];
  const em = (i) => "[emote:" + E[i % E.length].replace(":", ":") + "]";
  const B = (type, count) => ({ type, count });
  const LV = (n) => ({ name: "level", metadata: { level: n } });
  const FREE = { identity: { badges: [], badges_v2: [] } };
  const FREE_LV = { identity: { badges: [], badges_v2: [LV(31)] } };
  const SUB2 = { identity: { badges: [B("subscriber", 2)], badges_v2: [LV(44)] } };
  const SUB12 = { identity: { badges: [B("subscriber", 12)], badges_v2: [LV(58)] } };
  const VIP = { identity: { badges: [B("vip")], badges_v2: [] } };
  const GIFTER = { identity: { badges: [B("sub_gifter", 10)], badges_v2: [] } };
  const FOUNDER = { identity: { badges: [B("founder")], badges_v2: [] } };
  const MOD = { identity: { badges: [B("moderator")], badges_v2: [] } };
  const HOST = { identity: { badges: [B("broadcaster")], badges_v2: [] } };
  // [text, user, sender]
  const TEST = [
    ["88888888", "free_taro", FREE], ["草", "free_jiro", FREE_LV], ["トゥットゥルー♪", "sub2_hana", SUB2],
    [em(0) + em(1) + em(2), "free_emote", FREE], ["きたああああ", "vip_kenta", VIP], ["今日も来ました", "free_sabu", FREE],
    ["TS先輩もコメしてください", "sub12_senpai", SUB12], ["うぽつ", "gifter_dai", GIFTER],
    [em(3) + em(4) + em(5), "free_emote2", FREE], ["ちーっす", "founder_san", FOUNDER], ["こんにちは", "mod_kun", MOD],
    ["small ちいさいコメント", "test", null], ["久しぶりすぎw", "sub2_mika", SUB2], ["わこつ", "free_wako", FREE],
    ["NERでTSけないわーwwww", "vip_yuki", VIP], ["がんばれー", "free_ouen", FREE],
    [em(1) + em(0) + em(4), "sub12_emo", SUB12], ["今日の配信楽しみ", "host_ner", HOST], ["はい", "free_hai", FREE],
    ["888888", "sub12_888", SUB12], ["ワロタ", "gifter_w", GIFTER], ["いつも見てます", "free_itsumo", FREE],
    [em(2) + em(5) + em(3), "free_emote3", FREE], ["キターーー！", "sub12_kita", SUB12], ["おおおおおお", "sub2_ooo", SUB2],
    ["wwwwwwwwwwww", "free_www", FREE_LV], ["初見です", "vip_shoken", VIP],
    [em(4) + em(2) + em(0), "free_emote4", FREE], ["わこつ", "free_wako2", FREE], ["大草原", "founder_kusa", FOUNDER],
    ["がんばれー", "mod_ganbare", MOD], ["(　ﾟдﾟ)", "free_kao", FREE]
  ];


  // ======================= Extension bootstrap =======================
  const NON_CHANNEL = new Set(["", "browse", "categories", "following", "dashboard", "settings", "transactions",
    "subscriptions", "search", "video", "videos", "clips", "about", "help", "privacy", "terms", "dmca", "community-guidelines",
    "partner", "download", "jobs", "press"]);

  function slugFromPath() {
    const parts = location.pathname.split("/").filter(Boolean);
    if (!parts.length) return null;
    const s = decodeURIComponent(parts[0]).toLowerCase();
    if (NON_CHANNEL.has(s)) return null;
    if (!/^[a-z0-9_-]{2,40}$/.test(s)) return null;
    return s;
  }

  // ---- overlay attach ----
  let root = null, host = null, videoMisses = 0;
  function ensureRoot() {
    if (root && root.isConnected) return root;
    root = document.createElement("div");
    root.id = "knd-root";
    const bg = document.createElement("canvas");
    bg.className = "knd-vb-bg";
    overlay = document.createElement("div");
    const person = document.createElement("canvas");
    person.className = "knd-person";
    fx = document.createElement("div");
    front = document.createElement("div");
    stage = root;
    root.appendChild(bg);
    root.appendChild(overlay);
    root.appendChild(person);
    root.appendChild(fx);
    root.appendChild(front);
    measureEl = null;
    applySettings();
    return root;
  }

  function findVideo() {
    const vids = Array.from(document.querySelectorAll("video")).filter(v => v.offsetWidth > 200 && v.offsetHeight > 100);
    vids.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight);
    return vids[0] || null;
  }

  function wantOverlay() { return !!(current.channel && (settings.enabled || settings.portrait)); }

  function syncPortrait(video) {
    if (!globalThis.KndPortrait) return;
    KndPortrait.sync({
      enabled: !!(settings.portrait && video && root && root.isConnected),
      video: video || null,
      root: root,
      bg: settings.vbBg,
      dim: settings.vbDim,
      blur: settings.vbBlur,
      customUrl: customBgUrl,
      smoothSkin: settings.smoothSkin,
      brightenSkin: settings.brightenSkin
    });
  }

  function detachOverlay() {
    syncPortrait(null);
    if (root && root.parentNode) root.parentNode.removeChild(root);
  }

  function attachOverlay() {
    if (!wantOverlay()) { detachOverlay(); return; }
    const video = findVideo();
    if (!video) { videoMisses++; return; }
    videoMisses = 0;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    let target;
    if (fsEl && fsEl !== document.documentElement) {
      target = fsEl.contains(video) && fsEl.tagName !== "VIDEO" ? fsEl : (video.parentElement || fsEl);
    } else {
      target = video.parentElement;
    }
    if (!target) return;
    ensureRoot();
    const cs = getComputedStyle(target);
    if (cs.position === "static") target.style.position = "relative";
    if (root.parentNode !== target) target.appendChild(root);
    host = target;
    // position root exactly over the video box within the target
    const tr = target.getBoundingClientRect(), vr = video.getBoundingClientRect();
    root.style.left = (vr.left - tr.left - target.clientLeft + target.scrollLeft) + "px";
    root.style.top = (vr.top - tr.top - target.clientTop + target.scrollTop) + "px";
    root.style.width = vr.width + "px";
    root.style.height = vr.height + "px";
    layoutLanes();
    syncPortrait(video);
  }

  // ---- channel lifecycle ----
  // a channel page plays the live chat; a VOD page (/<channel>/videos/<id>) replays its recorded chat (vod.js)
  let activeSlug = null, activeVodId = null;
  function syncRoute() {
    const slug = slugFromPath();
    const vodId = slug ? KndVod.vodIdFromPath(location.pathname) : null;
    if (slug === activeSlug && vodId === activeVodId) return;
    activeSlug = slug; activeVodId = vodId;
    KndVod.stop();
    if (!slug) {
      stopConn();
      current = { channel: "", roomid: null, channelid: null };
      detachOverlay();
      setStatus("チャンネルページではありません", "info");
      return;
    }
    if (vodId) startVod(slug, vodId);
    else load(slug, null, null);
    attachOverlay();
  }

  function startVod(slug, vodId) {
    stopConn();
    current = { channel: slug, roomid: null, channelid: null };
    clearDanmaku();
    KndVod.start({ slug, vodId, getVideo: findVideo, onMessage: showHistoryMessage, onStatus: setStatus });
  }

  function hookHistory() {
    for (const m of ["pushState", "replaceState"]) {
      const orig = history[m];
      history[m] = function () { const r = orig.apply(this, arguments); setTimeout(syncRoute, 0); return r; };
    }
    window.addEventListener("popstate", () => setTimeout(syncRoute, 0));
  }

  function runTest() {
    if (!settings.enabled) return;
    if (!root || !root.isConnected) attachOverlay();
    TEST.forEach(([t, u, sd], i) => setTimeout(() => onChat(t, u, sd), i * 150));
  }

  function applyStored(obj) {
    const wasEnabled = settings.enabled;
    for (const k of Object.keys(DEFAULTS)) if (obj && obj[k] !== undefined) settings[k] = obj[k];
    normalizeSettings();
    if (!settings.enabled && wasEnabled) clearDanmaku();
    applySettings();
    attachOverlay();
  }

  function applyLocal(obj) {
    if (obj && obj.vbCustomImage !== undefined) customBgUrl = obj.vbCustomImage || "";
    attachOverlay();
  }

  function start() {
    hookHistory();
    const boot2 = () => {
      syncRoute();
      setInterval(() => { syncRoute(); attachOverlay(); }, 1000);
    };
    try {
      chrome.storage.sync.get(DEFAULTS, (obj) => {
        if (chrome.runtime && chrome.runtime.lastError) { /* use defaults */ }
        applyStored(obj || {});
        chrome.storage.local.get({ vbCustomImage: "" }, (loc) => {
          customBgUrl = (loc && loc.vbCustomImage) || "";
          boot2();
        });
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local") {
          if (changes.vbCustomImage) applyLocal({ vbCustomImage: changes.vbCustomImage.newValue || "" });
          return;
        }
        if (area !== "sync") return;
        const upd = {};
        for (const k of Object.keys(changes)) upd[k] = changes[k].newValue;
        // reset: removed keys fall back to defaults
        for (const k of Object.keys(changes)) if (changes[k].newValue === undefined) upd[k] = DEFAULTS[k];
        applyStored(upd);
      });
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || !msg.type) return;
        if (msg.type === "TEST_BURST") { runTest(); sendResponse({ ok: true, channel: activeSlug }); }
        else if (msg.type === "GET_STATUS") {
          sendResponse({
            channel: activeSlug, status: connState.text, mode: connState.mode, messages: msgCount,
            overlay: !!(root && root.isConnected), enabled: settings.enabled,
            portrait: settings.portrait, vbBg: settings.vbBg,
            portraitStatus: globalThis.KndPortrait ? KndPortrait.getStatus() : null,
            roomid: current.roomid, channelid: current.channelid
          });
        }
        return true;
      });
    } catch (e) {
      boot2();
    }
    document.addEventListener("fullscreenchange", () => setTimeout(() => { attachOverlay(); layoutLanes(); }, 60));
    document.addEventListener("webkitfullscreenchange", () => setTimeout(() => { attachOverlay(); layoutLanes(); }, 60));
    window.addEventListener("resize", () => attachOverlay());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();

})();
