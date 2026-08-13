class Mascot {
  constructor() {
    this.state = 'calm'; // calm, alert, checking, verdict
    this.detectionType = null; // 'toxicity', 'misinformation', 'both'
    this.lastAlertTime = 0;
    this.globalCooldown = 3000;
    this.flaggedElements = new Set();
    this.currentFlaggedText = '';
    this.currentVerdict = '';
    this.init();
  }

  init() {
    const style = document.createElement('style');
    style.textContent = `
      #social-guard-mascot {
        position: fixed;
        right: -90px;
        bottom: 30px;
        width: 80px;
        height: 80px;
        background-size: contain;
        background-repeat: no-repeat;
        background-position: center;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        transition: right 0.4s ease-out, transform 0.2s;
        z-index: 999999;
        cursor: pointer;
      }

      #social-guard-mascot:hover {
        transform: scale(1.05);
      }

      #social-guard-mascot.peeking {
        right: 20px;
      }

      #social-guard-mascot-bubble {
        position: absolute;
        left: -320px;
        top: -90px;
        width: 300px;
        max-height: 300px;
        overflow-y: auto;
        background: white;
        border: 2px solid #333;
        border-radius: 12px;
        padding: 12px;
        font-size: 13px;
        line-height: 1.5;
        color: #333;
        box-shadow: 0 4px 16px rgba(0,0,0,0.2);
        opacity: 0;
        transform: translateY(10px);
        transition: opacity 0.3s, transform 0.3s;
        pointer-events: none;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }

      #social-guard-mascot.peeking #social-guard-mascot-bubble {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }

      #mascot-reason {
        font-weight: 600;
        margin-bottom: 8px;
      }

      #mascot-reason.toxicity {
        color: #D32F2F;
      }

      #mascot-reason.misinformation {
        color: #F57C00;
      }

      #mascot-reason.both {
        color: #7B1FA2;
      }

      #mascot-learn-more {
        margin-top: 8px;
        padding: 6px 12px;
        background: #333;
        color: white;
        border: none;
        border-radius: 6px;
        font-size: 12px;
        cursor: pointer;
        transition: background 0.2s;
      }

      #mascot-learn-more:hover {
        background: #222;
      }

      #mascot-learn-more:disabled {
        background: #ccc;
        cursor: not-allowed;
      }

      #social-guard-modal {
        position: fixed;
        inset: 0;
        background: rgba(10, 10, 16, 0.62);
        backdrop-filter: blur(8px) saturate(140%);
        -webkit-backdrop-filter: blur(8px) saturate(140%);
        z-index: 999998;
        display: flex;
        align-items: center;
        justify-content: center;
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.25s ease, visibility 0s linear 0.25s;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }

      #social-guard-modal.active {
        opacity: 1;
        visibility: visible;
        transition: opacity 0.25s ease;
      }

      #social-guard-modal-content {
        --sg-navy: #1B3B6E;
        --sg-navy-dark: #0F2647;
        --sg-navy-rgb: 27,59,110;
        --sg-orange: #F5A623;
        --sg-orange-dark: #E08E0B;
        --sg-orange-rgb: 245,166,35;
        background: #EEF5FD;
        border-radius: 24px;
        padding: 0;
        width: 440px;
        max-width: 90vw;
        max-height: 84vh;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        box-shadow:
          0 30px 70px rgba(0,0,0,0.28),
          0 10px 26px rgba(var(--sg-navy-rgb), 0.22),
          0 0 0 1px rgba(0,0,0,0.04);
        position: relative;
        transform: translateY(14px) scale(0.94);
        transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
        box-sizing: border-box;
      }

      #social-guard-modal.active #social-guard-modal-content {
        transform: translateY(0) scale(1);
      }

      @media (prefers-reduced-motion: reduce) {
        #social-guard-modal, #social-guard-modal-content {
          transition: none !important;
        }
        .sg-section {
          animation: none !important;
          opacity: 1 !important;
          transform: none !important;
        }
      }

      #social-guard-modal-close {
        position: absolute;
        top: 16px;
        right: 16px;
        background: rgba(255,255,255,0.2);
        border: none;
        border-radius: 50%;
        width: 30px;
        height: 30px;
        font-size: 14px;
        line-height: 1;
        color: #fff;
        cursor: pointer;
        transition: background 0.2s, transform 0.2s;
        z-index: 3;
      }

      #social-guard-modal-close:hover {
        background: rgba(255,255,255,0.34);
        transform: rotate(90deg);
      }

      #social-guard-modal-header {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 22px 48px 20px 24px;
        background: linear-gradient(135deg, var(--sg-navy), var(--sg-navy-dark));
      }

      #social-guard-modal-titles {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
        position: relative;
        z-index: 1;
      }

      #social-guard-modal-title {
        font-size: 17px;
        font-weight: 800;
        color: #ffffff;
        letter-spacing: -0.01em;
      }

      #social-guard-modal-subtitle {
        font-size: 12.5px;
        color: rgba(255,255,255,0.88);
        font-weight: 500;
      }

      #social-guard-modal-body {
        padding: 18px 20px 6px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: #EEF5FD;
      }

      #social-guard-modal-body::-webkit-scrollbar {
        width: 6px;
      }

      #social-guard-modal-body::-webkit-scrollbar-thumb {
        background: rgba(0,0,0,0.15);
        border-radius: 10px;
      }

      .sg-section {
        background: #ffffff;
        border-radius: 14px;
        padding: 14px 16px;
        box-shadow: 0 1px 3px rgba(0,0,0,0.05), 0 1px 2px rgba(0,0,0,0.04);
        opacity: 0;
        transform: translateY(6px);
        animation: sg-fade-in 0.4s ease forwards;
      }

      .sg-section:nth-child(1) { animation-delay: 0.05s; }
      .sg-section:nth-child(2) { animation-delay: 0.12s; }
      .sg-section:nth-child(3) { animation-delay: 0.19s; }

      @keyframes sg-fade-in {
        to { opacity: 1; transform: translateY(0); }
      }

      .sg-section-label {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        margin-bottom: 8px;
      }

      .sg-section-text {
        font-size: 14px;
        line-height: 1.6;
        color: #2a2f38;
        white-space: pre-wrap;
        word-wrap: break-word;
      }

      .sg-claim {
        border-left: 4px solid var(--sg-navy);
      }

      .sg-claim .sg-section-label {
        color: var(--sg-navy);
      }

      .sg-finding {
        border-left: 4px solid var(--sg-orange);
      }

      .sg-finding .sg-section-label {
        color: var(--sg-orange-dark);
      }

      .sg-verdict-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 999px;
        font-size: 12.5px;
        font-weight: 800;
        letter-spacing: 0.01em;
        margin-bottom: 8px;
      }

      .sg-verdict-true {
        background: linear-gradient(135deg, #43a047, #2e7d32);
        color: #fff;
        box-shadow: 0 3px 10px rgba(46,125,50,0.4);
      }

      .sg-verdict-false {
        background: linear-gradient(135deg, #e53935, #c62828);
        color: #fff;
        box-shadow: 0 3px 10px rgba(198,40,40,0.4);
      }

      .sg-verdict-unclear {
        background: linear-gradient(135deg, #fb8c00, #ef6c00);
        color: #fff;
        box-shadow: 0 3px 10px rgba(239,108,0,0.4);
      }

      .sg-verdict-hero {
        background: linear-gradient(180deg, rgba(var(--sg-navy-rgb),0.09), rgba(var(--sg-navy-rgb),0.02));
        border: 1.5px solid rgba(var(--sg-navy-rgb),0.18);
        text-align: center;
        padding: 20px 18px 18px;
      }

      .sg-verdict-hero .sg-section-label {
        justify-content: center;
        color: var(--sg-navy);
      }

      .sg-verdict-hero .sg-verdict-pill {
        font-size: 14px;
        padding: 6px 18px;
      }

      .sg-verdict-hero .sg-section-text {
        text-align: left;
        margin-top: 6px;
      }

      #social-guard-modal-empty {
        font-size: 13.5px;
        color: #6b7a94;
        text-align: center;
        padding: 24px 10px 30px;
        line-height: 1.6;
      }

      #social-guard-modal-footer {
        padding: 16px 22px 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: #EEF5FD;
      }

      #social-guard-modal-disclaimer {
        font-size: 11px;
        color: #8a97ac;
        line-height: 1.4;
      }

      #social-guard-modal-ok {
        background: linear-gradient(135deg, var(--sg-orange), var(--sg-orange-dark));
        color: var(--sg-navy-dark);
        border: none;
        border-radius: 12px;
        padding: 9px 18px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
        box-shadow: 0 4px 14px rgba(var(--sg-orange-rgb), 0.45);
        transition: transform 0.15s, box-shadow 0.15s;
      }

      #social-guard-modal-ok:hover {
        transform: translateY(-1px);
        box-shadow: 0 6px 20px rgba(var(--sg-orange-rgb), 0.55);
      }

      #social-guard-modal-ok:active {
        transform: scale(0.96) translateY(0);
      }
    `;
    document.head.appendChild(style);

    this.container = document.createElement('div');
    this.container.id = 'social-guard-mascot';
    this.container.innerHTML = `
      <div id="social-guard-mascot-bubble">
        <div id="mascot-reason"></div>
        <div id="mascot-message"></div>
        <button id="mascot-learn-more">Learn more</button>
      </div>
    `;
    document.body.appendChild(this.container);

    // Modal
    this.modal = document.createElement('div');
    this.modal.id = 'social-guard-modal';
    this.modal.innerHTML = `
      <div id="social-guard-modal-content">
        <button id="social-guard-modal-close">✕</button>
        <div id="social-guard-modal-header">
          <div id="social-guard-modal-titles">
            <div id="social-guard-modal-title">AI Fact-Check</div>
            <div id="social-guard-modal-subtitle">Content Flagged</div>
          </div>
        </div>
        <div id="social-guard-modal-body"></div>
        <div id="social-guard-modal-footer">
          <div id="social-guard-modal-disclaimer">AI-generated — verify independently.</div>
          <button id="social-guard-modal-ok">Got it</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.modal);

    this.container.addEventListener('click', () => this.toggleBubble());
    document.getElementById('mascot-learn-more').addEventListener('click', (e) => {
      e.stopPropagation();
      this.learnMore();
    });
    document.getElementById('social-guard-mascot-bubble').addEventListener('click', (e) => {
      e.stopPropagation();
      this.showModal();
    });
    document.getElementById('social-guard-modal-close').addEventListener('click', () => {
      this.hideModal();
    });
    document.getElementById('social-guard-modal-ok').addEventListener('click', () => {
      this.hideModal();
    });
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.hideModal();
    });
  }

  showModal() {
    this.renderModalBody();
    this.modal.classList.add('active');
    this._prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }

  hideModal() {
    this.modal.classList.remove('active');
    document.body.style.overflow = this._prevBodyOverflow || '';
  }

  getDetectionMeta() {
    const map = {
      toxicity: { label: 'Toxic Language Flagged' },
      misinformation: { label: 'Possible Misinformation' },
      both: { label: 'Toxicity + Misinformation' },
    };
    return map[this.detectionType] || { label: 'Content Flagged' };
  }

  renderModalBody() {
    const meta = this.getDetectionMeta();
    const subtitleEl = document.getElementById('social-guard-modal-subtitle');
    subtitleEl.textContent = meta.label;

    const body = document.getElementById('social-guard-modal-body');
    body.innerHTML = '';

    if (!this.currentVerdict) {
      const empty = document.createElement('div');
      empty.id = 'social-guard-modal-empty';
      empty.innerHTML = 'Click <strong>Learn more</strong> on the flagged post to get a full AI analysis.';
      body.appendChild(empty);
      return;
    }

    const parts = this.splitVerdict(this.currentVerdict);
    if (parts.verdict) body.appendChild(this.buildVerdictSection(parts.verdict));
    if (parts.claim) body.appendChild(this.buildSection('Claim', parts.claim, 'sg-claim'));
    if (parts.finding) body.appendChild(this.buildSection('Finding', parts.finding, 'sg-finding'));
  }

  buildSection(label, text, variant) {
    const div = document.createElement('div');
    div.className = `sg-section ${variant}`;
    const labelEl = document.createElement('div');
    labelEl.className = 'sg-section-label';
    labelEl.textContent = label;
    const textEl = document.createElement('div');
    textEl.className = 'sg-section-text';
    textEl.textContent = text;
    div.appendChild(labelEl);
    div.appendChild(textEl);
    return div;
  }

  buildVerdictSection(text) {
    const div = document.createElement('div');
    div.className = 'sg-section sg-verdict-hero';
    const labelEl = document.createElement('div');
    labelEl.className = 'sg-section-label';
    labelEl.textContent = 'Verdict';

    const lower = text.toLowerCase();
    let pillClass = 'sg-verdict-unclear';
    let pillLabel = 'Unverifiable';
    if (/\bfalse\b/.test(lower)) {
      pillClass = 'sg-verdict-false';
      pillLabel = 'Likely False';
    } else if (/\btrue\b/.test(lower) && !/\b(not|un)true\b/.test(lower)) {
      pillClass = 'sg-verdict-true';
      pillLabel = 'Likely True';
    }
    const pill = document.createElement('div');
    pill.className = `sg-verdict-pill ${pillClass}`;
    pill.textContent = pillLabel;

    const textEl = document.createElement('div');
    textEl.className = 'sg-section-text';
    textEl.textContent = text;

    div.appendChild(labelEl);
    div.appendChild(pill);
    div.appendChild(textEl);
    return div;
  }

  splitVerdict(raw) {
    const cleaned = raw.replace(/\*\*/g, '').trim();

    // Prefer explicit "Claim:"/"Finding:"/"Verdict:" labels if the model included them.
    const labelRe = /(?:^|\n|\d\.\s*)\s*(claim|finding|verdict)\s*:\s*/gi;
    const labelMatches = [...cleaned.matchAll(labelRe)];
    if (labelMatches.length >= 2) {
      const parts = {};
      labelMatches.forEach((m, i) => {
        const label = m[1].toLowerCase();
        const start = m.index + m[0].length;
        const end = i + 1 < labelMatches.length ? labelMatches[i + 1].index : cleaned.length;
        parts[label] = cleaned.slice(start, end).trim();
      });
      return parts;
    }

    // The model often drops the labels but still follows the "3 sentences" instruction -
    // fall back to splitting positionally: sentence 1 = claim, 2 = finding, rest = verdict.
    const sentences = cleaned
      .replace(/^\d\.\s*/gm, '')
      .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
      .map(s => s.trim())
      .filter(Boolean);

    return {
      claim: sentences[0] || cleaned,
      finding: sentences[1] || '',
      verdict: sentences.slice(2).join(' '),
    };
  }

  setSprite(type) {
    const spriteUrl = chrome.runtime.getURL(`mascot/sprites/${type}.png`);
    this.container.style.backgroundImage = `url('${spriteUrl}')`;
  }

  flag(text, detectionType, message, element) {
    const now = Date.now();
    if (now - this.lastAlertTime < this.globalCooldown) return;
    if (this.flaggedElements.has(element)) return;

    this.lastAlertTime = now;
    this.flaggedElements.add(element);
    this.currentFlaggedText = text;
    this.state = 'alert';
    this.detectionType = detectionType;

    // Set sprite and reason color based on detection type
    if (detectionType === 'toxicity') {
      this.setSprite('scared');
      document.getElementById('mascot-reason').textContent = '😨 Violent Language';
      document.getElementById('mascot-reason').className = 'toxicity';
    } else if (detectionType === 'misinformation') {
      this.setSprite('suspicious');
      document.getElementById('mascot-reason').textContent = '🤔 Possible Misinformation';
      document.getElementById('mascot-reason').className = 'misinformation';
    } else if (detectionType === 'both') {
      this.setSprite('scared');
      document.getElementById('mascot-reason').textContent = '⚠️ Toxicity + Misinformation';
      document.getElementById('mascot-reason').className = 'both';
    }

    document.getElementById('mascot-message').textContent = message;
    document.getElementById('mascot-learn-more').disabled = false;
    document.getElementById('mascot-learn-more').textContent = 'Learn more';

    this.container.classList.add('peeking');
  }

  toggleBubble() {
    if (this.container.classList.contains('peeking')) {
      this.container.classList.remove('peeking');
      this.state = 'calm';
    } else if (this.state !== 'calm') {
      this.container.classList.add('peeking');
    }
  }

  learnMore() {
    if (this.state === 'checking') return;

    this.state = 'checking';
    this.setSprite('thinking');
    document.getElementById('mascot-learn-more').disabled = true;
    document.getElementById('mascot-learn-more').textContent = 'Checking...';
    document.getElementById('mascot-message').textContent = 'Analyzing with AI...';

    chrome.runtime.sendMessage({
      action: 'fetchVerdict',
      text: this.currentFlaggedText
    }, (response) => {
      if (response && response.verdict) {
        this.state = 'verdict';
        this.currentVerdict = response.verdict;
        document.getElementById('mascot-message').textContent = response.verdict;
      } else {
        document.getElementById('mascot-message').textContent = 'Error checking. Try again.';
        this.state = 'alert';
        this.setSprite(this.detectionType === 'toxicity' ? 'scared' : 'suspicious');
      }
      document.getElementById('mascot-learn-more').disabled = true;
    });
  }
}

window.mascot = new Mascot();
