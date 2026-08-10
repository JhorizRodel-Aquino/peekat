# Social Guard Flow Explanation

## Overview
Three-layer detection system:
1. **Layer 1 (Instant):** Detoxify + fake-news-bert on server → quick flag
2. **Layer 2 (AI Analysis):** Ollama cloud → deep reasoning
3. **Layer 3 (UI):** Mascot + Modal → user interaction

---

## Extension Architecture

### What is a Chrome Extension?

JavaScript code that runs **inside the browser** with special permissions to access pages + make network calls.

**Why needed:** Browsers block websites from reading all your data. Extensions bypass this because *you installed them*.

### Three Components

```
┌────────────────────────────────────────────────┐
│ Content Scripts (generic-scraper.js, mascot.js)│
│ - Injected into web pages (FB, Twitter, etc)   │
│ - Can read/modify page DOM                     │
│ - CAN'T make network calls (security rule)    │
└────────────────────────────────────────────────┘
              ↓ chrome.runtime.sendMessage() ↓
┌────────────────────────────────────────────────┐
│ Background Worker (background.js)              │
│ - Runs always (persistent)                     │
│ - Full access to Chrome APIs                   │
│ - CAN make network calls (fetch)              │
│ - Relays messages between content & server     │
└────────────────────────────────────────────────┘
              ↓ fetch() to localhost:3000 ↓
┌────────────────────────────────────────────────┐
│ Server (server/index.py)                       │
│ - Runs on your machine                         │
│ - Detoxify + Ollama models                     │
│ - Separate from extension                      │
└────────────────────────────────────────────────┘
```

### Why This Architecture?

**Content Script** runs on page but has limitations:
- Can access DOM (`document.querySelectorAll`, `.textContent`)
- Can't make HTTP requests (browser blocks for security)
- Can't access Chrome APIs

**Background Worker** has full power:
- Can make fetch() calls to servers
- Can access Chrome storage/APIs
- Can't see page DOM (different context)

**Solution:** They talk via `chrome.runtime.sendMessage()`.

### manifest.json (Permission Declaration)

```json
{
  "manifest_version": 3,
  "name": "Peekat",
  "version": "1.0.0",
  
  "permissions": [
    "scripting",        // Can inject scripts
    "activeTab"         // Can access current tab
  ],
  
  "host_permissions": [
    "<all_urls>"        // Can run on ANY website
  ],
  
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content-scripts/mascot.js", "content-scripts/generic-scraper.js"],
      "run_at": "document_end"
    }
  ],
  
  "background": {
    "service_worker": "background.js"
  },
  
  "web_accessible_resources": [
    {
      "resources": ["mascot/sprites/*"],
      "matches": ["<all_urls>"]
    }
  ]
}
```

**What each does:**
- `permissions` = basic capabilities
- `host_permissions` = which websites (can run on all)
- `content_scripts` = inject these JS files into pages
- `background` = service worker (runs always)
- `web_accessible_resources` = files visible to pages (mascot sprites)

### How Extension Loads

1. **User installs extension** → Browser reads `manifest.json`
2. **User visits any page** (Reddit, Facebook, etc)
3. **Browser sees `content_scripts` matches `<all_urls>`** → Injects `mascot.js` + `generic-scraper.js`
4. **Scripts run on page** → Can access DOM, setup listeners
5. **Content script finds posts** → Sends message to background
6. **Background makes network call** → Server analyzes
7. **Response returns** → Content script updates page (mascot peeks)

### Message Flow (Why It's Needed)

**Step 1: Content Script Sends**
```javascript
// generic-scraper.js (runs on Facebook page)
chrome.runtime.sendMessage({
  action: 'scoreText',
  text: 'some post text'
}, (response) => {
  // Got response back
});
```

**Step 2: Background Receives & Relays**
```javascript
// background.js (always running)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'scoreText') {
    fetch('http://localhost:3000/score', {  // Browser blocks this from content script
      method: 'POST',
      body: JSON.stringify({ text: request.text })
    })
      .then(r => r.json())
      .then(data => sendResponse(data));  // Send back to content script
  }
  return true; // Keep port open for async response
});
```

**Step 3: Content Script Receives**
```javascript
// Response callback fires with server data
sendResponse called → callback executes → mascot.flag() → UI updates
```

**Why this separation:**
- Browsers sandbox content scripts (prevent XSS attacks)
- Background has full power (needed for fetch)
- Message passing = secure communication

---

## Extension Lifecycle

