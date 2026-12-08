import { pipeline, env } from './vendor/transformers.min.js';
import { STUDY_EXAMPLES, NON_STUDY_EXAMPLES } from './anchors.js';

// Everything runs locally. Model files are downloaded once from Hugging Face and cached by Chrome.
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('vendor/');
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

const MODELS = {
  english: 'Xenova/all-MiniLM-L6-v2',                              // ~23 MB
  multilingual: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'     // ~120 MB (Tamil, Hindi, etc.)
};

let extractor = null;
let currentModel = null;
let studyVecs = [];
let nonVecs = [];
let userStudy = [];
let userNon = [];
let loading = null;
let loadingName = null;

const status = (s) => chrome.runtime.sendMessage({ target: 'background', type: 'status', status: s }).catch(() => {});

async function embed(texts) {
  const out = await extractor(texts, { pooling: 'mean', normalize: true });
  const dim = out.dims[1];
  const data = out.data;
  const vecs = [];
  for (let i = 0; i < texts.length; i++) vecs.push(data.slice(i * dim, (i + 1) * dim));
  return vecs;
}

function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

// Average of the top-k most similar examples (more robust than a single nearest match).
function topKMean(v, set, k = 3) {
  if (!set.length) return 0;
  const sims = set.map(x => dot(v, x)).sort((a, b) => b - a);
  const n = Math.min(k, sims.length);
  let s = 0; for (let i = 0; i < n; i++) s += sims[i];
  return s / n;
}

async function doInit(name, userExamples) {
  if (!extractor || currentModel !== name) {
    extractor = null;
    status({ state: 'loading', progress: 0, text: 'Downloading AI model (first time only)…' });
    const files = {};
    extractor = await pipeline('feature-extraction', name, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p) => {
        if (p.file && p.total) files[p.file] = { loaded: p.loaded || 0, total: p.total };
        const all = Object.values(files);
        const total = all.reduce((a, f) => a + f.total, 0);
        const loaded = all.reduce((a, f) => a + f.loaded, 0);
        if (total) status({ state: 'loading', progress: Math.round((loaded / total) * 100), text: 'Downloading AI model (first time only)…' });
      }
    });
    currentModel = name;
  }
  status({ state: 'loading', progress: 100, text: 'Preparing examples…' });
  studyVecs = await embed(STUDY_EXAMPLES);
  nonVecs = await embed(NON_STUDY_EXAMPLES);
  userStudy = []; userNon = [];
  for (const ex of (userExamples || [])) {
    const [v] = await embed([ex.text]);
    (ex.label === 'study' ? userStudy : userNon).push(v);
  }
  status({ state: 'ready', progress: 100, text: 'AI model ready' });
}

async function init(modelKey, userExamples) {
  const name = MODELS[modelKey] || MODELS.english;
  if (loading && loadingName === name) return loading;   // already loading this model
  if (loading) await loading.catch(() => {});
  loadingName = name;
  loading = doInit(name, userExamples)
    .catch((e) => {
      status({ state: 'error', progress: 0, text: 'Model failed to load: ' + (e && e.message ? e.message : e) });
      throw e;
    })
    .finally(() => { loading = null; });
  return loading;
}

async function classify(items) {
  if (loading) return { error: 'loading' };
  if (!extractor || !studyVecs.length) return { error: 'not_ready' };
  const texts = items.map(i => i.text);
  const vecs = await embed(texts);
  const results = items.map((it, i) => {
    const v = vecs[i];
    const s = topKMean(v, studyVecs.concat(userStudy));
    const n = topKMean(v, nonVecs.concat(userNon));
    return { id: it.id, margin: s - n, study: s, non: n }; // margin > 0 => looks like study
  });
  return { results };
}

async function learn(example) {
  if (!extractor) return { error: 'not_ready' };
  const [v] = await embed([example.text]);
  (example.label === 'study' ? userStudy : userNon).push(v);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return false;
  (async () => {
    try {
      if (msg.type === 'init') { await init(msg.model, msg.userExamples); sendResponse({ ok: true }); }
      else if (msg.type === 'classify') sendResponse(await classify(msg.items));
      else if (msg.type === 'learn') sendResponse(await learn(msg.example));
      else sendResponse({ error: 'unknown' });
    } catch (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); }
  })();
  return true;
});

chrome.runtime.sendMessage({ target: 'background', type: 'offscreen_ready' }).catch(() => {});
