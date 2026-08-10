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
        display: none;
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0,0,0,0.5);
        z-index: 999998;
      }

      #social-guard-modal.active {
        display: flex;
        align-items: center;
        justify-content: center;
      }

      #social-guard-modal-content {
        background: white;
        border-radius: 12px;
        padding: 20px;
        max-width: 600px;
        max-height: 80vh;
        overflow-y: auto;
        box-shadow: 0 8px 32px rgba(0,0,0,0.2);
        position: relative;
      }

      #social-guard-modal-close {
        position: absolute;
        top: 12px;
        right: 12px;
        background: #f0f0f0;
        border: none;
        border-radius: 50%;
        width: 32px;
        height: 32px;
        font-size: 18px;
        cursor: pointer;
        transition: background 0.2s;
      }

      #social-guard-modal-close:hover {
        background: #e0e0e0;
      }

      #social-guard-modal-text {
        margin-top: 10px;
        font-size: 14px;
        line-height: 1.6;
        color: #333;
        white-space: pre-wrap;
        word-wrap: break-word;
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
        <div id="social-guard-modal-text"></div>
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
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.hideModal();
    });
  }

  showModal() {
    const text = this.currentVerdict || `Flagged for: ${this.detectionType}`;
    document.getElementById('social-guard-modal-text').textContent = text;
    this.modal.classList.add('active');
  }

  hideModal() {
    this.modal.classList.remove('active');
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
