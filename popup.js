const $ = (id) => document.getElementById(id);
const lines = (t) => t.split('\n').map(s => s.trim()).filter(Boolean);

chrome.storage.local.get({
  enabled: false, strictness: 5, model: 'english', allowChannels: [], blockChannels: [], modelStatus: null
}, (s) => {
  $('enabled').checked = s.enabled;
  $('strictness').value = s.strictness;
  $('model').value = s.model;
  $('allow').value = s.allowChannels.join('\n');
  $('block').value = s.blockChannels.join('\n');
  renderStatus(s.enabled, s.modelStatus);
  if (s.enabled && (!s.modelStatus || s.modelStatus.state !== 'ready')) {
    chrome.runtime.sendMessage({ target: 'background', type: 'init' }).catch(() => {});
  }
});

function renderStatus(enabled, st) {
  const t = $('statusText'), bar = $('bar');
  t.className = '';
  if (!enabled) { t.textContent = 'Off – turn it on to start filtering'; bar.style.width = '0'; return; }
  if (!st) { t.textContent = 'Starting AI engine…'; return; }
  t.textContent = st.text + (st.state === 'loading' && st.progress ? ` (${st.progress}%)` : '');
  if (st.state === 'ready') t.className = 'ok';
  if (st.state === 'error') t.className = 'err';
  bar.style.width = (st.state === 'ready' ? 100 : st.progress || 0) + '%';
}

chrome.storage.onChanged.addListener((ch) => {
  if (ch.modelStatus || ch.enabled) {
    chrome.storage.local.get({ enabled: false, modelStatus: null }, (s) => renderStatus(s.enabled, s.modelStatus));
  }
});

$('enabled').addEventListener('change', () => chrome.storage.local.set({ enabled: $('enabled').checked }));
$('strictness').addEventListener('change', () => chrome.storage.local.set({ strictness: +$('strictness').value }));
$('model').addEventListener('change', () => chrome.storage.local.set({ model: $('model').value }));
$('save').addEventListener('click', () => {
  chrome.storage.local.set({ allowChannels: lines($('allow').value), blockChannels: lines($('block').value) });
  $('save').textContent = 'Saved ✓'; setTimeout(() => $('save').textContent = 'Save channel lists', 1200);
});
$('reset').addEventListener('click', () => {
  if (!confirm('Forget everything the AI learned from your corrections?')) return;
  chrome.storage.local.set({ userExamples: [], videoOverrides: {}, scoreCache: [], resetAt: Date.now() });
  chrome.runtime.sendMessage({ target: 'background', type: 'init' }).catch(() => {});
});
