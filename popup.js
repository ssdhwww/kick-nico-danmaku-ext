// Kick ニコ生風弾幕 - popup logic (no inline scripts; MV3 CSP safe)
(function () {
  "use strict";
  const DEFAULTS = {
    enabled: true, style: "classic", font: "gothic", area: 100, outline: "nico", size: 1, dur: 4, opacity: 1, max: 50,
    emoteMode: "fall", emoteSize: 68, emoteSpeed: 1, physics: "on", pile: 8, fallWords: "", hype: true,
    autoNico: true, tierGate: true, roleColor: true,
    portrait: false, vbBg: "original", vbDim: 0.18, vbBlur: 0, smoothSkin: 0, brightenSkin: 0
  };
  // presets set only the look (and tier gating); keywords and emote settings stay as the user set them
  const STYLE_PRESETS = {
    classic:  { font: "gothic", area: 100, outline: "nico", size: 1,    dur: 4, opacity: 1,    max: 50,  tierGate: true },
    readable: { font: "gothic", area: 75,  outline: "nico", size: 1.05, dur: 5, opacity: 0.75, max: 40,  tierGate: true },
    clip:     { font: "gothic", area: 100, outline: "nico", size: 1,    dur: 5, opacity: 1,    max: 140, tierGate: false }
  };
  // one-tap beauty: a natural amount of skin smoothing and brightening. Moving either slider
  // away from it clears the one-tap box.
  const BEAUTY_ON = { smoothSkin: 0.5, brightenSkin: 0.5 };
  const BEAUTY_OFF = { smoothSkin: 0, brightenSkin: 0 };
  const CHECKS = ["enabled", "tierGate", "autoNico", "roleColor", "hype"];
  const SELECTS = ["font", "area", "outline", "emoteMode", "physics"];
  const RANGES = ["size", "dur", "opacity", "max", "emoteSize", "emoteSpeed", "pile", "vbDim", "vbBlur", "smoothSkin", "brightenSkin"];
  const $ = (id) => document.getElementById(id);
  let cur = Object.assign({}, DEFAULTS);

  function fmt(k, v) {
    if (k === "size" || k === "opacity") return Math.round(v * 100) + "%";
    if (k === "dur" || k === "pile") return v + "秒";
    if (k === "emoteSize") return v + "px";
    if (k === "emoteSpeed") return "×" + v;
    if (k === "vbDim" || k === "smoothSkin" || k === "brightenSkin") return Math.round(v * 100) + "%";
    if (k === "vbBlur") return v + "px";
    return String(v);
  }

  function render() {
    CHECKS.forEach(k => { $(k).checked = cur[k] !== false; });
    $("portrait").checked = cur.portrait === true;
    $("beauty").checked = cur.smoothSkin === BEAUTY_ON.smoothSkin && cur.brightenSkin === BEAUTY_ON.brightenSkin;
    SELECTS.forEach(k => { $(k).value = String(cur[k]); });
    RANGES.forEach(k => { $(k).value = cur[k]; $("v_" + k).textContent = fmt(k, +cur[k]); });
    $("fallWords").value = cur.fallWords;
    document.querySelectorAll("button.stylepreset").forEach(b => b.classList.toggle("active", b.dataset.style === cur.style));
    document.querySelectorAll("button.bgpreset").forEach(b => b.classList.toggle("active", b.dataset.bg === (cur.vbBg === "ner" ? "sample" : cur.vbBg)));
    $("portraitBox").hidden = cur.portrait !== true;
  }

  function save(patch) {
    Object.assign(cur, patch);
    chrome.storage.sync.set(patch);
  }

  CHECKS.forEach(k => $(k).addEventListener("change", e => save({ [k]: e.target.checked })));
  $("portrait").addEventListener("change", e => { save({ portrait: e.target.checked }); render(); });
  $("beauty").addEventListener("change", e => { save(e.target.checked ? BEAUTY_ON : BEAUTY_OFF); render(); });
  document.querySelectorAll("button.bgpreset").forEach(b => b.addEventListener("click", () => {
    save({ vbBg: b.dataset.bg });
    render();
  }));
  $("vbFile").addEventListener("change", e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { flash("画像は4MB以下にしてください"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      chrome.storage.local.set({ vbCustomImage: String(reader.result || "") }, () => {
        save({ vbBg: "custom", portrait: true });
        render();
        flash("カスタム背景を保存しました");
      });
    };
    reader.readAsDataURL(file);
  });
  SELECTS.forEach(k => $(k).addEventListener("change", e => { const v = k === "area" ? +e.target.value : e.target.value; save({ [k]: v, style: "" }); render(); }));
  $("fallWords").addEventListener("input", e => save({ fallWords: e.target.value }));
  RANGES.forEach(k => $(k).addEventListener("input", e => { save({ [k]: +e.target.value, style: "" }); render(); }));
  document.querySelectorAll("button.stylepreset").forEach(b => b.addEventListener("click", () => {
    save(Object.assign({}, STYLE_PRESETS[b.dataset.style], { style: b.dataset.style }));
    render();
  }));
  $("btnReset").addEventListener("click", () => {
    chrome.storage.sync.clear(() => {
      chrome.storage.local.remove("vbCustomImage", () => {
        chrome.storage.sync.set(DEFAULTS, () => { cur = Object.assign({}, DEFAULTS); render(); flash("初期設定に戻しました"); });
      });
    });
  });

  function withTab(cb) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => cb(tabs && tabs[0]));
  }
  $("btnTest").addEventListener("click", () => {
    withTab(tab => {
      if (!tab) return;
      chrome.tabs.sendMessage(tab.id, { type: "TEST_BURST" }, (res) => {
        if (chrome.runtime.lastError || !res) flash("kick.com のチャンネルページで実行してください");
        else if (!res.channel) flash("チャンネルページではありません");
        else flash("テスト演出を再生しました");
      });
    });
  });
  function flash(t) { $("msg").textContent = t; }

  function refreshStatus() {
    withTab(tab => {
      if (!tab || !/^https:\/\/kick\.com\//.test(tab.url || "")) {
        $("stChannel").textContent = "-"; $("stConn").textContent = "kick.com 以外のページ"; $("stConn").className = "badge"; return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "GET_STATUS" }, (res) => {
        if (chrome.runtime.lastError || !res) {
          $("stChannel").textContent = "-"; $("stConn").textContent = "未接続（ページを再読み込み）"; $("stConn").className = "badge warn"; return;
        }
        $("stChannel").textContent = res.channel ? "@" + res.channel : "チャンネルページではありません";
        const portraitBit = res.portrait ? (res.portraitStatus && res.portraitStatus.error ? " / 人像エラー" : " / 人像ON") : "";
        $("stConn").textContent = (res.enabled ? res.status : "弾幕 OFF") + portraitBit;
        $("stConn").className = "badge" + (res.portraitStatus && res.portraitStatus.error ? " err" : res.enabled && res.mode === "websocket" ? " ok" : res.enabled && res.mode === "polling" ? " ok" : res.mode === "err" ? " err" : "");
        $("stCount").textContent = res.messages;
      });
    });
  }

  try { $("ver").textContent = "v" + chrome.runtime.getManifest().version; } catch (e) {}
  chrome.storage.sync.get(DEFAULTS, (obj) => { cur = Object.assign({}, DEFAULTS, obj || {}); render(); });
  refreshStatus();
  setInterval(refreshStatus, 1500);
})();