```
Install Extension
    ↓
User opens Browser
    ↓
Background Service Worker starts (runs forever)
    ↓
User visits Facebook
    ↓
Browser: "manifest says run content scripts on <all_urls>"
    ↓
Inject mascot.js + generic-scraper.js into page
    ↓
Scripts execute in page context (now connected to background)
    ↓
User scrolls → IntersectionObserver fires
    ↓
Content script: "Found a post with text X"
    ↓
sendMessage to background: { action: 'scoreText', text: X }
    ↓
Background: "Got message, calling server"
    ↓
fetch() to localhost:3000/score
    ↓
Server: Detoxify + fake-news-bert
    ↓
Return detectionType + message
    ↓
Background: sendResponse(data)
    ↓
Content script callback: mascot.flag(detectionType)
    ↓
Mascot peeks in UI
```

---

## Full Flow: Root to End

### Step 1: Post Detection (generic-scraper.js)

```javascript
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting && !processedElements.has(entry.target)) {
      const text = entry.target.textContent || '';
      
      // Send to server for Layer 1 analysis
      chrome.runtime.sendMessage({
        action: 'scoreText',
        text: text.substring(0, 500)
      }, (response) => {
        if (response && response.detectionType) {
          window.mascot.flag(
            text,
            response.detectionType,
            response.message,
            entry.target
          );
        }
      });
    }
  });
});
```

**What happens:**
- Page loads with extension → IntersectionObserver watches for visible text
- When text enters viewport → extract text content
- Send to `background.js` with action `scoreText`

---

### Step 2: Background Relay (background.js)

```javascript
const SERVER_URL = 'http://localhost:3000';

if (request.action === 'scoreText') {
  fetch(`${SERVER_URL}/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: request.text })
  })
    .then(r => r.json())
    .then(data => {
      sendResponse({
        detectionType: data.detectionType,  // 'toxicity', 'misinformation', 'both'
        message: data.message
      });
    });
}
```

**What happens:**
- Background service worker receives message
- Forwards text to server `/score` endpoint
- Waits for response (detectionType + message)
- Returns to content script

---

### Step 3: Server Layer 1 Analysis (server/index.py - /score endpoint)

```python
@app.route('/score', methods=['POST'])
def score():
    text = request.get_json().get('text', '')
    
    # Run both models in parallel
    detox_result = detoxify.predict(text)  # Toxicity scoring
    
    toxicity_score = detox_result.get('toxicity', 0)
    
    # Only run fake-news-bert on longer text (>10 words)
    if len(text.split()) > 10:
        fake_news_result = fake_news_classifier(text)[0]
        misinformation_prob = ...
    else:
        misinformation_prob = 0
    
    # Determine detection type
    if toxicity_score > 0.6 and misinformation_prob > 0.5:
        detection_type = 'both'
    elif toxicity_score > 0.6:
        detection_type = 'toxicity'
    elif misinformation_prob > 0.5:
        detection_type = 'misinformation'
    else:
        detection_type = None
    
    return jsonify({
        'detectionType': detection_type,
        'message': f"Toxicity: {toxicity_score:.0%}, Misinformation: {misinformation_prob:.0%}"
    })
```

**What happens:**
- Detoxify analyzes for toxicity/violence/hate
- fake-news-bert analyzes for misinformation (only if >10 words)
- Compares against thresholds (toxicity >0.6, misinformation >0.5)
- Returns which type was detected + reason message
- (~500ms latency due to ML inference)

---

### Step 4: Mascot Alert (mascot.js - flag method)

```javascript
flag(text, detectionType, message, element) {
  // Store for later use
  this.currentFlaggedText = text;
  this.detectionType = detectionType;
  
  // Change sprite based on detection type
  if (detectionType === 'toxicity') {
    this.setSprite('scared');
    document.getElementById('mascot-reason').textContent = '😨 Violent Language';
  } else if (detectionType === 'misinformation') {
    this.setSprite('suspicious');
    document.getElementById('mascot-reason').textContent = '🤔 Possible Misinformation';
  }
  
  // Update bubble message
  document.getElementById('mascot-message').textContent = message;
  
  // Animate mascot peeking in
  this.container.classList.add('peeking');  // CSS: right: -70px → right: 20px
}
```

**What happens:**
- Mascot picks right sprite (scared/suspicious)
- Displays reason in bubble (e.g., "Toxicity: 99%")
- Slides in from right edge with animation
- "Learn more" button appears

---

### Step 5: User Clicks "Learn More" (mascot.js - learnMore method)

```javascript
learnMore() {
  if (this.state === 'checking') return;  // Prevent multiple clicks
  
  this.state = 'checking';
  this.setSprite('thinking');  // Show thinking mascot
  
  chrome.runtime.sendMessage({
    action: 'fetchVerdict',
    text: this.currentFlaggedText  // Send original post text
  }, (response) => {
    if (response && response.verdict) {
      this.state = 'verdict';
      this.currentVerdict = response.verdict;  // Store Ollama's response
      document.getElementById('mascot-message').textContent = response.verdict;
    }
  });
}
```

**What happens:**
- Mascot changes to "thinking" sprite
- Sends original post text to `/verdict` endpoint
- Server calls Ollama cloud
- Stores result in `this.currentVerdict`
- Updates bubble with 3-sentence verdict

---

### Step 6: Server Layer 2 Analysis (server/index.py - /verdict endpoint)

```python
@app.route('/verdict', methods=['POST'])
def verdict():
    text = request.get_json().get('text', '')
    
    # Call Ollama cloud
    response = requests.post(
        'https://ollama.com/api/chat',
        json={
            'model': 'gpt-oss:120b',
            'messages': [
                {
                    'role': 'user',
                    'content': f"""Analyze this text. Respond in exactly 3 sentences:
1. Claim: What does the text claim?
2. Finding: What did you find about this claim?
3. Verdict: Is it true, false, or unverifiable?

Text: "{text[:300]}"
"""
                }
            ],
            'stream': False
        },
        headers={'Authorization': f'Bearer {OLLAMA_API_KEY}'}
    )
    
    verdict_text = response.json().get('message', {}).get('content', '')
    return jsonify({'verdict': verdict_text})
