// Study Focus AI - content script (runs on YouTube).
// Finds every video card, asks the on-device AI whether it is study content, and blurs the thumbnail if not.

const CARD_SEL = [
  'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer',
  'ytd-grid-video-renderer', 'ytd-playlist-video-renderer', 'ytd-reel-item-renderer',
  'yt-lockup-view-model', 'ytm-shorts-lockup-view-model', 'ytm-shorts-lockup-view-model-v2'
].join(',');
const LINK_SEL = 'a[href*="/watch?v="], a[href*="/shorts/"]';
const TITLE_SELS = [
  '#video-title', 'h3 a[title]', 'h3', '.yt-lockup-metadata-view-model-wiz__title',
  '.shortsLockupViewModelHostMetadataTitle', 'a[title]', 'span[role="text"]'
];
const CHANNEL_SELS = [
  'ytd-channel-name a', 'ytd-channel-name yt-formatted-string', '#channel-name a',
  'a[href^="/@"]', 'a[href^="/channel/"]', '.yt-content-metadata-view-model-wiz__metadata-text'
];

// ---------- settings & state ----------
const S = {
  enabled: false, strictness: 5, model: 'english',
  allow: new Set(), block: new Set(), overrides: {}, userExamples: []
};
const scores = new Map();   // videoId -> margin (>0 means "looks like study")
const need = new Map();     // videoId -> text waiting for the AI
const info = new WeakMap(); // card -> { id, title, channel }
let sending = false, retryDelay = 1500, saveTimer = null;

const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const threshold = () => (S.strictness - 5) * 0.02;
const safe = (fn) => { try { return fn(); } catch (_) { /* extension reloaded */ } };

function loadSettings(cb) {
  chrome.storage.local.get({
    enabled: false, strictness: 5, model: 'english', allowChannels: [], blockChannels: [],
    videoOverrides: {}, userExamples: [], scoreCache: [], cacheModel: ''
  }, (v) => {
    S.enabled = v.enabled; S.strictness = v.strictness; S.model = v.model;
    S.allow = new Set(v.allowChannels.map(norm)); S.block = new Set(v.blockChannels.map(norm));
    S.overrides = v.videoOverrides; S.userExamples = v.userExamples;
    scores.clear();
    if (v.cacheModel === v.model) v.scoreCache.forEach(([id, m]) => scores.set(id, m));
    cb && cb();
  });
}

function persistCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => safe(() => {
    const arr = Array.from(scores).slice(-4000);
    chrome.storage.local.set({ scoreCache: arr, cacheModel: S.model });
  }), 2000);
}

// ---------- extracting info from a card ----------
function videoIdFrom(href) {
  const m = href.match(/[?&]v=([\w-]{11})/) || href.match(/\/shorts\/([\w-]{11})/);
  return m ? m[1] : null;
}
function firstText(card, sels, attr) {
  for (const sel of sels) {
    for (const el of card.querySelectorAll(sel)) {
      const t = (attr && el.getAttribute(attr)) || el.textContent;
      if (t && t.trim().length > 1) return t.trim().replace(/\s+/g, ' ');
    }
  }
  return '';
}
function readCard(card, anchor) {
  const id = videoIdFrom(anchor.getAttribute('href') || '');
  if (!id) return null;
  const old = info.get(card);
  if (old && old.id === id && old.title) return old;
  let title = firstText(card, TITLE_SELS, 'title');
  if (!title) title = (anchor.getAttribute('aria-label') || '').slice(0, 160);
  const channel = firstText(card, CHANNEL_SELS);
  const rec = { id, title, channel };
  info.set(card, rec);
  return rec;
}

// ---------- decision ----------
function decide(rec) {
  const ov = S.overrides[rec.id];
  if (ov === true) return 'ok';
  if (ov === false) return 'blur';
  const ch = norm(rec.channel);
  if (ch && S.allow.has(ch)) return 'ok';
  if (ch && S.block.has(ch)) return 'blur';
  if (scores.has(rec.id)) return scores.get(rec.id) > threshold() ? 'ok' : 'blur';
  return 'pending';
}

