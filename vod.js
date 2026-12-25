// Kick VOD chat replay: shows a recorded stream's chat in step with the video.
//
// The history API returns up to 25 messages older than a cursor (a time in
// microseconds), newest first, plus the cursor of the next older page. Paging
// back by cursor gets every message. (Its start_time= parameter groups messages
// into 5-second buckets and drops some when chat is busy, so it is not used.)
(function () {
  "use strict";

  const LOAD_AHEAD_MS = 30000; // keep this much chat loaded ahead of the playhead
  const SEEK_MS = 3000;        // the playhead moved more than this in one tick: a seek
  const OVERLAP_MS = 2000;     // created_at has whole seconds only, so loads overlap a little
  const RETRY_MS = 3000;
  const TICK_MS = 250;
  const MAX_PAGES = 40;        // per load: 40 pages × 25 messages

  let vod = null; // the replay in progress

  function vodIdFromPath(pathname) {
    const parts = pathname.split("/").filter(Boolean);
    return parts[1] === "videos" && parts[2] ? parts[2] : null;
  }

  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // the channel id and the stream's start time (ms) of this VOD, or null
  async function findVod(slug, vodId) {
    const channelUrl = "https://kick.com/api/v2/channels/" + encodeURIComponent(slug);
    const list = await getJSON(channelUrl + "/videos");
    const hit = list.find(s => s.video && s.video.uuid === vodId);
    if (hit) return { channelId: hit.channel_id, startMs: Date.parse(hit.start_time.replace(" ", "T") + "Z") };
    // that list holds only the latest streams; for older ones read the page's own video data
    const pageData = [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map(s => s.textContent).find(t => t.includes("/videos/" + vodId));
    const uploadDate = pageData && (pageData.match(/"uploadDate"\s*:\s*"([^"]+)"/) || [])[1];
    if (!uploadDate) return null;
    const channel = await getJSON(channelUrl);
    return { channelId: channel.id, startMs: Date.parse(uploadDate) };
  }

  // messages sent after fromMs, up to toMs, oldest first: [{ time, message }]
  async function loadMessages(channelId, fromMs, toMs) {
    const found = [];
    let cursor = Math.round(toMs * 1000);
    for (let page = 0; page < MAX_PAGES; page++) {
      const d = await getJSON("https://web.kick.com/api/v1/chat/" + channelId + "/history?cursor=" + cursor);
      const messages = (d.data && d.data.messages) || [];
      let done = !messages.length || !d.data.cursor;
      for (const message of messages) {
        const time = Date.parse(message.created_at);
        if (time > fromMs && time <= toMs) found.push({ time, message });
        else if (time <= fromMs) done = true;
      }
      if (done) break;
      cursor = d.data.cursor;
    }
    return found.sort((a, b) => a.time - b.time);
  }

  function stop() {
    if (vod) clearInterval(vod.timer);
    vod = null;
  }

  // getVideo() returns the page's <video>; onMessage(message) runs when the video
  // reaches a message; onStatus(text, kind) reports progress like the live chat does.
  async function start({ slug, vodId, getVideo, onMessage, onStatus }) {
    stop();
    const me = { timer: 0 };
    vod = me;
    onStatus("録画コメント読み込み中…", "warn");
    let found = null;
    try { found = await findVod(slug, vodId); } catch (e) { /* reported below */ }
    if (vod !== me) return;
    if (!found) { onStatus("この録画のコメントは取得できません", "err"); return; }
    Object.assign(me, found, {
      queue: [],          // loaded messages not shown yet, oldest first
      shown: new Set(),   // ids queued since the last seek, so overlapping loads add nothing twice
      loadedTo: 0,        // chat is loaded up to this time
      playhead: -Infinity,
      round: 0,           // goes up on every seek, so a load started before it is thrown away
      loading: false
    });
    me.timer = setInterval(() => tick(me, getVideo(), onMessage, onStatus), TICK_MS);
  }

  function tick(me, video, onMessage, onStatus) {
    if (!video || video.readyState < 1) return;
    const now = me.startMs + video.currentTime * 1000;
    if (Math.abs(now - me.playhead) > SEEK_MS) { // first tick or a seek: start over from here
      me.queue = []; me.shown.clear(); me.loadedTo = now; me.round++; me.loading = false;
    }
    me.playhead = now;
    if (!video.paused) {
      while (me.queue.length && me.queue[0].time <= now) onMessage(me.queue.shift().message);
    }
    if (me.loading || me.loadedTo >= now + LOAD_AHEAD_MS / 2) return;

    const round = me.round, to = now + LOAD_AHEAD_MS;
    me.loading = true;
    loadMessages(me.channelId, me.loadedTo - OVERLAP_MS, to).then(list => {
      if (vod !== me || round !== me.round) return;
      for (const item of list) {
        if (me.shown.has(item.message.id)) continue;
        me.shown.add(item.message.id);
        me.queue.push(item);
      }
      me.queue.sort((a, b) => a.time - b.time);
      me.loadedTo = to;
      me.loading = false;
      onStatus("接続済み (録画コメント)", "ok");
    }, () => {
      if (vod !== me || round !== me.round) return;
      onStatus("エラー: 録画コメント取得失敗", "err");
      setTimeout(() => { if (round === me.round) me.loading = false; }, RETRY_MS);
    });
  }

  globalThis.KndVod = { vodIdFromPath, start, stop };
})();
