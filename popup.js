// Kick ニコ生風弾幕 - popup logic (no inline scripts; MV3 CSP safe)
(function () {
  "use strict";
  const DEFAULTS = {
    enabled: true, style: "classic", font: "gothic", area: 100, outline: "nico", size: 1, dur: 4, opacity: 1, max: 50,
    emoteMode: "fall", emoteSize: 68, emoteSpeed: 1, physics: "on", pile: 8, fallWords: "", hype: true,
    autoNico: true, tierGate: true, roleColor: true
  };
  // every preset sets ALL preset-controlled keys (shipped defaults + overrides), so switching presets fully restores them
  const PRESET_KEYS = ["font", "area", "outline", "size", "dur", "opacity", "max", "emoteMode", "emoteSize", "emoteSpeed",
    "physics", "pile", "fallWords", "hype", "autoNico", "tierGate", "roleColor"];
  const PRESET_BASE = {};
  PRESET_KEYS.forEach(k => { PRESET_BASE[k] = DEFAULTS[k]; });
  const preset = (over) => Object.assign({}, PRESET_BASE, over);
  const STYLE_PRESETS = {
    classic:  preset({}),
    readable: preset({ area: 75, size: 1.05, dur: 5, opacity: 0.75, max: 40 }),
    // clip-render settings: dur 5, max 140, tierGate off (fallWords "" and the rest are the shipped defaults)
    clip:     preset({ dur: 5, max: 140, tierGate: false })
  };
  const CHECKS = ["enabled", "tierGate", "autoNico", "roleColor", "hype"];
  const SELECTS = ["font", "area", "outline", "emoteMode", "physics"];
  const RANGES = ["size", "dur", "opacity", "max", "emoteSize", "emoteSpeed", "pile"];
  const $ = (id) => document.getElementById(id);
  let cur = Object.assign({}, DEFAULTS);

  function fmt(k, v) {
    if (k === "size" || k === "opacity") return Math.round(v * 100) + "%";
    if (k === "dur" || k === "pile") return v + "秒";
    if (k === "emoteSize") return v + "px";
    if (k === "emoteSpeed") return "×" + v;
    return String(v);
  }

  function render() {
    CHECKS.forEach(k => { $(k).checked = cur[k] !== false; });
    SELECTS.forEach(k => { $(k).value = String(cur[k]); });
    RANGES.forEach(k => { $(k).value = cur[k]; $("v_" + k).textContent = fmt(k, +cur[k]); });
    $("fallWords").value = cur.fallWords;
    document.querySelectorAll("button.stylepreset").forEach(b => b.classList.toggle("active", b.dataset.style === cur.style));
  }

  function save(patch) {
    Object.assign(cur, patch);
    chrome.storage.sync.set(patch);
  }

  CHECKS.forEach(k => $(k).addEventListener("change", e => save({ [k]: e.target.checked })));
  SELECTS.forEach(k => $(k).addEventListener("change", e => { const v = k === "area" ? +e.target.value : e.target.value; save({ [k]: v, style: "" }); render(); }));
  $("fallWords").addEventListener("input", e => save({ fallWords: e.target.value }));
  RANGES.forEach(k => $(k).addEventListener("input", e => { save({ [k]: +e.target.value, style: "" }); render(); }));
  document.querySelectorAll("button.stylepreset").forEach(b => b.addEventListener("click", () => {
    save(Object.assign({}, STYLE_PRESETS[b.dataset.style], { style: b.dataset.style }));
    render();
  }));
  $("btnReset").addEventListener("click", () => {
    chrome.storage.sync.clear(() => {
      chrome.storage.sync.set(DEFAULTS, () => { cur = Object.assign({}, DEFAULTS); render(); flash("初期設定に戻しました"); });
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
        $("stConn").textContent = res.enabled ? res.status : "弾幕 OFF";
        $("stConn").className = "badge" + (res.enabled && res.mode === "websocket" ? " ok" : res.enabled && res.mode === "polling" ? " ok" : res.mode === "err" ? " err" : "");
        $("stCount").textContent = res.messages;
      });
    });
  }

  try { $("ver").textContent = "v" + chrome.runtime.getManifest().version; } catch (e) {}
  chrome.storage.sync.get(DEFAULTS, (obj) => { cur = Object.assign({}, DEFAULTS, obj || {}); render(); });
  refreshStatus();
  setInterval(refreshStatus, 1500);
})();
