// Background service worker: creates the offscreen document that hosts the AI model,
// relays classification requests from YouTube tabs, and keeps the model status in storage.

const OFFSCREEN_URL = 'offscreen.html';
let creating = null;
let readyResolve = null;
let readyPromise = null;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  });
  if (contexts.length) return false;
  if (!creating) {
    readyPromise = new Promise(res => { readyResolve = res; });
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WORKERS'],
      justification: 'Run the on-device AI model that classifies YouTube videos.'
    }).finally(() => { creating = null; });
  }
  await creating;
  // wait until the offscreen script has registered its message listener
  await Promise.race([readyPromise, new Promise(r => setTimeout(r, 5000))]);
  return true;
}

async function sendToOffscreen(msg) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
}

async function initModel() {
  const s = await chrome.storage.local.get({ model: 'english', userExamples: [] });
  return sendToOffscreen({ type: 'init', model: s.model, userExamples: s.userExamples });
}

async function setStatus(status) {
  await chrome.storage.local.set({ modelStatus: status });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'background' && msg.type === 'offscreen_ready') {
    if (readyResolve) readyResolve();
    return false;
  }
  // Status updates coming from the offscreen document
  if (msg.target === 'background' && msg.type === 'status') {
    setStatus(msg.status);
    return false;
  }

  // Requests from YouTube tabs / popup
  if (msg.target === 'background' && msg.type === 'classify') {
    (async () => {
      try {
        const res = await sendToOffscreen({ type: 'classify', items: msg.items });
        if (res && res.error === 'not_ready') {
          initModel().catch(() => {});          // start loading in the background, content script retries
          sendResponse({ error: 'loading' });
          return;
        }
        sendResponse(res || { error: 'no_response' });
      } catch (e) {
        sendResponse({ error: String(e) });
      }
    })();
    return true;
  }

  if (msg.target === 'background' && msg.type === 'init') {
    initModel().then(r => sendResponse(r)).catch(e => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.target === 'background' && msg.type === 'learn') {
    sendToOffscreen({ type: 'learn', example: msg.example })
      .then(r => sendResponse(r)).catch(e => sendResponse({ error: String(e) }));
    return true;
  }
  return false;
});

// Start loading the model when the browser starts / extension installs and the filter is on.
async function warmUp() {
  const { enabled } = await chrome.storage.local.get({ enabled: false });
  if (enabled) initModel().catch(() => {});
}
chrome.runtime.onStartup.addListener(warmUp);
chrome.runtime.onInstalled.addListener(warmUp);

// React to settings changes
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.enabled && changes.enabled.newValue) initModel().catch(() => {});
  if (changes.model) {
    setStatus({ state: 'loading', progress: 0, text: 'Switching model…' });
    initModel().catch(() => {});
  }
});
