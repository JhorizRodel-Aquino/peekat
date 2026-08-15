class Mascot {
  constructor() {
    this.state = 'calm'; // calm, alert, checking, verdict
    this.detectionType = null; // 'toxicity', 'misinformation', 'both'
    this.lastAlertTime = 0;
    this.globalCooldown = 3000;
    this.flaggedElements = new Set();
    this.currentFlaggedText = '';
    this.currentVerdict = '';
    this.alertReason = '';
    this.alertMessage = '';
    this.pages = []; // [{ label: 'CLAIM', text, cls: 'claim' }, ...] -- verdict is deliberately never added here
    this.currentPage = 0;
    this.init();
  }

  init() {
    this.buildIcon();
    this.buildBubble();
    this.buildModal();

    this.container.addEventListener('click', () => this.toggleBubble());
  }

  // Self-hosted instead of a <link> to fonts.googleapis.com: a page-inserted
  // cross-origin stylesheet is subject to the HOST PAGE's CSP (font-src/style-src),
  // which many sites restrict -- it would silently fail there and fall back to
  // generic cursive/sans-serif, looking nothing like Itim/Anek Tamil, even though
  // it loads fine on an unrestricted test page. Bundled extension resources
  // (chrome-extension:// URLs, same pattern as the mascot sprites) aren't subject
  // to that restriction. @font-face is scoped per shadow root, so each one needs it.
  fontFaceCSS() {
    const itim = chrome.runtime.getURL('fonts/Itim-Regular.woff2');
    const anekTamil = chrome.runtime.getURL('fonts/AnekTamil-Variable.woff2');
    return `
      @font-face {
        font-family: 'Itim';
        font-style: normal;
        font-weight: 400;
        font-display: swap;
        src: url('${itim}') format('woff2');
      }
      @font-face {
        font-family: 'Anek Tamil';
        font-style: normal;
        font-weight: 400 700;
        font-display: swap;
        src: url('${anekTamil}') format('woff2');
      }
    `;
  }

  buildIcon() {
    const style = document.createElement('style');
    style.textContent = `
      #social-guard-mascot {
        position: fixed;
        right: -100%;
        bottom: 10px;
        width: 80px;
        height: 80px;
        background-color: #fff;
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
        right: 0;
      }
    `;
    document.head.appendChild(style);

    this.container = document.createElement('div');
    this.container.id = 'social-guard-mascot';
    document.body.appendChild(this.container);
  }

  setSprite(type) {
    const spriteUrl = chrome.runtime.getURL(`mascot/sprites/${type}.png`);
    this.container.style.backgroundImage = `url('${spriteUrl}')`;
  }

  // ==========================================================================
  // BUBBLE -- CSS below is copied verbatim from designs/buble.html. The only
  // rules added are in the second <style> block ("required adaptations"),
  // never mixed into the first one, so the original is always intact and
  // diffable against the source file.
  // ==========================================================================

  buildBubble() {
    this.bubbleHost = document.createElement('div');
    this.bubbleHost.id = 'social-guard-mascot-bubble-host';
    this.container.appendChild(this.bubbleHost);

    const shadow = this.bubbleHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${this.fontFaceCSS()}</style>
      <style>
        /* ---- verbatim copy of designs/buble.html <style> ---- */
        .bubble {
            max-height: 100%;
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background-color: #fff;
            border-radius: 8px;
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
            width: 600px;
            max-width: 90%;
        }

        .bubble-header {
            background-color: #173B6C;
            padding: 10px 15px;
            border-radius: 15px 15px 0 0;
            display: flex;
            justify-content: space-between;
            align-items: center;
            position: relative;
        }

        .bubble-header span {
            color: #FF9F1C;
            font-weight: bold;
            font-family: 'Itim', cursive;
            font-size:20px;
            font-weight:500;
        }

        .bubble-header button {
            position: absolute;
            right: 15px;
            top: 50%;
            transform: translateY(-50%);
            border-radius: 100%;
            aspect-ratio: 1/1;
            background-color: #415471;
            border: none;
            color: #fff;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 7px;
        }

        .bubble-header button svg {
            width: 12px;
            height: 12px;
        }

        .bubble-content {
            padding: 35px 25px;
            display: flex;
            flex-direction: column;
            gap: 30px;
            backdrop-filter: blur(8px);
        }

        .bubble .content-section {
            padding: 15px;
            font-weight: 500;
        }

        .bubble .content-section span {
            font-weight: bold;
            font-size: 16px;
        }

        .bubble .content-section span.claim {
            color: #173B6C;
        }

        .bubble .content-section span.finding {
            color: #FF9F1C;
        }

        .bubble .content-section p {
            font-size: 15px;
            margin: 5px 0 0 0;
        }

        .bubble-footer {
            background-color: #F9F9F9;
            padding: 0 5px;
            border-radius: 0 0 15px 15px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .bubble-footer small {
            font-size: 12px;
            color: #999;
            font-style: italic;
        }

        .chev {
            border: none;
            padding: 10px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            background-color: transparent;
        }

        .btn {
            background-color: #173B6C;
            color: #fff;
            border: none;
            padding: 10px 20px;
            border-radius: 10px;
            cursor: pointer;
            font-family: 'Itim', cursive;
        }

        .pagination {
            display: flex;
            gap: 10px;
        }

        .pagination span {
            background-color: #DAECFF;
            width: 7px;
            aspect-ratio: 1/1;
            border-radius: 100%;
        }

        .pagination span.active {
            background-color: #173B6C;
        }
      </style>
      <style>
        /* ---- required adaptations (not part of the original design) ----
           1. The design's .bubble centers itself on a full page; here it has
              to anchor as a tooltip beside the 80px mascot icon instead, and
              fill the host box the JS sizes for that. Also unifies the
              outer corner radius with the header/footer's 15px (the
              original mixes an 8px .bubble radius with 15px header/footer
              radii, which shows as a mismatched corner) and clips to it.
           2. min-width/overflow-wrap: without this, a long detection label
              (e.g. "Toxicity + Misinformation") won't wrap inside a flex
              header and instead overflows past the bubble's edge -- a
              classic flexbox default (min-width:auto on flex items).
           3. font-family: the design sets this on <body>, which cascades to
              everything on the page. A shadow root has no <body> to inherit
              that from, so without repeating it here every non-Itim element
              (the paragraph text) was silently falling back to the host
              page's default serif font instead of Anek Tamil. */
        .bubble {
            position: static;
            top: auto;
            left: auto;
            transform: none;
            width: 100%;
            max-width: none;
            border-radius: 15px;
            overflow: hidden;
            font-family: 'Anek Tamil', sans-serif;
        }
        .bubble-header span,
        .bubble .content-section,
        .bubble .content-section p {
            min-width: 0;
            overflow-wrap: break-word;
        }
        .bubble .content-section {
            /* color here (not just on .content-section p) because the bubble's
               verdict pages render as bare text nodes, matching designs/buble.html's
               "<span>CLAIM: </span> text" markup which never wraps the body text in
               a <p> -- a p-only rule would silently miss it. */
            color: #4E4E4E;
            cursor: pointer;
            max-height: 220px;
            overflow-y: auto;
        }
        .bubble-header {
            cursor: pointer;
        }
        .bubble .content-section.alert-state span,
        .bubble .content-section.alert-state p {
            font-family: 'Itim', cursive;
        }
        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            line-height: normal;
            margin-top: 8px;
        }
        .btn:disabled {
            background-color: #ccc;
            cursor: not-allowed;
        }
        .chev:disabled {
            opacity: 0.35;
            cursor: default;
        }
        .pagination span {
            cursor: pointer;
        }
      </style>

      <div class="bubble">
          <header class="bubble-header" id="sg-bubble-header">
              <span id="sg-bubble-title">Content Flagged</span>
          </header>

              <section class="content-section" id="sg-bubble-content"></section>

          <footer class="bubble-footer" id="sg-bubble-footer" style="display:none;">
              <button class="chev" id="sg-bubble-prev" type="button" aria-label="Previous">
                  <svg height="15" width="15" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M9.707 0.293a1 1 0 0 1 0 1.414L4.414 7l5.293 5.293a1 1 0 0 1-1.414 1.414l-6-6a1 1 0 0 1 0-1.414l6-6a1 1 0 0 1 1.414 0z" fill="#173B6C"/>
                  </svg>
              </button>
              <div class="pagination" id="sg-bubble-pagination">
                  <span class="active"></span>
              </div>

              <button class="chev" id="sg-bubble-next" type="button" aria-label="Next">
                  <svg height="15" width="15" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M4.293 0.293a1 1 0 0 0 0 1.414L9.586 7l-5.293 5.293a1 1 0 1 0 1.414 1.414l6-6a1 1 0 0 0 0-1.414l-6-6a1 1 0 0 0-1.414 0z" fill="#173B6C"/>
                  </svg>
              </button>
          </footer>
      </div>
    `;

    this.bubbleShadow = shadow;

    // Positions the bubble as a tooltip anchored beside the mascot icon --
    // this is JS-driven placement, not part of the copied design.
    const anchorStyle = document.createElement('style');
    anchorStyle.textContent = `
      #social-guard-mascot-bubble-host {
        position: absolute;
        left: -336px;
        bottom: 0;
        width: 320px;
        max-width: 90vw;
        opacity: 0;
        transform: translateY(10px);
        transition: opacity 0.3s, transform 0.3s;
        pointer-events: none;
      }
      #social-guard-mascot.peeking #social-guard-mascot-bubble-host {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }
    `;
    document.head.appendChild(anchorStyle);

    shadow.getElementById('sg-bubble-header').addEventListener('click', (e) => {
      e.stopPropagation();
      this.showModal();
    });
    shadow.getElementById('sg-bubble-content').addEventListener('click', (e) => {
      e.stopPropagation();
      this.showModal();
    });

    const footerEl = shadow.getElementById('sg-bubble-footer');
    footerEl.addEventListener('click', (e) => e.stopPropagation());
    shadow.getElementById('sg-bubble-prev').addEventListener('click', (e) => {
      e.stopPropagation();
      this.prevPage();
    });
    shadow.getElementById('sg-bubble-next').addEventListener('click', (e) => {
      e.stopPropagation();
      this.nextPage();
    });
    shadow.getElementById('sg-bubble-pagination').addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = e.target.dataset ? e.target.dataset.index : undefined;
      if (idx !== undefined) this.goToPage(Number(idx));
    });
  }

  // ==========================================================================
  // MODAL -- CSS below is copied verbatim from designs/modal.html, same rule
  // as the bubble: adaptations live in a separate <style> block underneath.
  // ==========================================================================

  buildModal() {
    this.modal = document.createElement('div');
    this.modal.id = 'social-guard-modal';
    document.body.appendChild(this.modal);

    const overlayStyle = document.createElement('style');
    overlayStyle.textContent = `
      #social-guard-modal {
        position: fixed;
        inset: 0;
        background: rgba(10, 10, 16, 0.62);
        backdrop-filter: blur(8px) saturate(140%);
        -webkit-backdrop-filter: blur(8px) saturate(140%);
        z-index: 999998;
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.25s ease, visibility 0s linear 0.25s;
      }
      #social-guard-modal.active {
        opacity: 1;
        visibility: visible;
        transition: opacity 0.25s ease;
      }
      @media (prefers-reduced-motion: reduce) {
        #social-guard-modal {
          transition: none !important;
        }
      }
    `;
    document.head.appendChild(overlayStyle);

    this.modalCardHost = document.createElement('div');
    this.modalCardHost.id = 'social-guard-modal-card-host';
    this.modal.appendChild(this.modalCardHost);

    const shadow = this.modalCardHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${this.fontFaceCSS()}</style>
      <style>
        /* ---- verbatim copy of designs/modal.html <style> ---- */
        .modal {
            max-height: 100%;
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background-color: #fff;
            border-radius: 8px;
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
            width: 600px;
            max-width: 90%;
        }

        .modal-header {
            background-color: #173B6C;
            padding: 15px 25px;
            border-radius: 15px 15px 0 0;
            display: flex;
            justify-content: space-between;
            align-items: center;
            position: relative;
        }

        .modal-header span {
            color: #FF9F1C;
            font-weight: bold;
            font-family: 'Itim', cursive;
            font-size: 22px;
            font-weight:500;
        }

        .modal-header button {
            position: absolute;
            right: 15px;
            top: 50%;
            transform: translateY(-50%);
            border-radius: 100%;
            aspect-ratio: 1/1;
            background-color: #415471;
            border: none;
            color: #fff;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 7px;
        }

        .modal-header button svg {
            width: 12px;
            height: 12px;
        }

        .modal-content {
            padding: 35px 25px;
            display: flex;
            flex-direction: column;
            gap: 30px;
        }

        .modal .content-section {
            background-color: rgba(249, 249, 249, 0.7);
            padding: 15px;
            border: 1px solid #F1F1F1;
            border-radius: 15px;
            font-weight: 500;
            backdrop-filter: blur(5px);
        }

        .modal .content-section span {
            font-weight: bold;
            font-size: 16px;
        }

        .modal .content-section span.claim {
            color: #173B6C;
        }

        .modal .content-section span.finding {
            color: #FF9F1C;
        }

        .modal .content-section p {
            font-size: 15px;
            margin: 5px 0 0 0;
        }

        .modal-footer {
            padding: 15px 25px;
            border-radius: 0 0 15px 15px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .modal-footer small {
            font-size: 12px;
            color: #686868;
            font-style: italic;
        }

        .btn {
            background-color: #173B6C;
            color: #fff;
            border: none;
            padding: 10px 20px;
            border-radius: 10px;
            cursor: pointer;
            font-family: 'Itim', cursive;
        }

        .modal-footer-bg {
            width: 100%;
            position: absolute;
            bottom: 0;
            left: 0;
            z-index: -1;
        }
      </style>
      <style>
        /* ---- required adaptations (not part of the original design) ----
           1. Border-radius unified to 15px + overflow:hidden: the original
              mixes an 8px .modal radius with 15px header/footer radii,
              which shows as a mismatched/uneven corner -- clipping to one
              consistent radius fixes that.
           2. min-width/overflow-wrap on the header title and body text:
              guards against the same flexbox overflow issue as the bubble,
              and against very long unbroken AI-generated text/URLs causing
              horizontal scroll (the design's own sample text never hits
              this because it's short, hard-wrapped copy).
           3. .content-section's opacity:0.7 in the original fades the text
              along with the #F9F9F9 background, making it look washed out.
              The transparency now lives directly on the background color
              itself (rgba, set on .modal .content-section above) so the
              card still reads as soft/glassy but the text is fully legible.
           4. font-family: the design sets this on <body>, which cascades to
              everything on the page. A shadow root has no <body> to inherit
              that from, so without repeating it here every non-Itim element
              (the paragraph text) was silently falling back to the host
              page's default serif font instead of Anek Tamil. */
        .modal {
            border-radius: 15px;
            overflow: hidden;
            max-height: 84vh;
            overflow-y: auto;
            font-family: 'Anek Tamil', sans-serif;
        }
        .modal-header span,
        .modal .content-section,
        .modal .content-section p {
            min-width: 0;
            overflow-wrap: break-word;
        }
        .modal .content-section {
            color: #4E4E4E;
        }
        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            line-height: normal;
        }
      </style>

      <div class="modal">
          <header class="modal-header">
              <span id="sg-modal-title">Content Flagged</span>
              <button id="sg-modal-close" type="button">
                  <svg viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                         <path d="M0.180146 13.1643C-0.0599903 12.9242 -0.0599903 12.5349 0.180146 12.2947L5.37155 7.10332C5.61169 6.86318 5.61169 6.47387 5.37155 6.23374L0.180146 1.04233C-0.0529298 0.801052 -0.049497 0.417282 0.187585 0.180222C0.42486 -0.0570535 0.808435 -0.0604862 1.04969 0.172592L6.2411 5.36497C6.58671 5.71116 6.7807 6.18016 6.7807 6.66942C6.7807 7.15848 6.58672 7.62767 6.2411 7.97386L1.04969 13.1653H1.0495C0.809177 13.4052 0.419864 13.4048 0.179923 13.1647L0.180146 13.1643Z" fill="white"></path>
      <path d="M13.3813 13.1643C13.6214 12.9242 13.6214 12.5349 13.3813 12.2947L8.18985 7.10332C7.94971 6.86318 7.94971 6.47387 8.18985 6.23374L13.3813 1.04233C13.6143 0.801052 13.6109 0.417282 13.3738 0.180222C13.1365 -0.0570535 12.753 -0.0604862 12.5117 0.172592L7.3203 5.36497C6.97469 5.71116 6.7807 6.18016 6.7807 6.66942C6.7807 7.15848 6.97468 7.62767 7.3203 7.97386L12.5117 13.1653H12.5119C12.7522 13.4052 13.1415 13.4048 13.3815 13.1647L13.3813 13.1643Z" fill="white"></path>
                  </svg>
              </button>
          </header>

          <article class="modal-content" id="sg-modal-body"></article>

          <footer class="modal-footer">
              <small>AI-generated — verify independently</small>
              <button id="sg-modal-ok" class="btn" type="button">Got It!</button>
          </footer>

          <img class="modal-footer-bg" id="sg-modal-footer-bg" alt="">
      </div>
    `;

    this.modalShadow = shadow;
    shadow.getElementById('sg-modal-footer-bg').src = chrome.runtime.getURL('assets/footer-design.png');

    shadow.getElementById('sg-modal-close').addEventListener('click', () => this.hideModal());
    shadow.getElementById('sg-modal-ok').addEventListener('click', () => this.hideModal());

    // Clicking the dark backdrop (but not the card itself, which lives in the
    // shadow tree below modalCardHost) closes the modal.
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
      'ai-media': { label: 'AI-Generated Media' },
    };
    return map[this.detectionType] || { label: 'Content Flagged' };
  }

  renderModalBody() {
    this.modalShadow.getElementById('sg-modal-title').textContent = this.getDetectionMeta().label;

    const body = this.modalShadow.getElementById('sg-modal-body');
    body.innerHTML = '';

    if (!this.pages.length) {
      const empty = document.createElement('div');
      empty.textContent = 'Click "Learn more" on the flagged post to get a full AI analysis.';
      empty.style.cssText = 'font-size:13.5px;color:#6b7a94;text-align:center;padding:24px 10px 30px;line-height:1.6;';
      body.appendChild(empty);
      return;
    }

    // Verdict is intentionally excluded here -- only claim/finding are ever shown,
    // the user decides for themselves.
    this.pages.forEach(page => body.appendChild(this.buildModalSection(page.label, page.text, page.cls)));
  }

  // Matches designs/modal.html's exact markup: <span>LABEL</span><p>text</p>
  buildModalSection(label, text, cls) {
    const section = document.createElement('section');
    section.className = 'content-section';

    const labelEl = document.createElement('span');
    labelEl.className = cls;
    labelEl.textContent = label;

    const textEl = document.createElement('p');
    textEl.textContent = text;

    section.appendChild(labelEl);
    section.appendChild(textEl);
    return section;
  }

  renderBubbleContent() {
    const contentEl = this.bubbleShadow.getElementById('sg-bubble-content');
    const footerEl = this.bubbleShadow.getElementById('sg-bubble-footer');
    contentEl.innerHTML = '';
    contentEl.classList.remove('alert-state');

    if (this.state === 'checking') {
      footerEl.style.display = 'none';
      const status = document.createElement('p');
      status.textContent = 'Analyzing with AI...';
      contentEl.appendChild(status);
      return;
    }

    if (this.state === 'verdict' && this.pages.length) {
      const page = this.pages[this.currentPage];

      // Matches designs/buble.html's exact markup:
      // <span class="claim">CLAIM: </span> &nbsp; text
      const labelEl = document.createElement('span');
      labelEl.className = page.cls;
      labelEl.textContent = page.label + ': ';
      contentEl.appendChild(labelEl);
      contentEl.appendChild(document.createTextNode('  '));
      contentEl.appendChild(document.createTextNode(page.text));

      if (this.pages.length > 1) {
        footerEl.style.display = 'flex';
        this.renderPagination();
      } else {
        footerEl.style.display = 'none';
      }
      return;
    }

    // Default: alert state (initial flag, or error retry)
    footerEl.style.display = 'none';
    contentEl.classList.add('alert-state');

    const reasonEl = document.createElement('span');
    reasonEl.className = 'claim';
    reasonEl.textContent = this.alertReason;
    contentEl.appendChild(reasonEl);

    const msgEl = document.createElement('p');
    msgEl.textContent = this.alertMessage || '';
    contentEl.appendChild(msgEl);

    // No text-based Ollama fact-check applies to a binary AI-image verdict.
    if (this.detectionType === 'ai-media') return;

    const learnBtn = document.createElement('button');
    learnBtn.className = 'btn';
    learnBtn.type = 'button';
    learnBtn.textContent = this.state === 'checking' ? 'Checking...' : 'Learn more';
    learnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.learnMore();
    });
    contentEl.appendChild(learnBtn);
  }

  renderPagination() {
    const dotsEl = this.bubbleShadow.getElementById('sg-bubble-pagination');
    dotsEl.innerHTML = '';
    this.pages.forEach((_, i) => {
      const dot = document.createElement('span');
      if (i === this.currentPage) dot.className = 'active';
      dot.dataset.index = String(i);
      dotsEl.appendChild(dot);
    });

    this.bubbleShadow.getElementById('sg-bubble-prev').disabled = this.currentPage === 0;
    this.bubbleShadow.getElementById('sg-bubble-next').disabled = this.currentPage === this.pages.length - 1;
  }

  goToPage(idx) {
    if (!this.pages.length) return;
    this.currentPage = Math.max(0, Math.min(idx, this.pages.length - 1));
    this.renderBubbleContent();
  }

  prevPage() {
    this.goToPage(this.currentPage - 1);
  }

  nextPage() {
    this.goToPage(this.currentPage + 1);
  }

  flag(text, detectionType, message, element) {
    const now = Date.now();
    if (now - this.lastAlertTime < this.globalCooldown) return;
    if (this.flaggedElements.has(element)) return;
    // Don't clobber an in-flight or just-delivered analysis the user is currently looking at.
    if (this.container.classList.contains('peeking') && (this.state === 'checking' || this.state === 'verdict')) return;

    this.lastAlertTime = now;
    this.flaggedElements.add(element);
    this.currentFlaggedText = text;
    this.currentVerdict = '';
    this.pages = [];
    this.currentPage = 0;
    this.state = 'alert';
    this.detectionType = detectionType;

    if (detectionType === 'toxicity') {
      this.setSprite('scared');
      this.alertReason = '😨 Violent Language';
    } else if (detectionType === 'misinformation') {
      this.setSprite('suspicious');
      this.alertReason = '🤔 Possible Misinformation';
    } else if (detectionType === 'both') {
      this.setSprite('scared');
      this.alertReason = '⚠️ Toxicity + Misinformation';
    } else if (detectionType === 'ai-media') {
      this.setSprite('shocked');
      this.alertReason = '🤖 AI-Generated Media';
    }

    this.alertMessage = message;

    this.bubbleShadow.getElementById('sg-bubble-title').textContent = this.getDetectionMeta().label;
    this.renderBubbleContent();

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
    this.renderBubbleContent();

    chrome.runtime.sendMessage({
      action: 'fetchVerdict',
      text: this.currentFlaggedText
    }, (response) => {
      if (response && response.verdict) {
        this.currentVerdict = response.verdict;

        // Verdict is parsed out but never rendered -- the user decides for themselves.
        const parts = this.splitVerdict(response.verdict);
        this.pages = [];
        if (parts.claim) this.pages.push({ label: 'CLAIM', text: parts.claim, cls: 'claim' });
        if (parts.finding) this.pages.push({ label: 'FINDING', text: parts.finding, cls: 'finding' });
        this.currentPage = 0;

        if (this.pages.length) {
          this.state = 'verdict';
        } else {
          this.state = 'alert';
          this.alertMessage = 'No details available. Try again.';
        }
      } else {
        this.state = 'alert';
        this.alertMessage = 'Error checking. Try again.';
        this.setSprite(this.detectionType === 'toxicity' ? 'scared' : 'suspicious');
      }
      this.renderBubbleContent();
    });
  }

  splitVerdict(raw) {
    // Strip numbered-list markers ("1. ", "2. ", "3. ") wherever they occur, not just at
    // line starts -- otherwise a marker like "2." reads as its own sentence (ends in ".",
    // followed by a capitalized word) and the fallback splitter below chops it off on its
    // own, leaving e.g. finding === "2.".
    const cleaned = raw.replace(/\*\*/g, '').replace(/(^|\s)\d+\.\s+/g, '$1').trim();

    // Prefer explicit "Claim:"/"Finding:"/"Verdict:" labels if the model included them,
    // whether they're on their own line or just start a new sentence in one paragraph.
    const labelRe = /(?:^|\n|[.!?]\s+)\s*(claim|finding|verdict)\s*:\s*/gi;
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
      .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
      .map(s => s.trim())
      .filter(Boolean);

    return {
      claim: sentences[0] || cleaned,
      finding: sentences[1] || '',
      verdict: sentences.slice(2).join(' '),
    };
  }
}

window.mascot = new Mascot();