function setBadge(card, rec, state) {
  let b = card.querySelector(':scope > .sf-badge');
  if (state === 'pending') { if (b) b.remove(); return; }
  const kind = state === 'blur' ? 'study' : 'block';
  if (b && b.dataset.kind === kind && b.dataset.id === rec.id) return;
  if (b) b.remove();
  b = document.createElement('button');
  b.className = 'sf-badge' + (kind === 'block' ? ' sf-block' : '');
  b.dataset.kind = kind; b.dataset.id = rec.id;
  b.textContent = kind === 'study' ? '📚 Study' : '🚫 Not study';
  b.title = (kind === 'study' ? 'This IS study content' : 'This is NOT study content') +
            ' — click: this video, Shift+click: whole channel';
  b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    feedback(rec, kind === 'study', e.shiftKey);
  }, true);
  card.appendChild(b);
}

function scan() {
  if (!S.enabled) return;
  const seen = new Set();
  document.querySelectorAll(LINK_SEL).forEach((a) => {
    const card = a.closest(CARD_SEL);
    if (!card || seen.has(card)) return;
    seen.add(card);
    const rec = readCard(card, a);
    if (!rec) return;
    if (!rec.title) { card.dataset.sf = 'pending'; return; } // skeleton, text not loaded yet
    const state = decide(rec);
    if (card.dataset.sf !== state) card.dataset.sf = state;
    setBadge(card, rec, state);
    if (state === 'pending' && !need.has(rec.id)) {
      need.set(rec.id, `${rec.title}. ${rec.channel}`.slice(0, 220));
    }
  });
  flush();
}

// ---------- talking to the AI ----------
function flush() {
  if (sending || !need.size || !S.enabled) return;
  sending = true;
  const batch = Array.from(need).slice(0, 32).map(([id, text]) => ({ id, text }));
  let p;
  try { p = chrome.runtime.sendMessage({ target: 'background', type: 'classify', items: batch }); }
  catch (_) { sending = false; return; }
  p.then((res) => {
    sending = false;
    if (res && res.results) {
      retryDelay = 1500;
      res.results.forEach((r) => { scores.set(r.id, r.margin); need.delete(r.id); });
      persistCache();
      scan();
    } else {
      setTimeout(flush, retryDelay);               // model still loading / downloading
      retryDelay = Math.min(retryDelay * 1.5, 8000);
    }
  }).catch(() => { sending = false; setTimeout(flush, 4000); });
}

function feedback(rec, isStudy, wholeChannel) {
  const ch = norm(rec.channel);
  if (wholeChannel && ch) {
    (isStudy ? S.allow : S.block).add(ch);
    (isStudy ? S.block : S.allow).delete(ch);
    chrome.storage.local.set({ allowChannels: [...S.allow], blockChannels: [...S.block] });
  } else {
    S.overrides[rec.id] = isStudy;
    chrome.storage.local.set({ videoOverrides: S.overrides });
  }
  // teach the AI: similar videos will now be classified the same way
  const example = { text: `${rec.title}. ${rec.channel}`.slice(0, 220), label: isStudy ? 'study' : 'non' };
  S.userExamples = S.userExamples.concat(example).slice(-300);
  chrome.storage.local.set({ userExamples: S.userExamples });
  safe(() => chrome.runtime.sendMessage({ target: 'background', type: 'learn', example }));
  scan();
}

// ---------- lifecycle ----------
function apply() {
  document.documentElement.classList.toggle('sf-on', S.enabled);
  if (!S.enabled) document.querySelectorAll('[data-sf]').forEach((el) => { delete el.dataset.sf; el.querySelectorAll(':scope > .sf-badge').forEach(b => b.remove()); });
  else scan();
}

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  const keys = ['enabled', 'strictness', 'model', 'allowChannels', 'blockChannels', 'resetAt'];
  if (!keys.some((k) => k in ch)) return;
  const modelChanged = 'model' in ch || 'resetAt' in ch;
  loadSettings(() => {
    if (modelChanged) { scores.clear(); need.clear(); }
    document.querySelectorAll('[data-sf]').forEach((el) => { el.dataset.sf = 'pending'; });
    apply();
  });
});

let last = 0, queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    const wait = Math.max(0, 80 - (performance.now() - last));
    setTimeout(() => { queued = false; last = performance.now(); scan(); }, wait);
  });
}

loadSettings(() => {
  apply();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('yt-navigate-finish', schedule);
  if (S.enabled) safe(() => chrome.runtime.sendMessage({ target: 'background', type: 'init' }).catch(() => {}));
});
