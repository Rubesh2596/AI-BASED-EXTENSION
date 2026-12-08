# 📚 Study Focus AI

A Chrome extension that **blurs the thumbnails of non-study videos on YouTube**.
Instead of matching keywords, it uses a small **AI model that runs inside your own browser** to understand
what each video is about (e.g. *"Why does ice float?"* is recognised as science, *"GTA 5 funny moments"* is not).

- 100% on-device: video titles never leave your computer.
- Free: no API key, no server.
- Learns from you: tell it when it's wrong and it improves.

---

## 1. Install

1. Unzip the folder `study-focus-ai`.
2. Open Chrome → go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** → select the `study-focus-ai` folder (the one containing `manifest.json`).
5. Pin the extension (puzzle icon → pin 📚).

Requires Chrome 116 or newer and an internet connection **the first time** (to download the model).

## 2. Use

1. Click the 📚 icon and switch **Blur non-study videos** on.
2. The first time, the AI model downloads (about 25 MB English, about 120 MB Multilingual). The popup shows progress.
   It is cached afterwards and works offline.
3. Open YouTube. Thumbnails are blurred while the AI is checking; study videos then un-blur, others stay blurred.

### Fixing mistakes (this is how it gets smarter)

Every video card gets a small button:

| Card | Button | What it does |
|---|---|---|
| Blurred | **📚 Study** | Mark this video as study. **Shift+click** = mark the whole channel as study. |
| Clear (hover it) | **🚫 Not study** | Mark this video as not study. **Shift+click** = always blur this channel. |

Your correction is also added as an example for the AI, so *similar* videos are classified the same way from then on.

### Settings (popup)

- **Strictness** – slide towards *Relaxed* if useful videos get blurred, towards *Strict* if distractions slip through.
- **AI model** – use *Multilingual* if you watch Tamil / Hindi / mixed-language titles.
- **Always study / always blurred channels** – one channel name per line, exactly as shown on YouTube.
- **Reset learning** – forget all your corrections.

---

## 3. How it works

```
YouTube page (content.js)
   │  finds every video card, reads title + channel
   │  1. your video/channel rules? → decide immediately
   │  2. already analysed (cache)? → decide immediately
   │  3. otherwise blur and ask the AI
   ▼
background.js (service worker)  ──►  offscreen.html / offscreen.js
                                       Transformers.js + MiniLM embedding model (WebAssembly)
                                       text → meaning vector, compared with
                                       • ~30 built-in STUDY examples      (anchors.js)
                                       • ~30 built-in NOT-STUDY examples  (anchors.js)
                                       • your own corrections
                                       score = similarity(study) − similarity(not study)
```

A video is shown clearly when its score is above the threshold set by **Strictness**.
Scores are cached per video, so each video is analysed only once.

### Files

| File | Purpose |
|---|---|
| `manifest.json` | Extension configuration (Manifest V3) |
| `content.js` / `content.css` | Detects video cards on YouTube, applies the blur, adds the correction buttons |
| `background.js` | Starts the AI engine and relays messages |
| `offscreen.html` / `offscreen.js` | Runs the AI model (service workers can't run it reliably) |
| `anchors.js` | Built-in study / non-study example sentences – **edit these to tune accuracy** |
| `popup.html` / `popup.js` | Settings window |
| `vendor/` | Transformers.js + ONNX runtime (bundled, no remote code) |

---

## 4. Tuning accuracy

1. Use the 📚 / 🚫 buttons for a few days – the biggest improvement comes from this.
2. Edit `anchors.js`: add example titles that look like **your** subjects (e.g. your exam name, your favourite subjects)
   and distractions you often see. Then click the reload icon for the extension in `chrome://extensions`.
3. Move the **Strictness** slider.

## 5. Known limitations

- It only sees what is on the card (title + channel), not the transcript. Tricky titles such as *"Physics-based
  game"* or *"lofi beats to study to"* can be misjudged – use the correction buttons.
- The English model is weak on non-English titles; switch to **Multilingual**.
- YouTube changes its page layout from time to time. If some thumbnails are not blurred, the selectors at the top of
  `content.js` (`CARD_SEL`, `TITLE_SELS`, `CHANNEL_SELS`) and in `content.css` are the place to update.
- Only thumbnails on lists (Home, Search, Subscriptions, Sidebar, Shorts shelves) are blurred. The video you are
  actively watching is not touched.
- The model is downloaded from `huggingface.co` on first use (allowed in `manifest.json`).
  For fully offline installs you can host the model files inside the extension – ask for help if needed.

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| Popup says *Model failed to load* | Check your internet connection, then toggle the extension off and on. Open `chrome://extensions` → Study Focus AI → *service worker* / *offscreen* for console errors. |
| Everything stays blurred | The model is still loading (see popup), or lower the **Strictness**. |
| Nothing is blurred | Make sure the toggle is on and reload the YouTube tab once after installing. |
| Changed code but nothing changed | Press the reload ⟳ button on the extension card in `chrome://extensions`, then refresh YouTube. |

## 7. Privacy

Everything runs locally. The only network request made by the extension is the one-time model download from Hugging Face.
Your settings, corrections and cache are stored in `chrome.storage.local` on your computer.
