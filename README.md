# Social Guard — Chrome Extension

Three-layer detection for fake news, violence, and cyberbullying on all text-based platforms (Facebook, Twitter, Reddit, YouTube, etc.).

## Setup

### 1. Install Extension
- Go to `chrome://extensions`
- Enable **Developer mode** (top right)
- Click **Load unpacked**
- Select this directory

### 2. Start Backend Server
```bash
cd server
pip install -r requirements.txt
python index.py
```

Server runs on `http://localhost:3000` by default.

### 3. Configure Ollama Cloud (Optional)
For Layer 2 AI reasoning, add to `server/.env`:
```
OLLAMA_API_KEY=your_key_here
OLLAMA_CLOUD_URL=https://ollama.com/api/chat
```

## How It Works

**Layer 1 (Keyword Gate):** Fast local scan as posts scroll into view. If keyword score >= 2, sends to server.

**Layer 2 (ML Scoring):** Server runs Detoxify (toxicity) + fake-news-bert (misinformation) in parallel. Returns detection type + reason.

**Layer 3 (AI Reasoning):** Click "Learn more" → backend calls Ollama cloud for deep reasoning → bubble updates with verdict.

**Mascot States:**
- 😨 **Scared** = Toxicity detected (violent/hateful language)
- 🤔 **Suspicious** = Misinformation potential detected
- 💭 **Thinking** = Loading AI verdict (Layer 3)

## Customization

Edit `data/keywords.json` to tune keyword gate:
- Add/remove keywords and weights
- Adjust heuristic thresholds (CAPS ratio, emoji spam, etc.)
- Reload extension to apply changes

Adjust model thresholds in `server/index.py`:
- `toxicity_score > 0.6` — raise to reduce false positives
- `misinformation_prob > 0.7` — adjust for sensitivity

## Files

- `manifest.json` — Extension metadata & permissions (all URLs)
- `content-scripts/` — Injection logic
  - `scanner.js` — Keyword gate scoring
  - `mascot.js` — UI overlay (peek, bubble, sprites)
  - `generic-scraper.js` — Works on all platforms
- `mascot/sprites/` — Mascot images (scared.png, suspicious.png, thinking.png)
- `data/keywords.json` — Keyword lists & heuristic config
- `background.js` — Service worker (relays /score & /verdict calls)
- `server/` — Python Flask backend
  - `index.py` — Detoxify + fake-news-bert + Ollama integration
  - `requirements.txt` — Python dependencies
- `popup/` — Extension UI toggle