```

**What happens:**
- Server calls Ollama cloud API (gpt-oss:120b model)
- Sends prompt asking for 3-sentence analysis:
  - **Claim:** What the text asserts
  - **Finding:** Factual analysis/context
  - **Verdict:** True/False/Unverifiable
- Returns full 3-sentence response
- (~2-5s latency due to LLM reasoning)

---

### Step 7: User Clicks Bubble → Modal (mascot.js - showModal method)

```javascript
// Click handler (added in init):
document.getElementById('social-guard-mascot-bubble').addEventListener('click', (e) => {
  e.stopPropagation();
  this.showModal();
});

showModal() {
  // Display stored Ollama verdict
  const text = this.currentVerdict || `Flagged for: ${this.detectionType}`;
  document.getElementById('social-guard-modal-text').textContent = text;
  
  // Show modal (CSS: display: none → display: flex)
  this.modal.classList.add('active');
}
```

**CSS for modal:**
```css
#social-guard-modal {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0,0,0,0.5);  /* Darkened background */
  z-index: 999998;
  display: flex;
  align-items: center;
  justify-content: center;
}

#social-guard-modal-content {
  background: white;
  max-width: 600px;
  max-height: 80vh;
  overflow-y: auto;  /* Scrollable if too long */
  border-radius: 12px;
  padding: 20px;
}
```

**What happens:**
- User clicks bubble
- Modal displays full Ollama verdict (3 sentences)
- Can scroll if text is long
- Close button (✕) or click outside to dismiss

---

## State Variables (mascot.js)

| Variable | Stores | Updated | Used For |
|----------|--------|---------|----------|
| `this.currentFlaggedText` | Original post text | In `flag()` | Send to `/verdict` |
| `this.currentVerdict` | Ollama's 3-sentence analysis | In `learnMore()` callback | Display in modal |
| `this.detectionType` | Type flagged (toxicity/misinformation/both) | In `flag()` | Choose sprite, fallback in modal |
| `this.state` | Current state (calm/alert/checking/verdict) | Throughout | Control flow/sprites |

---

## Timeline

```
User scrolls page
    ↓
Text enters viewport (IntersectionObserver)
    ↓
Send to server /score (100-200ms)
    ↓
Detoxify + fake-news-bert run (300-500ms total)
    ↓
Server returns: detectionType + message
    ↓
Mascot peeks with sprite + reason (instant)
    ↓
[User clicks "Learn more"]
    ↓
Send to /verdict endpoint (2-5s waiting for Ollama)
    ↓
Ollama returns 3-sentence verdict
    ↓
Bubble updates with verdict
    ↓
[User clicks bubble]
    ↓
Modal pops up showing full verdict
```

---

## Key Files

| File | Purpose |
|------|---------|
| `generic-scraper.js` | Finds posts, triggers scoreText |
| `background.js` | Relays scoreText & fetchVerdict to server |
| `mascot.js` | UI logic (sprites, bubble, modal) |
| `server/index.py` | /score (Layer 1) & /verdict (Layer 2) endpoints |
| `data/keywords.json` | *(Removed)* Was local keyword gate |

---

## Thresholds (Tunable)

**server/index.py:**
```python
toxicity_score > 0.6       # Toxicity threshold
misinformation_prob > 0.5  # Misinformation threshold (lowered from 0.7)
len(text.split()) > 10     # Min words to run fake-news-bert
```

Change these numbers to adjust detection sensitivity.

