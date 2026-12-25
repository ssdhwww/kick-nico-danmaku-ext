// Local person segmentation + virtual background compositor.
// Runs only while Portrait Mode is ON. All MediaPipe JS/WASM/model files are
// bundled with the extension (no CDN). Isolated-world content scripts may use WASM.
(function () {
  "use strict";

  const SEG_MAX_W = 640;
  const api = {
    running: false,
    ready: false,
    error: "",
    frames: 0
  };

  let segmenter = null;
  let starting = null;
  let raf = 0;
  let video = null;
  let root = null;
  let bgCanvas = null;
  let personCanvas = null;
  let work = null;
  let workCtx = null;
  let maskCanvas = null;
  let maskCtx = null;
  let bgImage = null;
  let bgKey = "";
  let lastTs = -1;
  let lastVideoTime = -1;
  let usingRvfc = false;
  let opts = { enabled: false, bg: "original", dim: 0.18, blur: 0, customUrl: "" };

  function extUrl(path) {
    return chrome.runtime.getURL(path);
  }

  async function ensureWasmFactory() {
    if (typeof self.ModuleFactory === "function") return;
    throw new Error("ModuleFactory not set");
  }

  async function createSegmenter() {
    if (!globalThis.KndVision || !KndVision.ImageSegmenter) {
      throw new Error("MediaPipe bundle missing");
    }
    await ensureWasmFactory();
    // Chrome supports WASM SIMD; the matching loader is injected as a content script.
    const fileset = {
      wasmLoaderPath: "",
      wasmBinaryPath: extUrl("vendor/mediapipe/wasm/vision_wasm_internal.wasm")
    };
    const modelResp = await fetch(extUrl("vendor/mediapipe/selfie_segmenter.tflite"));
    if (!modelResp.ok) throw new Error("model fetch failed");
    const model = new Uint8Array(await modelResp.arrayBuffer());
    const factory = self.ModuleFactory;
    const base = {
      runningMode: "VIDEO",
      outputCategoryMask: true,
      outputConfidenceMasks: true
    };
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
    if (!maskCanvas) {
      maskCanvas = document.createElement("canvas");
      maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
    }
  }

  function loadBgImage(key, url) {
    if (bgKey === key && bgImage && bgImage.complete) return Promise.resolve(bgImage);
    bgKey = key;
    bgImage = new Image();
    bgImage.decoding = "async";
    return new Promise((resolve, reject) => {
      bgImage.onload = () => resolve(bgImage);
      bgImage.onerror = () => reject(new Error("background image failed"));
      bgImage.src = url;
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

  function personMaskIndex(result) {
    const masks = result.confidenceMasks;
    if (!masks || !masks.length) return 0;
    if (masks.length === 1) return 0;
    // Pick the channel whose center is stronger than the corners (typical selfie framing).
    let best = 0, bestScore = -1e9;
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      const data = m.getAsFloat32Array();
      const w = m.width, h = m.height;
      const sample = (x, y) => data[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
      const cx = (w / 2) | 0, cy = (h / 2) | 0;
      const center = (sample(cx, cy) + sample(cx, (h * 0.4) | 0) + sample(cx, (h * 0.62) | 0)) / 3;
      const corner = (sample(2, 2) + sample(w - 3, 2) + sample(2, h - 3) + sample(w - 3, h - 3)) / 4;
      const score = center - corner;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  function maskToAlpha(result) {
    ensureWork();
    let w, h, alpha;
    if (result.confidenceMasks && result.confidenceMasks.length) {
      const mask = result.confidenceMasks[personMaskIndex(result)];
      const src = mask.getAsFloat32Array();
      w = mask.width; h = mask.height;
      alpha = new Uint8ClampedArray(w * h);
      for (let i = 0; i < src.length; i++) {
        const v = src[i];
        alpha[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
      }
    } else if (result.categoryMask) {
      const mask = result.categoryMask;
      const src = mask.getAsUint8Array();
      w = mask.width; h = mask.height;
      alpha = new Uint8ClampedArray(w * h);
      // Selfie category 0 is background; any non-zero label is treated as person.
      for (let i = 0; i < src.length; i++) alpha[i] = src[i] ? 255 : 0;
    } else {
      return null;
    }
    if (maskCanvas.width !== w || maskCanvas.height !== h) {
      maskCanvas.width = w; maskCanvas.height = h;
    }
    const img = maskCtx.createImageData(w, h);
    for (let i = 0, p = 0; i < alpha.length; i++, p += 4) {
      img.data[p] = 255; img.data[p + 1] = 255; img.data[p + 2] = 255; img.data[p + 3] = alpha[i];
    }
    maskCtx.putImageData(img, 0, 0);
    return maskCanvas;
  }

  function sizeCanvas(c, w, h) {
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  async function paintBackground(dw, dh) {
    if (!bgCanvas) return;
    const useVirtual = opts.bg === "ner" || opts.bg === "custom";
    bgCanvas.style.display = useVirtual ? "" : "none";
    if (!useVirtual) return;
    sizeCanvas(bgCanvas, dw, dh);
    const ctx = bgCanvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = "none";
    ctx.clearRect(0, 0, dw, dh);
    let img = null;
    try {
      if (opts.bg === "ner") img = await loadBgImage("ner", extUrl("assets/ner_keion_room_bg_final_16x9.jpg"));
      else if (opts.bg === "custom" && opts.customUrl) img = await loadBgImage("custom:" + opts.customUrl.slice(0, 64), opts.customUrl);
    } catch (e) {
      api.error = "背景画像を読み込めません";
    }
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

  function compositePerson(result, vw, vh) {
    if (!personCanvas || !video) return;
    const mask = maskToAlpha(result);
    if (!mask) return;
    sizeCanvas(personCanvas, vw, vh);
    const ctx = personCanvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, vw, vh);
    ctx.drawImage(video, 0, 0, vw, vh);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0, vw, vh);
    ctx.globalCompositeOperation = "source-over";
    personCanvas.style.display = "";
  }

  function schedule() {
    if (!api.running) return;
    if (video && typeof video.requestVideoFrameCallback === "function") {
      usingRvfc = true;
      video.requestVideoFrameCallback(onFrame);
    } else {
      usingRvfc = false;
      raf = requestAnimationFrame(onFrame);
    }
  }

  function onFrame() {
    raf = 0;
    if (!api.running) return;
    try { tick(); } catch (e) {
      api.error = e && e.name === "SecurityError"
        ? "映像をキャンバスにコピーできません (CORS)"
        : String(e && e.message || e);
    }
    schedule();
  }

  function tick() {
    if (!video || !personCanvas || !root || !root.isConnected) return;
    if (video.readyState < 2 || !video.videoWidth) return;
    const now = performance.now();
    if (!usingRvfc && video.currentTime === lastVideoTime && api.frames > 0) return;
    lastVideoTime = video.currentTime;

    const vw = video.videoWidth, vh = video.videoHeight;
    const dw = Math.max(1, Math.round(root.clientWidth) || vw);
    const dh = Math.max(1, Math.round(root.clientHeight) || vh);
    paintBackground(dw, dh);

    if (!segmenter) return;
    ensureWork();
    const scale = Math.min(1, SEG_MAX_W / vw);
    const sw = Math.max(2, Math.round(vw * scale));
    const sh = Math.max(2, Math.round(vh * scale));
    sizeCanvas(work, sw, sh);
    workCtx.drawImage(video, 0, 0, sw, sh);
    // Probe that the frame is readable; Kick live uses MediaSourceHandle and is same-origin.
    workCtx.getImageData(0, 0, 1, 1);

    let ts = now;
    if (ts <= lastTs) ts = lastTs + 1;
    lastTs = ts;
    const result = segmenter.segmentForVideo(work, ts);
    try {
      compositePerson(result, vw, vh);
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
      api.running = true;
      lastTs = -1;
      lastVideoTime = -1;
      schedule();
    })().catch((e) => {
      api.running = false;
      api.error = String(e && e.message || e);
      stopLoopOnly();
    }).finally(() => { starting = null; });
    return starting;
  }

  function stopLoopOnly() {
    api.running = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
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
    stopLoopOnly();
    hideCanvases();
    // Keep the segmenter alive after the first successful init. MediaPipe consumes
    // ModuleFactory on create, and MV3 content scripts cannot eval the loader again.
    // The frame loop is stopped above, so disabled mode has no per-frame CPU/GPU work.
    video = null;
    api.ready = false;
    api.frames = 0;
    lastTs = -1;
    bgImage = null;
    bgKey = "";
  }

  function bind(nextRoot) {
    root = nextRoot || null;
    bgCanvas = root ? root.querySelector("canvas.knd-vb-bg") : null;
    personCanvas = root ? root.querySelector("canvas.knd-person") : null;
  }

  api.sync = function (next) {
    opts = Object.assign(opts, next || {});
    bind(opts.root);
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
  };

  api.stop = stop;
  api.getStatus = function () {
    return { running: api.running, ready: api.ready, error: api.error, frames: api.frames, bg: opts.bg };
  };

  globalThis.KndPortrait = api;
})();
