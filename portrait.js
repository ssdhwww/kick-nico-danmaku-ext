// Local person segmentation + virtual background compositor.
// Runs only while Portrait Mode is ON. All MediaPipe JS/WASM/model files are
// bundled with the extension (no CDN). Isolated-world content scripts may use WASM.
(function () {
  "use strict";

  const SEG_MAX_W = 640;
  // The model's per-pixel person confidence jitters from frame to frame, so the cutout
  // flickers. Average it over recent frames before using it as the cutout's opacity.
  const KEEP = 0.6; // share of earlier frames in the average: higher is steadier but trails motion
  // beauty: skin is blurred by up to this share of the picture width and brightened by up to 25%
  const SMOOTH_MAX = 2 / 640;
  const BRIGHTEN_MAX = 0.25;
  const api = {
    running: false,
    ready: false,
    error: "",
    frames: 0
  };

  let segmenter = null;
  let starting = null;
  let video = null;
  let root = null;
  let bgCanvas = null;
  let personCanvas = null;
  let work = null;
  let workCtx = null;
  let personMask = null; // masks: { canvas, ctx, average } (see updateMask)
  let skinMask = null;
  let beauty = null;     // the frame with softened, brightened skin
  let beautyCtx = null;
  let painted = null;   // background settings last painted: { bg, dim, blur, url, w, h }
  let paintCount = 0;   // a newer paint makes an older, still-loading one give up
  let lastTs = -1;
  let opts = { enabled: false, bg: "original", dim: 0.18, blur: 0, customUrl: "", smoothSkin: 0, brightenSkin: 0 };

  function extUrl(path) {
    return chrome.runtime.getURL(path);
  }

  async function createSegmenter() {
    if (!globalThis.KndVision || !KndVision.ImageSegmenter) throw new Error("MediaPipe bundle missing");
    if (typeof self.ModuleFactory !== "function") throw new Error("ModuleFactory not set");
    // Chrome supports WASM SIMD; the matching loader is injected as a content script.
    const fileset = {
      wasmLoaderPath: "",
      wasmBinaryPath: extUrl("vendor/mediapipe/wasm/vision_wasm_internal.wasm")
    };
    const modelResp = await fetch(extUrl("vendor/mediapipe/selfie_multiclass_256x256.tflite"));
    if (!modelResp.ok) throw new Error("model fetch failed");
    const model = new Uint8Array(await modelResp.arrayBuffer());
    const factory = self.ModuleFactory;
    // multiclass model masks: 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 others
    const base = { runningMode: "VIDEO", outputCategoryMask: false, outputConfidenceMasks: true };
    try {
      return await KndVision.ImageSegmenter.createFromOptions(fileset, Object.assign({}, base, {
        baseOptions: { modelAssetBuffer: model.slice(), delegate: "GPU" }
      }));
    } catch (e) {
      // createFromOptions clears ModuleFactory; restore it so the CPU fallback can boot WASM again.
      self.ModuleFactory = factory;
      return await KndVision.ImageSegmenter.createFromOptions(fileset, Object.assign({}, base, {
        baseOptions: { modelAssetBuffer: model.slice(), delegate: "CPU" }
      }));
    }
  }

  function ensureWork() {
    if (!work) {
      work = document.createElement("canvas");
      workCtx = work.getContext("2d", { willReadFrequently: true });
    }
    if (!personMask) {
      personMask = newMask();
      skinMask = newMask();
      beauty = document.createElement("canvas");
      beautyCtx = beauty.getContext("2d");
    }
  }

  function newMask() {
    const canvas = document.createElement("canvas");
    return { canvas, ctx: canvas.getContext("2d", { willReadFrequently: true }), average: null };
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("background image failed"));
      img.src = url;
    });
  }

  function drawCover(ctx, img, w, h) {
    const ir = img.naturalWidth / img.naturalHeight;
    const cr = w / h;
    let dw, dh, dx, dy;
    if (ir > cr) {
      dh = h; dw = h * ir; dx = (w - dw) / 2; dy = 0;
    } else {
      dw = w; dh = w / ir; dx = 0; dy = (h - dh) / 2;
    }
    ctx.drawImage(img, dx, dy, dw, dh);
  }

  // a canvas whose opacity is the per-pixel confidence (0..1), averaged over recent frames
  function updateMask(mask, values, w, h) {
    if (mask.canvas.width !== w || mask.canvas.height !== h || !mask.average) {
      mask.canvas.width = w; mask.canvas.height = h;
      mask.average = Float32Array.from(values);
    }
    const img = mask.ctx.createImageData(w, h);
    for (let i = 0, p = 0; i < values.length; i++, p += 4) {
      mask.average[i] = mask.average[i] * KEEP + values[i] * (1 - KEEP);
      img.data[p] = 255; img.data[p + 1] = 255; img.data[p + 2] = 255; img.data[p + 3] = mask.average[i] * 255;
    }
    mask.ctx.putImageData(img, 0, 0);
    return mask.canvas;
  }

  // Softens and brightens skin only (the model's body-skin and face-skin masks),
  // so eyes, hair and clothes stay sharp. Drawn over the frame at x, y, w × h, at
  // that full size: only the mask comes from the small segmentation picture.
  function drawBeauty(ctx, masks, x, y, w, h) {
    const mw = masks[0].width, mh = masks[0].height;
    const bodySkin = masks[2].getAsFloat32Array(), faceSkin = masks[3].getAsFloat32Array();
    const skin = updateMask(skinMask, faceSkin.map((v, i) => Math.min(1, v + bodySkin[i])), mw, mh);
    const bw = Math.round(w), bh = Math.round(h);
    sizeCanvas(beauty, bw, bh);
    beautyCtx.globalCompositeOperation = "source-over";
    beautyCtx.clearRect(0, 0, bw, bh);
    beautyCtx.filter = "blur(" + bw * SMOOTH_MAX * opts.smoothSkin + "px) brightness(" + (1 + BRIGHTEN_MAX * opts.brightenSkin) +
      ") saturate(" + (1 - 0.3 * BRIGHTEN_MAX * opts.brightenSkin) + ")";
    beautyCtx.drawImage(video, 0, 0, bw, bh);
    beautyCtx.filter = "none";
    beautyCtx.globalCompositeOperation = "destination-in";
    beautyCtx.drawImage(skin, 0, 0, bw, bh);
    ctx.drawImage(beauty, x, y);
  }

  function sizeCanvas(c, w, h) {
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  function backgroundChanged(w, h) {
    const url = opts.bg === "custom" ? opts.customUrl : "";
    return !painted || painted.bg !== opts.bg || painted.dim !== opts.dim || painted.blur !== opts.blur ||
      painted.url !== url || painted.w !== w || painted.h !== h;
  }

  // repaints only when the background settings or the player size change
  async function paintBackground(dw, dh) {
    if (!bgCanvas) return;
    painted = { bg: opts.bg, dim: opts.dim, blur: opts.blur, url: opts.bg === "custom" ? opts.customUrl : "", w: dw, h: dh };
    const myPaint = ++paintCount;
    const useVirtual = opts.bg === "ner" || opts.bg === "custom";
    bgCanvas.style.display = useVirtual ? "" : "none";
    if (!useVirtual) { bgCanvas.getContext("2d").clearRect(0, 0, bgCanvas.width, bgCanvas.height); return; }
    let img = null;
    try {
      if (opts.bg === "ner") img = await loadImage(extUrl("assets/ner_keion_room_bg_final_16x9.jpg"));
      else if (painted.url) img = await loadImage(painted.url);
    } catch (e) {
      api.error = "背景画像を読み込めません";
    }
    if (myPaint !== paintCount) return;
    sizeCanvas(bgCanvas, dw, dh);
    const ctx = bgCanvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = "none";
    ctx.clearRect(0, 0, dw, dh);
    if (img) {
      const blur = Math.max(0, +opts.blur || 0);
      if (blur > 0) {
        ctx.filter = "blur(" + blur + "px)";
        ctx.save();
        ctx.translate(dw / 2, dh / 2);
        ctx.scale(1.04, 1.04);
        ctx.translate(-dw / 2, -dh / 2);
        drawCover(ctx, img, dw, dh);
        ctx.restore();
        ctx.filter = "none";
      } else {
        drawCover(ctx, img, dw, dh);
      }
    } else {
      ctx.fillStyle = "#111";
      ctx.fillRect(0, 0, dw, dh);
    }
    const dim = Math.max(0, Math.min(0.7, +opts.dim || 0));
    if (dim > 0) {
      ctx.fillStyle = "rgba(0,0,0," + dim + ")";
      ctx.fillRect(0, 0, dw, dh);
    }
  }

  // The <video> letterboxes its picture inside its box (object-fit: contain), e.g. in
  // fullscreen on a 16:10 screen. Draw the person at that same picture rectangle.
  function compositePerson(result, dw, dh) {
    const masks = result.confidenceMasks;
    if (!personCanvas || !video || !masks || masks.length < 4) return;
    const mask = updateMask(personMask, masks[0].getAsFloat32Array().map(v => 1 - v), masks[0].width, masks[0].height); // person = not background
    const ratio = window.devicePixelRatio || 1;
    const cw = Math.round(dw * ratio), ch = Math.round(dh * ratio);
    sizeCanvas(personCanvas, cw, ch);
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.min(cw / vw, ch / vh);
    const pw = vw * scale, ph = vh * scale;
    const px = (cw - pw) / 2, py = (ch - ph) / 2;
    const ctx = personCanvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(video, px, py, pw, ph);
    if (opts.smoothSkin > 0 || opts.brightenSkin > 0) drawBeauty(ctx, masks, px, py, pw, ph);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, px, py, pw, ph);
    ctx.globalCompositeOperation = "source-over";
    personCanvas.style.display = "";
  }

  // One segmentation per new video frame. Each (re)start begins a new loop number, so a
  // callback left over from an old loop (or an old <video> Kick replaced) just ends.
  let loop = 0;
  function startLoop() {
    loop++;
    schedule(loop);
  }

  function schedule(id) {
    if (api.running && video) video.requestVideoFrameCallback(() => onFrame(id));
  }

  function onFrame(id) {
    if (!api.running || id !== loop) return;
    try { tick(); } catch (e) {
      api.error = e && e.name === "SecurityError"
        ? "映像をキャンバスにコピーできません (CORS)"
        : String(e && e.message || e);
    }
    schedule(id);
  }

  function tick() {
    if (!video || !personCanvas || !root || !root.isConnected) return;
    if (video.readyState < 2 || !video.videoWidth) return;
    const dw = Math.max(1, Math.round(root.clientWidth));
    const dh = Math.max(1, Math.round(root.clientHeight));
    if (backgroundChanged(dw, dh)) paintBackground(dw, dh);

    if (!segmenter) return;
    ensureWork();
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.min(1, SEG_MAX_W / vw);
    const sw = Math.max(2, Math.round(vw * scale));
    const sh = Math.max(2, Math.round(vh * scale));
    sizeCanvas(work, sw, sh);
    workCtx.drawImage(video, 0, 0, sw, sh);
    // Probe that the frame is readable; Kick live uses MediaSourceHandle and is same-origin.
    workCtx.getImageData(0, 0, 1, 1);

    let ts = performance.now();
    if (ts <= lastTs) ts = lastTs + 1;
    lastTs = ts;
    const result = segmenter.segmentForVideo(work, ts);
    try {
      compositePerson(result, dw, dh);
      api.frames++;
      api.ready = true;
      api.error = "";
    } finally {
      if (result && result.close) result.close();
    }
  }

  async function start() {
    if (starting) return starting;
    starting = (async () => {
      api.error = "";
      api.ready = false;
      if (!segmenter) segmenter = await createSegmenter();
      if (!opts.enabled || !video) return; // turned off while the model was loading
      api.running = true;
      lastTs = -1;
      startLoop();
    })().catch((e) => {
      api.running = false;
      api.error = String(e && e.message || e);
    }).finally(() => { starting = null; });
    return starting;
  }

  function hideCanvases() {
    if (bgCanvas) {
      bgCanvas.style.removeProperty("display");
      const c = bgCanvas.getContext("2d");
      if (c) c.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
    }
    if (personCanvas) {
      personCanvas.style.removeProperty("display");
      const c = personCanvas.getContext("2d");
      if (c) c.clearRect(0, 0, personCanvas.width, personCanvas.height);
    }
  }

  function stop() {
    api.running = false;
    hideCanvases();
    // Keep the segmenter alive after the first successful init. MediaPipe consumes
    // ModuleFactory on create, and MV3 content scripts cannot eval the loader again.
    // The frame loop is stopped above, so disabled mode has no per-frame CPU/GPU work.
    video = null;
    api.ready = false;
    api.frames = 0;
    lastTs = -1;
    painted = null;
    if (personMask) personMask.average = skinMask.average = null;
    paintCount++;
  }

  function bind(nextRoot) {
    root = nextRoot || null;
    bgCanvas = root ? root.querySelector("canvas.knd-vb-bg") : null;
    personCanvas = root ? root.querySelector("canvas.knd-person") : null;
  }

  api.sync = function (next) {
    opts = Object.assign(opts, next || {});
    bind(opts.root);
    const oldVideo = video;
    video = opts.video || null;
    if (!opts.enabled || !video || !root) {
      if (api.running || segmenter) stop();
      else hideCanvases();
      if (root) root.classList.remove("knd-portrait");
      return;
    }
    root.classList.add("knd-portrait");
    if (bgCanvas) { bgCanvas.style.pointerEvents = "none"; bgCanvas.style.removeProperty("display"); }
    if (personCanvas) { personCanvas.style.pointerEvents = "none"; personCanvas.style.removeProperty("display"); }
    if (!api.running) start();
    else if (video !== oldVideo) startLoop(); // Kick replaced the <video>: follow the new one
  };

  api.stop = stop;
  api.getStatus = function () {
    return { running: api.running, ready: api.ready, error: api.error, frames: api.frames, bg: opts.bg };
  };

  globalThis.KndPortrait = api;
})();
