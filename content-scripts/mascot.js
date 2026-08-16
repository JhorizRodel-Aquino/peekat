class Mascot {
  constructor() {
    this.state = 'calm'; // calm, alert, checking, verdict
    this.detectionType = null; // 'toxicity', 'misinformation', 'ai-media', 'multi'
    this.queue = []; // [{ element, text, signals, severity, isVisible }, ...] -- never evicted, see processQueue()
    this.flaggedElements = new Set(); // elements ever enqueued, so nothing is flagged twice
    this.verdictByElement = new WeakMap(); // element -> stored verdict data, for reopenFlag()
    this.verdictByFingerprint = new Map(); // content fingerprint -> stored verdict data, survives DOM node replacement (virtualized feeds unmount/remount the same logical post under a brand new element)
    this.currentEntry = null; // the queue entry currently being shown, if any
    this.currentElement = null; // which flagged page element is currently displayed, from either the queue or a reopened highlight -- see reopenFlag()
    this.currentFlaggedText = '';
    this.currentVerdict = '';
    this.currentImageUrl = null; // the flagged image's src, when the current alert has an ai-media signal (solo or part of a multi) -- drives the reverse-image-search button
    this.alertReason = '';
    this.alertMessage = '';
    this.pages = []; // [{ label: 'CLAIM', text, cls: 'claim' }, ...] -- verdict is deliberately never added here. Full/unsplit -- the modal renders this directly since it scrolls fine on its own.
    this.bubblePages = []; // same content as this.pages, but long sections split into continuation pages that each fit the bubble's fixed-height box (see _paginateBubbleText) -- the bubble renders this instead, no internal scrollbar.
    this.currentPage = 0;
    this.isSelectionAnalysis = false; // true only for analyzeNow() -- a deliberate user-selected-text query, distinct from an auto-flagged post; drives the bubble/modal title via getDetectionMeta()
    // Popup-controlled settings -- these provisional defaults apply
    // immediately (fail-open, never block a first paint on an async read)
    // and get overwritten the moment the real chrome.storage.sync value
    // resolves, see init()/_applySettings().
    this.enabled = true;
    this.highlightEnabled = true;
    this.meerkatPosition = 'right';
    this.init();
  }

  init() {
    this.buildIcon();
    this.buildHiGreeting();
    this.buildNub();
    this.buildSearchDrawer();
    this.buildBubble();
    this.buildModal();
    this.buildHighlightStyles();

    this.container.addEventListener('click', () => this.toggleBubble());

    // Delegated so it keeps working for highlighted elements added to the page
    // after this listener is attached -- no per-element listener bookkeeping.
    document.addEventListener('click', (e) => {
      const flagged = e.target.closest && e.target.closest('.sg-flagged');
      if (flagged) this.reopenFlag(flagged);
    });

    // Popup settings -- read once on load, then kept live so toggling in the
    // popup takes effect immediately without needing a page reload.
    const SETTINGS_DEFAULTS = { enabled: true, highlightEnabled: true, meerkatPosition: 'right' };
    chrome.storage.sync.get(SETTINGS_DEFAULTS, (settings) => this._applySettings(settings));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      if (!('enabled' in changes) && !('highlightEnabled' in changes) && !('meerkatPosition' in changes)) return;

      // The hi greeting is specifically for the moment you actually flip the
      // popup's toggle on (an observed off->on transition), not something
      // that should replay on every ordinary page load where it's already
      // enabled -- that'd get old fast.
      if ('enabled' in changes && changes.enabled.newValue === true && changes.enabled.oldValue !== true) {
        this._playHiGreeting();
      }

      this._applySettings({
        enabled: 'enabled' in changes ? changes.enabled.newValue : this.enabled,
        highlightEnabled: 'highlightEnabled' in changes ? changes.highlightEnabled.newValue : this.highlightEnabled,
        meerkatPosition: 'meerkatPosition' in changes ? changes.meerkatPosition.newValue : this.meerkatPosition,
      });
    });
  }

  // Applies the popup's settings to the live page -- called once on load and
  // again on every live change via chrome.storage.onChanged.
  _applySettings({ enabled, highlightEnabled, meerkatPosition }) {
    this.enabled = enabled;
    this.highlightEnabled = highlightEnabled;
    this.meerkatPosition = meerkatPosition;

    document.documentElement.classList.toggle('sg-highlights-off', !highlightEnabled);
    this.container.classList.toggle('pos-left', meerkatPosition === 'left');
    this.hiContainer.classList.toggle('pos-left', meerkatPosition === 'left');
    this.nub.classList.toggle('pos-left', meerkatPosition === 'left');

    // Turning the extension off should get it out of the way immediately,
    // not just stop future flags -- dismiss whatever's currently showing.
    if (!enabled && this.container.classList.contains('peeking')) {
      this._dismissCurrent();
    }
    if (!enabled && this._nubOpen) {
      this._closeNub();
    }
    this._updateNubVisibility();
  }

  // Marks a flagged DOM element on the host page itself (not scoped to a shadow
  // root -- these classes need to reach real page content) so a flag survives
  // being dismissed/superseded in the queue. Clicking a marked element re-opens
  // its stored verdict via reopenFlag().
  buildHighlightStyles() {
    const style = document.createElement('style');
    style.textContent = `
      .sg-flagged {
        outline: 1.5px solid #FF9F1C !important;
        outline-offset: 2px;
        border-radius: 4px;
        cursor: pointer;
      }
      .sg-flagged--multi,
      .sg-flagged--toxicity { outline-color: #E63946 !important; }
      .sg-flagged--ai-media { outline-color: #6C5CE7 !important; }
      .sg-flagged--misinformation { outline-color: #FF9F1C !important; }
      /* Popup's "Highlight Borders" toggle -- hides the border only, leaves
         the underlying verdict data (WeakMap/fingerprint) and reopen-on-click
         behavior untouched so it's a purely visual, instantly-reversible
         switch rather than something that needs to re-flag anything. */
      html.sg-highlights-off .sg-flagged {
        outline: none !important;
        cursor: auto;
      }
    `;
    document.head.appendChild(style);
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
      /* Wrapper only -- sized to shrink-wrap the sprite img inside it
         (display: inline-block, no fixed box of its own) so it can also
         host the bubble panel as a sibling, which an <img> itself can't
         render as a child. Positioning/animation/z-index all live here;
         the sprite img underneath just draws at its own natural aspect
         ratio, nothing more. */
      #social-guard-mascot {
        position: fixed;
        bottom: 0;
        right: 0;
        --sg-dir: 1; /* 1 = anchored right (off-screen to the right when hidden), -1 = left. Popup's position toggle flips this via .pos-left below -- every keyframe here reads it instead of a hardcoded sign, so left/right share the same animations mirrored, not duplicated. */
        display: inline-block;
        transform-origin: bottom right;
        transform: translateX(calc(var(--sg-dir) * 120%));
        z-index: 999999;
        cursor: pointer;
      }
      #social-guard-mascot.pos-left {
        right: auto;
        left: 0;
        --sg-dir: -1;
        transform-origin: bottom left;
      }
      /* The animation direction already mirrors via --sg-dir, but the
         artwork itself doesn't -- without this the character would face
         away from the page instead of toward it once moved to the left. */
      #social-guard-mascot.pos-left #social-guard-mascot-sprite {
        transform: scaleX(-1);
      }
      #social-guard-mascot:hover {
        filter: brightness(1.05);
      }
      #social-guard-mascot-sprite {
        display: block;
        height: 120px;
        width: auto;
      }

      /* Per-emotion entry/exit animations -- timings and keyframes copied
         from designs/meerkat.html (shocked=fast, suspicious=slide,
         scared=slowfreeze). thinking/happy/sad intentionally have none
         -- they're swapped onto the character while it's already on screen
         from the alert stage, not a fresh entry. Positioned at bottom:0/
         right:0 per meerkat.html's base rule -- its per-image dvh offsets
         there are only to stack the demo previews side by side. */
      @keyframes fast-peek {
        0%   { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
        50%  { transform: translateX(0%) rotate(0deg); }
        60%  { transform: translateX(calc(var(--sg-dir) * 4%)) rotate(calc(var(--sg-dir) * 6deg)); }
        70%  { transform: translateX(calc(var(--sg-dir) * -3%)) rotate(calc(var(--sg-dir) * -5deg)); }
        80%  { transform: translateX(calc(var(--sg-dir) * 2%)) rotate(calc(var(--sg-dir) * 3deg)); }
        90%  { transform: translateX(calc(var(--sg-dir) * -1%)) rotate(calc(var(--sg-dir) * -2deg)); }
        100% { transform: translateX(0%) rotate(0deg); }
      }
      @keyframes fast-hide {
        0%   { transform: translateX(0%) rotate(0deg); }
        10%  { transform: translateX(calc(var(--sg-dir) * -1%)) rotate(calc(var(--sg-dir) * 2deg)); }
        20%  { transform: translateX(calc(var(--sg-dir) * 2%)) rotate(calc(var(--sg-dir) * -3deg)); }
        30%  { transform: translateX(calc(var(--sg-dir) * -3%)) rotate(calc(var(--sg-dir) * 5deg)); }
        40%  { transform: translateX(calc(var(--sg-dir) * 4%)) rotate(calc(var(--sg-dir) * -6deg)); }
        50%  { transform: translateX(0%) rotate(0deg); }
        100% { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
      }
      @keyframes slide-peek {
        0%   { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
        100% { transform: translateX(0%) rotate(0deg); }
      }
      @keyframes slide-hide {
        0%   { transform: translateX(0%) rotate(0deg); }
        100% { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
      }
      @keyframes slowfreeze-peek {
        0%   { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
        45%  { transform: translateX(calc(var(--sg-dir) * 50%)) rotate(calc(var(--sg-dir) * -18deg)); }
        55%  { transform: translateX(calc(var(--sg-dir) * 50%)) rotate(calc(var(--sg-dir) * -18deg)); }
        100% { transform: translateX(0%) rotate(0deg); }
      }
      @keyframes slowfreeze-hide {
        0%   { transform: translateX(0%) rotate(0deg); }
        45%  { transform: translateX(calc(var(--sg-dir) * 50%)) rotate(calc(var(--sg-dir) * -18deg)); }
        55%  { transform: translateX(calc(var(--sg-dir) * 50%)) rotate(calc(var(--sg-dir) * -18deg)); }
        100% { transform: translateX(calc(var(--sg-dir) * 100%)) rotate(0deg); }
      }
      .anim-fast-peek       { animation: fast-peek 0.5s ease-out forwards; }
      .anim-fast-hide       { animation: fast-hide 0.5s ease-in forwards; }
      .anim-slide-peek      { animation: slide-peek 1s ease-in-out forwards; }
      .anim-slide-hide      { animation: slide-hide 1s ease-in-out forwards; }
      .anim-slowfreeze-peek { animation: slowfreeze-peek 2.2s ease-in-out forwards; }
      .anim-slowfreeze-hide { animation: slowfreeze-hide 2s ease-in-out forwards; }
    `;
    document.head.appendChild(style);

    this.container = document.createElement('div');
    this.container.id = 'social-guard-mascot';
    document.body.appendChild(this.container);

    this.spriteImg = document.createElement('img');
    this.spriteImg.id = 'social-guard-mascot-sprite';
    this.container.appendChild(this.spriteImg);
  }

  setSprite(type) {
    this.spriteImg.src = chrome.runtime.getURL(`assets/meerkat/${type}.png`);
  }

  // ==========================================================================
  // HI GREETING -- a one-shot "hello" shown whenever the extension becomes
  // active (see _playHiGreeting), entirely separate from the alert
  // character/queue. Positioning and the bounce-peek/bounce-hide animation
  // are copied from designs/meerkat.html's #img1 -- a jauntier tilted,
  // vertically-nudged pose, deliberately different from the alert
  // character's flush bottom-right anchor. Same --sg-dir mirroring trick as
  // buildIcon() so it also flips correctly for the left position.
  // ==========================================================================

  buildHiGreeting() {
    const style = document.createElement('style');
    style.textContent = `
      #social-guard-mascot-hi {
        position: fixed;
        bottom: 0;
        right: 0;
        --sg-dir: 1;
        display: inline-block;
        pointer-events: none; /* a greeting, not interactive */
        transform-origin: bottom right;
        rotate: -15deg;
        /* 122%, not 120% -- the -15deg tilt makes the rotated bounding box
           slightly wider than the plain translateX% accounts for, leaving
           a sliver visible at rest with exactly 120%. */
        transform: translateX(calc(var(--sg-dir) * 122%)) translateY(15%);
        z-index: 999999;
      }
      #social-guard-mascot-hi.pos-left {
        right: auto;
        left: 0;
        --sg-dir: -1;
        transform-origin: bottom left;
        rotate: 15deg;
      }
      #social-guard-mascot-hi-sprite {
        display: block;
        height: 144px;
        width: auto;
      }
      #social-guard-mascot-hi.pos-left #social-guard-mascot-hi-sprite {
        transform: scaleX(-1);
      }
      @keyframes hi-bounce-peek {
        0%   { transform: translateX(calc(var(--sg-dir) * 122%)) rotate(0deg) translateY(15%); }
        60%  { transform: translateX(calc(var(--sg-dir) * 35%)) rotate(calc(var(--sg-dir) * -10deg)) translateY(15%); }
        100% { transform: translateX(calc(var(--sg-dir) * 40%)) rotate(calc(var(--sg-dir) * -8deg)) translateY(15%); }
      }
      @keyframes hi-bounce-hide {
        0%   { transform: translateX(calc(var(--sg-dir) * 40%)) rotate(calc(var(--sg-dir) * -8deg)) translateY(15%); }
        40%  { transform: translateX(calc(var(--sg-dir) * 35%)) rotate(calc(var(--sg-dir) * -13deg)) translateY(15%); }
        100% { transform: translateX(calc(var(--sg-dir) * 122%)) rotate(0deg) translateY(15%); }
      }
      .anim-hi-bounce-peek { animation: hi-bounce-peek 0.8s cubic-bezier(.36,1.5,.64,1) forwards; }
      .anim-hi-bounce-hide { animation: hi-bounce-hide 0.6s ease-in forwards; }
    `;
    document.head.appendChild(style);

    this.hiContainer = document.createElement('div');
    this.hiContainer.id = 'social-guard-mascot-hi';
    document.body.appendChild(this.hiContainer);

    this.hiSpriteImg = document.createElement('img');
    this.hiSpriteImg.id = 'social-guard-mascot-hi-sprite';
    this.hiSpriteImg.src = chrome.runtime.getURL('assets/meerkat/hi.png');
    this.hiContainer.appendChild(this.hiSpriteImg);
  }

  // One-shot: peeks in, holds briefly (matches meerkat.html's own
  // visibleHold), then retreats. Never loops -- meerkat.html's repeating
  // cycle is a demo-page-only visualization aid, not the real behavior.
  _playHiGreeting() {
    this.hiContainer.classList.remove('anim-hi-bounce-hide');
    void this.hiContainer.offsetWidth; // force reflow so this restarts even if already mid-animation
    this.hiContainer.classList.add('anim-hi-bounce-peek');

    const onPeekEnd = (e) => {
      if (e.target !== this.hiContainer) return;
      this.hiContainer.removeEventListener('animationend', onPeekEnd);
      setTimeout(() => {
        this.hiContainer.classList.remove('anim-hi-bounce-peek');
        void this.hiContainer.offsetWidth;
        this.hiContainer.classList.add('anim-hi-bounce-hide');
      }, 1200);
    };
    this.hiContainer.addEventListener('animationend', onPeekEnd);
  }

  // ==========================================================================
  // NUB -- a small, always-visible, separate element (never off-screen like
  // the alert character or hi greeting) so there's a permanent entry point
  // regardless of alert state. Clicking it drives the SAME hiContainer/
  // hi-bounce animation already built above, just toggled open/stays open
  // (not the enable-greeting's one-shot auto-hide), with a small menu
  // anchored to the nub itself, not hiContainer -- hiContainer carries its
  // own base tilt (rotate: -15deg/15deg), and a menu nested inside it would
  // inherit that rotation's effect on its own position, not just its
  // content's angle. The nub has no rotation, so anchoring there sidesteps
  // that entirely, and reads more intuitively anyway (attached to the
  // button actually clicked). Only closes via clicking the nub again --
  // same "never dismiss on an outside click" rule the alert character
  // itself follows.
  // ==========================================================================

  buildNub() {
    const style = document.createElement('style');
    style.textContent = `
      /* Wrapper only, same reasoning as #social-guard-mascot itself -- no
         fixed box/background to be off-center within, just shrink-wraps
         the sprite img at its own natural size. Also hosts the menu below
         as an absolutely-positioned child. */
      #social-guard-mascot-nub {
        position: fixed;
        /* Same y-axis as the character (bottom:0, matching hiContainer/
           #social-guard-mascot's own base) -- safe to share since the nub
           always hides while the character is showing, never both on
           screen at once. */
        bottom: 0;
        right: 12px;
        --sg-dir: 1;
        display: inline-block;
        cursor: pointer;
        z-index: 999998;
      }
      #social-guard-mascot-nub.pos-left {
        right: auto;
        left: 12px;
        --sg-dir: -1;
      }
      /* Hidden (not display:none -- that would also collapse nubMenu,
         which is a child of it and needs to keep rendering) while the hi
         character/menu is showing -- see _openNub/_closeNub. */
      #social-guard-mascot-nub.sg-nub-hidden {
        visibility: hidden;
      }
      /* Opacity lives on the sprite itself, not the #social-guard-mascot-nub
         wrapper above -- that wrapper also hosts nubMenu as a child, and
         CSS opacity compounds onto the whole subtree, which was fading the
         menu/buttons too when it was only meant to make the icon
         low-profile. */
      #social-guard-mascot-nub-sprite {
        display: block;
        height: 44px;
        width: auto;
        opacity: 0.45;
        transition: opacity 0.15s ease;
        /* -30deg by default, 30deg mirrored on the left (opposite sign from
           every other --sg-dir usage in this file, which is +N on the
           right/-N on the left -- this one's intentionally reversed per
           direct instruction). */
        rotate: calc(var(--sg-dir) * -30deg);
      }
      #social-guard-mascot-nub:hover #social-guard-mascot-nub-sprite {
        opacity: 1;
      }
      /* hiContainer itself is pointer-events:none (a greeting, not
         interactive) except while the nub-triggered menu is open, when it
         becomes the click-to-close target since the nub itself is hidden. */
      #social-guard-mascot-hi.nub-active {
        pointer-events: auto;
        cursor: pointer;
      }

      /* Anchored to the NUB itself, not the hi character -- the hi
         character carries its own -15deg/15deg base tilt (see
         buildHiGreeting), and a child inside a rotated parent inherits that
         tilt's effect on its own position, not just its content's angle.
         Counter-rotating the menu would fix the buttons' own orientation
         but not the fact the whole menu swings around the parent's
         rotation origin. Anchoring to the (unrotated) nub sidesteps the
         problem entirely, and reads more intuitively anyway -- it's
         attached to the button you actually clicked. */
      #social-guard-mascot-nub-menu {
        position: absolute;
        /* Vertically level with the character now that the nub shares its
           y-axis (bottom:0) -- tuned against live measurements of the
           character's actual rendered position, not guessed. */
        bottom: 27px;
        right: 100%;
        margin-right: 35px;
        display: none;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
      }
      #social-guard-mascot-nub.pos-left #social-guard-mascot-nub-menu {
        right: auto;
        left: 100%;
        margin-right: 0;
        margin-left: 35px;
        align-items: flex-start;
      }
      #social-guard-mascot-nub-menu.visible {
        display: flex;
        /* visibility inherits from the now-hidden nub parent -- override it
           back on so the menu itself still renders. */
        visibility: visible;
      }
      /* The form view (textarea/input + submit, below) wants its fields
         stretched full-width instead of right/left-aligned like the plain
         button pair. */
      #social-guard-mascot-nub-menu.sg-nub-form-mode {
        align-items: stretch;
      }
      #social-guard-mascot-nub-menu button.sg-nub-action {
        display: flex;
        align-items: center;
        justify-content: center;
        line-height: normal;
        font-family: 'Anek Tamil', sans-serif;
        font-weight: 700;
        font-size: 13px;
        border: none;
        border-radius: 10px;
        padding: 10px 16px;
        cursor: pointer;
        color: #fff;
        white-space: nowrap;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
      }
      #social-guard-mascot-nub-menu .sg-nub-analyze { background: #173B6C; }
      #social-guard-mascot-nub-menu .sg-nub-websearch { background: #FF9F1C; }
      #social-guard-mascot-nub-menu textarea,
      #social-guard-mascot-nub-menu input[type="text"] {
        font-family: 'Anek Tamil', sans-serif;
        font-size: 13px;
        border: 1px solid #dfe6ee;
        border-radius: 10px;
        padding: 8px 10px;
        width: 220px;
        box-sizing: border-box;
        resize: none;
      }
      /* Still scrollable (arrow keys, mouse wheel) -- just no visible
         scrollbar track/thumb cluttering a small textarea. */
      #social-guard-mascot-nub-menu textarea {
        scrollbar-width: none;
      }
      #social-guard-mascot-nub-menu textarea::-webkit-scrollbar {
        display: none;
      }
      #social-guard-mascot-nub-menu .sg-nub-submit {
        display: flex;
        align-items: center;
        justify-content: center;
        line-height: normal;
        font-family: 'Anek Tamil', sans-serif;
        font-weight: 700;
        font-size: 13px;
        border: none;
        border-radius: 10px;
        padding: 8px 14px;
        cursor: pointer;
        color: #fff;
        background: #173B6C;
        align-self: flex-end;
      }
    `;
    document.head.appendChild(style);

    this.nub = document.createElement('div');
    this.nub.id = 'social-guard-mascot-nub';
    document.body.appendChild(this.nub);

    this.nubSprite = document.createElement('img');
    this.nubSprite.id = 'social-guard-mascot-nub-sprite';
    this.nubSprite.src = chrome.runtime.getURL('assets/meerkat/meerkat-paw-print.png');
    this.nub.appendChild(this.nubSprite);

    this.nubMenu = document.createElement('div');
    this.nubMenu.id = 'social-guard-mascot-nub-menu';
    this.nub.appendChild(this.nubMenu);

    // Without this, a click anywhere inside the menu (typing in the
    // textarea/input, not just the action buttons -- which already stop
    // their own propagation) bubbles up to the nub's own click listener
    // below and incorrectly toggles it closed. The only way to close is
    // clicking the nub (or the hi character once it's open) directly.
    this.nubMenu.addEventListener('click', (e) => e.stopPropagation());

    this.nub.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleNub();
    });

    // The nub itself hides while the hi character is showing (see
    // _openNub) -- hiContainer becomes the close target instead, same
    // "click the character to dismiss" rule the alert character follows.
    // Guarded by _nubOpen so this doesn't make the plain one-shot enable-
    // greeting (_playHiGreeting) clickable too -- only the nub-triggered
    // reveal should be.
    this.hiContainer.addEventListener('click', (e) => {
      if (!this._nubOpen) return;
      e.stopPropagation();
      this._closeNub();
    });

    this._nubOpen = false;
    this._renderNubButtons();
  }

  _renderNubButtons() {
    this.nubMenu.innerHTML = '';
    this.nubMenu.classList.remove('sg-nub-form-mode');

    const analyzeBtn = document.createElement('button');
    analyzeBtn.type = 'button';
    analyzeBtn.className = 'sg-nub-action sg-nub-analyze';
    analyzeBtn.textContent = 'Peekat Search';
    analyzeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._renderNubAnalyzeForm();
    });

    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'sg-nub-action sg-nub-websearch';
    searchBtn.textContent = 'Web Search';
    searchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._renderNubSearchForm();
    });

    this.nubMenu.appendChild(analyzeBtn);
    this.nubMenu.appendChild(searchBtn);
  }

  // Textarea -> the exact same analyzeNow() the right-click "Analyze with
  // Peekat" context menu already calls -- just sourced from typed text
  // instead of getSelectionText(). No separate display logic: this hands
  // off entirely to the alert character's existing bubble/modal.
  _renderNubAnalyzeForm() {
    this.nubMenu.innerHTML = '';
    this.nubMenu.classList.add('sg-nub-form-mode');

    const textarea = document.createElement('textarea');
    textarea.rows = 3;
    textarea.placeholder = 'Paste or type text to analyze...';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'sg-nub-submit';
    submitBtn.textContent = 'Analyze';
    submitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = textarea.value.trim();
      if (!text) return;
      this._closeNub();
      this.analyzeNow(text.substring(0, 500));
    });

    this.nubMenu.appendChild(textarea);
    this.nubMenu.appendChild(submitBtn);
    textarea.focus();
  }

  // Text input -> the new /search relay (raw, un-reasoned results) -> the
  // search drawer. Distinct from Peekat Search: no claim/finding framing,
  // just a literal list of results to browse, same as any classic search.
  _renderNubSearchForm() {
    this.nubMenu.innerHTML = '';

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Search the web...';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'sg-nub-submit';
    submitBtn.textContent = 'Search';

    const doSearch = () => {
      const query = input.value.trim();
      if (!query) return;
      this._closeNub();
      this.performWebSearch(query);
    };
    submitBtn.addEventListener('click', (e) => { e.stopPropagation(); doSearch(); });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.stopPropagation();
      doSearch();
    });

    this.nubMenu.appendChild(input);
    this.nubMenu.appendChild(submitBtn);
    input.focus();
  }

  toggleNub() {
    if (this._nubOpen) this._closeNub();
    else this._openNub();
  }

  // The nub must never be visible/clickable at the same time as an active
  // (or entering) alert -- both wanting the same screen space is exactly
  // the overlap bug this fixes. Single source of truth for "should the nub
  // be hidden right now", called from every place either condition changes
  // (including the popup's Extension Active toggle going off).
  _updateNubVisibility() {
    const shouldHide = !this.enabled || this._nubOpen || this.container.classList.contains('peeking');
    this.nub.classList.toggle('sg-nub-hidden', shouldHide);
  }

  _openNub() {
    this._nubOpen = true;
    this._renderNubButtons();
    this.nubMenu.classList.add('visible');
    this._updateNubVisibility(); // the hi character is the close target while open, not the nub
    this.hiContainer.classList.add('nub-active');

    this.hiContainer.classList.remove('anim-hi-bounce-hide');
    void this.hiContainer.offsetWidth; // force reflow so this (re)starts cleanly
    this.hiContainer.classList.add('anim-hi-bounce-peek');
  }

  _closeNub() {
    this._nubOpen = false;
    this.nubMenu.classList.remove('visible');
    this._updateNubVisibility();
    this.hiContainer.classList.remove('nub-active');

    this.hiContainer.classList.remove('anim-hi-bounce-peek');
    void this.hiContainer.offsetWidth;
    this.hiContainer.classList.add('anim-hi-bounce-hide');

    // Anything that queued up while the nub tool had the user's attention
    // gets a chance to show now that it's closed.
    this.processQueue();
  }

  // ==========================================================================
  // SEARCH DRAWER -- Web Search results, deliberately NOT the modal: a list
  // of results to browse is a sidebar pattern, not a single-answer dialog
  // (that's what the verdict modal already is). Slides in from an edge and
  // coexists with the page underneath rather than covering it, unlike the
  // modal's full backdrop. Shadow-hosted for the same reason the bubble/
  // modal are -- a surface with this much content needs isolation from
  // whatever CSS the host page throws at it, unlike the tiny nub/hi widgets.
  // ==========================================================================

  buildSearchDrawer() {
    this.drawerHost = document.createElement('div');
    this.drawerHost.id = 'social-guard-search-drawer-host';
    document.body.appendChild(this.drawerHost);

    const shadow = this.drawerHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${this.fontFaceCSS()}</style>
      <style>
        .drawer {
          position: fixed;
          top: 0;
          right: 0;
          height: 100vh;
          width: 340px;
          max-width: 90vw;
          background: #fff;
          box-shadow: -4px 0 16px rgba(0, 0, 0, 0.15);
          transform: translateX(100%);
          transition: transform 0.3s ease;
          /* Above the modal backdrop (1000000) on purpose -- otherwise the
             modal's own backdrop-filter blur (which samples everything
             painted behind it in the stacking order) washes out the drawer
             too whenever both are open at once. */
          z-index: 1000001;
          display: flex;
          flex-direction: column;
          font-family: 'Anek Tamil', sans-serif;
        }
        .drawer.open {
          transform: translateX(0);
        }
        .drawer-header {
          background: #173B6C;
          padding: 14px 18px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-shrink: 0;
        }
        .drawer-header span {
          color: #FF9F1C;
          font-family: 'Itim', cursive;
          font-size: 18px;
        }
        .drawer-header button {
          background: #415471;
          border: none;
          border-radius: 50%;
          color: #fff;
          width: 26px;
          height: 26px;
          cursor: pointer;
          font-size: 15px;
          line-height: 1;
        }
        .drawer-body {
          padding: 16px 18px;
          overflow-y: auto;
          flex: 1;
          scrollbar-width: thin;
          scrollbar-color: #C9D6E5 transparent;
        }
        .drawer-body::-webkit-scrollbar {
          width: 6px;
        }
        .drawer-body::-webkit-scrollbar-thumb {
          background: #C9D6E5;
          border-radius: 3px;
        }
        /* A sibling of drawer-body, not nested inside it -- same as the
           modal's footer-bg being a direct child of .modal rather than
           .modal-content, so it stays pinned at the bottom of the whole
           panel instead of scrolling away with the results list. */
        .drawer-footer-bg {
          width: 100%;
          position: absolute;
          bottom: 0;
          left: 0;
          z-index: -1;
        }
        .result-card {
          background: #F9F9F9;
          border: 1px solid #F1F1F1;
          border-radius: 12px;
          padding: 12px 14px;
          margin-bottom: 12px;
          cursor: pointer;
        }
        .result-card .result-title {
          display: block;
          color: #173B6C;
          font-weight: 700;
          font-size: 14px;
          text-decoration: none;
          overflow-wrap: break-word;
        }
        .result-card p {
          color: #4E4E4E;
          font-size: 12.5px;
          margin: 6px 0 0 0;
          overflow-wrap: break-word;
        }
        .result-empty {
          color: #8a95a5;
          font-size: 13px;
          text-align: center;
          padding: 30px 10px;
        }
        /* Result page mode -- clicking a card loads its URL right here
           instead of leaving the drawer, so the host tab never navigates. */
        .drawer-body.iframe-mode {
          padding: 0;
          display: flex;
          flex-direction: column;
        }
        .iframe-backbar {
          flex-shrink: 0;
          padding: 10px 14px;
          border-bottom: 1px solid #F1F1F1;
        }
        .iframe-backbar button {
          background: none;
          border: none;
          color: #173B6C;
          font-family: 'Anek Tamil', sans-serif;
          font-weight: 700;
          font-size: 13px;
          cursor: pointer;
          padding: 0;
        }
        .drawer-body.iframe-mode iframe {
          flex: 1;
          width: 100%;
          border: none;
          display: block;
        }
        .iframe-fallback {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          padding: 24px;
          gap: 14px;
        }
        .iframe-fallback img {
          width: 72px;
          height: auto;
        }
        .iframe-fallback p {
          color: #4E4E4E;
          font-size: 13px;
          line-height: 1.5;
          margin: 0;
          max-width: 240px;
        }
        .iframe-fallback button {
          background: #FF9F1C;
          border: none;
          border-radius: 999px;
          color: #173B6C;
          font-family: 'Anek Tamil', sans-serif;
          font-weight: 700;
          font-size: 13px;
          padding: 9px 20px;
          cursor: pointer;
        }
        .drawer-searchbar {
          flex-shrink: 0;
          display: flex;
          gap: 8px;
          padding: 12px 18px;
          border-bottom: 1px solid #F1F1F1;
        }
        .drawer-searchbar input {
          flex: 1;
          min-width: 0;
          background: #fff;
          border: 1px solid #dfe6ee;
          border-radius: 999px;
          padding: 7px 14px;
          font-family: 'Anek Tamil', sans-serif;
          font-size: 13px;
          color: #4E4E4E;
          outline: none;
        }
        .drawer-searchbar input:focus {
          border-color: #173B6C;
        }
        .drawer-searchbar button {
          flex-shrink: 0;
          background: #173B6C;
          border: none;
          border-radius: 999px;
          color: #fff;
          font-family: 'Anek Tamil', sans-serif;
          font-weight: 700;
          font-size: 13px;
          padding: 7px 16px;
          cursor: pointer;
        }
      </style>
      <div class="drawer" id="sg-drawer">
        <div class="drawer-header">
          <span>Web Search</span>
          <button id="sg-drawer-close" type="button" aria-label="Close">&times;</button>
        </div>
        <div class="drawer-searchbar">
          <input type="text" id="sg-drawer-search-input" placeholder="Search the web...">
          <button id="sg-drawer-search-btn" type="button">Search</button>
        </div>
        <div class="drawer-body" id="sg-drawer-body"></div>
        <img class="drawer-footer-bg" id="sg-drawer-footer-bg" alt="">
      </div>
    `;

    this.drawerShadow = shadow;
    shadow.getElementById('sg-drawer-footer-bg').src = chrome.runtime.getURL('assets/footer-design.png');
    shadow.getElementById('sg-drawer-close').addEventListener('click', () => this.closeSearchDrawer());

    // Persistent -- lives outside drawer-body so it survives every
    // performWebSearch/showSearchDrawer/showResultIframe re-render, letting
    // the user re-search without closing the drawer or going back to the nub.
    const searchInput = shadow.getElementById('sg-drawer-search-input');
    const doSearch = () => {
      const query = searchInput.value.trim();
      if (!query) return;
      this.performWebSearch(query);
    };
    shadow.getElementById('sg-drawer-search-btn').addEventListener('click', doSearch);
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doSearch();
    });
  }

  performWebSearch(query) {
    this.drawerShadow.getElementById('sg-drawer-search-input').value = query;
    const body = this.drawerShadow.getElementById('sg-drawer-body');
    body.classList.remove('iframe-mode');
    body.innerHTML = '';
    const loading = document.createElement('div');
    loading.className = 'result-empty';
    loading.textContent = 'Searching...';
    body.appendChild(loading);
    this.drawerShadow.getElementById('sg-drawer').classList.add('open');
    this._syncModalDrawerLayout(true);

    chrome.runtime.sendMessage({ action: 'webSearch', query }, (response) => {
      this.showSearchDrawer(response && Array.isArray(response.results) ? response.results : []);
    });
  }

  showSearchDrawer(results) {
    this._lastSearchResults = results; // so "Back to results" can restore this exact list
    const body = this.drawerShadow.getElementById('sg-drawer-body');
    body.classList.remove('iframe-mode');
    body.innerHTML = '';

    if (!results.length) {
      const empty = document.createElement('div');
      empty.className = 'result-empty';
      empty.textContent = 'No results found.';
      body.appendChild(empty);
    } else {
      results.forEach(r => {
        const card = document.createElement('div');
        card.className = 'result-card';

        const link = document.createElement('a');
        link.className = 'result-title';
        link.href = r.url;
        link.textContent = r.title || r.url;

        const snippet = document.createElement('p');
        snippet.textContent = r.content || '';

        card.appendChild(link);
        card.appendChild(snippet);
        // Clicking anywhere on the card (including the title link) loads the
        // result right here in the drawer -- never leaves the host page/tab.
        card.addEventListener('click', (e) => {
          e.preventDefault();
          this.showResultIframe(r.url);
        });

        body.appendChild(card);
      });
    }

    this.drawerShadow.getElementById('sg-drawer').classList.add('open');
  }

  // Loads a clicked result's URL directly in the drawer instead of opening a
  // tab, so the user never leaves the page they were on. A background
  // preflight (checkFrameable) checks X-Frame-Options/CSP before committing
  // to the iframe -- sites that block framing get the "can't preview" panel
  // instead of a blank/refused frame. Sandboxed with no allow-top-navigation*
  // so even a page that tries to frame-bust can't drag the host tab along.
  // A "Back to results" bar (shown in both states) returns to the cached
  // result list without re-running the search.
  showResultIframe(url) {
    const body = this.drawerShadow.getElementById('sg-drawer-body');
    body.classList.add('iframe-mode');
    body.innerHTML = '';
    this.drawerShadow.getElementById('sg-drawer').classList.add('open'); // may be closed if opened straight from a reference link, not the search flow
    this._syncModalDrawerLayout(true);

    const backBar = document.createElement('div');
    backBar.className = 'iframe-backbar';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.textContent = '← Back to results';
    backBtn.addEventListener('click', () => this.showSearchDrawer(this._lastSearchResults || []));
    backBar.appendChild(backBtn);
    body.appendChild(backBar);

    const loading = document.createElement('div');
    loading.className = 'result-empty';
    loading.textContent = 'Loading...';
    body.appendChild(loading);

    chrome.runtime.sendMessage({ action: 'checkFrameable', url }, (response) => {
      // The user may have clicked "Back" or another card while this was in
      // flight -- bail if the drawer has since moved on from this request.
      if (!this.drawerShadow.getElementById('sg-drawer-body').contains(loading)) return;
      loading.remove();

      if (response && response.frameable) {
        const iframe = document.createElement('iframe');
        iframe.sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups';
        iframe.src = url;
        body.appendChild(iframe);
      } else {
        this._renderIframeFallback(body, url);
      }
    });
  }

  _renderIframeFallback(body, url) {
    const fallback = document.createElement('div');
    fallback.className = 'iframe-fallback';

    const icon = document.createElement('img');
    icon.src = chrome.runtime.getURL('assets/meerkat/sad-full.png');
    icon.alt = '';

    const msg = document.createElement('p');
    msg.textContent = "This site won't let Peekat show it in here.";

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.textContent = 'Open in New Tab';
    openBtn.addEventListener('click', () => window.open(url, '_blank', 'noopener,noreferrer'));

    fallback.appendChild(icon);
    fallback.appendChild(msg);
    fallback.appendChild(openBtn);
    body.appendChild(fallback);
  }

  closeSearchDrawer() {
    this.drawerShadow.getElementById('sg-drawer').classList.remove('open');
    this._syncModalDrawerLayout(false);
  }

  // Keeps the modal out from behind the drawer's blur-free stacking layer --
  // shifts it into the space left of the drawer while both are open, back to
  // dead-center once the drawer closes. No-op-looking when the modal isn't
  // actually active, since the class only has a visual effect while
  // #social-guard-modal.active is showing it at all.
  _syncModalDrawerLayout(drawerOpen) {
    const modalBox = this.modalShadow.querySelector('.modal');
    if (modalBox) modalBox.classList.toggle('sg-drawer-open', drawerOpen);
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
            white-space: pre-line;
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
            box-sizing: border-box; /* so 220px is the true total box height (incl. the 15px padding above/below), matching what _bubbleTextFits measures against */
            overflow: hidden;
        }
        .bubble-header {
            cursor: pointer;
        }
        .bubble .content-section.alert-state span,
        .bubble .content-section.alert-state p {
            font-family: 'Itim', cursive;
        }
        .btn {
            display: flex;
            align-items: center;
            justify-content: center;
            line-height: normal;
            width: fit-content;
            margin: 20px auto 0;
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
        bottom: 5px;
        width: 320px;
        max-width: 90vw;
        opacity: 0;
        /* --sg-dir inherits from the #social-guard-mascot parent (see
           buildIcon) -- same mirroring trick, no separate .pos-left rule
           needed here beyond the left/right anchor swap below. */
        transform: translateX(calc(var(--sg-dir) * 40px));
        transition: opacity 0.2s ease-in, transform 0.2s ease-in;
        pointer-events: none;
      }
      /* Right-anchored icon -> bubble extends to its left (default above).
         Left-anchored icon -> bubble needs to extend to its right instead. */
      #social-guard-mascot.pos-left #social-guard-mascot-bubble-host {
        left: auto;
        right: -336px;
      }
      /* .bubble-visible is added by JS only once the character's own peek-in
         animation finishes (see _playPeekIn) -- meerkat animates in first,
         then the bubble fades in after, not simultaneously. Removing the
         class falls back to the base rule above, which has its own
         transition for a quick close. */
      #social-guard-mascot-bubble-host.bubble-visible {
        opacity: 1;
        transform: translateX(0);
        pointer-events: auto;
        animation: bubble-fade-left 0.35s ease-out forwards;
      }
      @keyframes bubble-fade-left {
        0%   { opacity: 0; transform: translateX(calc(var(--sg-dir) * 40px)); }
        100% { opacity: 1; transform: translateX(0); }
      }
    `;
    document.head.appendChild(anchorStyle);

    // Clicking the bubble never dismisses (stopPropagation keeps it from
    // reaching the icon's toggleBubble) -- only the character does that. And
    // it only opens the modal once there's an actual verdict to show; during
    // the initial alert / "Learn more" phase there's nothing yet to display
    // there, so it would just be an empty placeholder.
    shadow.getElementById('sg-bubble-header').addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.state === 'verdict') this.showModal();
    });
    shadow.getElementById('sg-bubble-content').addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.state === 'verdict') this.showModal();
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
        z-index: 1000000; /* above the mascot/bubble (999999) -- modal must sit on top */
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
            backdrop-filter: blur(4px);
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
        /* Header/footer (incl. the decorative footer-bg image) stay pinned
           in place -- only .modal-content scrolls internally now. Before,
           .modal itself was the scroll container, so long content dragged
           the header/footer/footer-bg along with it as it scrolled,
           breaking the layout instead of just scrolling the text. */
        .modal {
            border-radius: 15px;
            overflow: hidden;
            max-height: 84vh;
            display: flex;
            flex-direction: column;
            font-family: 'Anek Tamil', sans-serif;
            transition: left 0.3s ease;
        }
        /* Recenters within the space left of the drawer (340px, matches the
           drawer's own width) instead of the full viewport, so opening a
           reference link's drawer while the modal is up slides the modal
           over to make room instead of the drawer landing on top of it. */
        .modal.sg-drawer-open {
            left: calc((100% - 340px) / 2);
        }
        .modal-header {
            flex-shrink: 0;
        }
        .modal-content {
            flex: 1 1 auto;
            min-height: 0; /* required for a flex child to actually shrink/scroll instead of overflowing the flex container */
            overflow-y: auto;
            scrollbar-width: thin;
            scrollbar-color: #C9D6E5 transparent;
        }
        .modal-content::-webkit-scrollbar {
            width: 6px;
        }
        .modal-content::-webkit-scrollbar-thumb {
            background: #C9D6E5;
            border-radius: 3px;
        }
        .modal-footer {
            flex-shrink: 0;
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

    shadow.getElementById('sg-modal-close').addEventListener('click', () => this._closeModalKeepAlert());
    shadow.getElementById('sg-modal-ok').addEventListener('click', () => this._closeModalAndDismiss());

    // Clicking the dark backdrop (but not the card itself, which lives in the
    // shadow tree below modalCardHost) closes the modal the same way the X does.
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this._closeModalKeepAlert();
    });
  }

  showModal() {
    this.renderModalBody();
    this.modal.classList.add('active');
    // The modal shows the same claim/finding -- the bubble stays redundant
    // underneath it until the modal closes.
    this.bubbleHost.classList.remove('bubble-visible');
    this._prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }

  hideModal() {
    this.modal.classList.remove('active');
    document.body.style.overflow = this._prevBodyOverflow || '';
  }

  // Closing via the X or the backdrop isn't a confirmation -- the alert/
  // verdict is still live, so just return to the collapsed bubble view.
  _closeModalKeepAlert() {
    this.hideModal();
    if (this.state !== 'calm') this.bubbleHost.classList.add('bubble-visible');
  }

  // "Got It!" is the user confirming they've seen the verdict -- fully
  // dismiss the meerkat, same as clicking the character itself.
  _closeModalAndDismiss() {
    this.hideModal();
    this._dismissCurrent();
  }

  getDetectionMeta() {
    if (this.isSelectionAnalysis) return { label: 'Peekat Analysis' };
    const map = {
      toxicity: { label: 'Toxic Language Flagged' },
      misinformation: { label: 'Possible Misinformation' },
      multi: { label: 'Multiple Issues Detected' },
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
    this.pages.forEach(page => {
      const section = page.isReferences
        ? this.buildReferencesSection(page.references)
        : this.buildModalSection(page.label, page.text, page.cls);
      body.appendChild(section);
    });
  }

  // Matches designs/modal.html's exact markup: <span>LABEL</span><p>text</p>.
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

  // References get their own card now, not appended inside claim/finding --
  // server-verified (not just model-asserted, see server/index.py's
  // /verdict), so the finding isn't just an unbacked AI claim, but a
  // genuinely different kind of content (a source list) from prose.
  buildReferencesSection(references) {
    const section = document.createElement('section');
    section.className = 'content-section';

    const labelEl = document.createElement('span');
    labelEl.className = 'references';
    labelEl.textContent = 'REFERENCES';
    section.appendChild(labelEl);

    const listEl = this._buildReferencesList(references);
    if (listEl) section.appendChild(listEl);

    return section;
  }

  // Shared between the bubble and the modal so source links render
  // identically in both places -- just the bullet list, no icon needed.
  // The "REFERENCES" label itself is rendered by the caller
  // (buildReferencesSection / renderBubbleContent), same as claim/finding's
  // label, so "label only on the first page" applies to references too
  // instead of a second, redundant label baked in here.
  _buildReferencesList(references) {
    if (!references || !references.length) return null;

    const list = document.createElement('ul');
    list.style.cssText = 'margin:8px 0 0 0; padding-left:18px; font-size:12.5px; display:flex; flex-direction:column; gap:4px;';
    references.forEach(ref => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = ref.url;
      link.textContent = ref.title || ref.url;
      link.style.cssText = 'color:#173B6C; text-decoration:underline;';
      // Same pattern as the search drawer's result cards: load it in the
      // drawer instead of leaving the page, falling back to a new tab (via
      // showResultIframe's own frameable check) when the source refuses to
      // be framed.
      link.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showResultIframe(ref.url);
      });
      item.appendChild(link);
      list.appendChild(item);
    });

    return list;
  }

  // Renders label+text into an invisible probe -- same shadow root, classes,
  // and width as the real bubble content box -- to check whether it fits
  // within maxHeight without overflowing. Used to split long claim/finding
  // text into continuation pages instead of scrolling.
  _bubbleTextFits(label, cls, text, maxHeight) {
    const contentEl = this.bubbleShadow.getElementById('sg-bubble-content');
    const probe = document.createElement('section');
    probe.className = 'content-section';
    probe.style.cssText = 'position:absolute; visibility:hidden; max-height:none; height:auto; pointer-events:none;';
    probe.style.width = contentEl.getBoundingClientRect().width + 'px';

    const labelEl = document.createElement('span');
    labelEl.className = cls;
    labelEl.textContent = label + ': ';
    probe.appendChild(labelEl);
    probe.appendChild(document.createTextNode('  ' + text));

    contentEl.parentElement.appendChild(probe);
    const fits = probe.scrollHeight <= maxHeight;
    probe.remove();
    return fits;
  }

  // Same idea as _bubbleTextFits, but probing a references page (label +
  // bullet list) instead of label + prose text.
  _referencesFit(references, maxHeight) {
    const contentEl = this.bubbleShadow.getElementById('sg-bubble-content');
    const probe = document.createElement('section');
    probe.className = 'content-section';
    probe.style.cssText = 'position:absolute; visibility:hidden; max-height:none; height:auto; pointer-events:none;';
    probe.style.width = contentEl.getBoundingClientRect().width + 'px';

    const labelEl = document.createElement('span');
    labelEl.className = 'references';
    labelEl.textContent = 'REFERENCES';
    probe.appendChild(labelEl);

    const listEl = this._buildReferencesList(references);
    if (listEl) probe.appendChild(listEl);

    contentEl.parentElement.appendChild(probe);
    const fits = probe.scrollHeight <= maxHeight;
    probe.remove();
    return fits;
  }

  // Splits one claim/finding section's text into word-boundary chunks that
  // each fit the bubble's max-height as their own page (binary search per
  // chunk via _bubbleTextFits), instead of scrolling inside a fixed box.
  // Only the first chunk carries the label -- continuation pages are just
  // more of the same section's text, not a fresh "CLAIM:"/"FINDING:" each
  // time.
  _paginateBubbleText(label, text, cls) {
    // Search against a slight safety margin below the real 220px cap, not
    // the exact pixel boundary -- a candidate that measures right at the
    // edge during the probe can reflow a few px taller by render time
    // (sub-pixel rounding), which would silently clip under overflow:hidden.
    // Better to leave a little unused space than risk that.
    const MAX_HEIGHT = 220 - 20; // keep 220 in sync with .content-section's max-height
    const words = text.split(' ').filter(Boolean);
    const chunks = [];
    let start = 0;

    while (start < words.length) {
      let lo = start + 1, hi = words.length; // always take at least 1 word so this terminates
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const candidate = words.slice(start, mid).join(' ');
        if (this._bubbleTextFits(label, cls, candidate, MAX_HEIGHT)) lo = mid;
        else hi = mid - 1;
      }
      chunks.push(words.slice(start, lo).join(' '));
      start = lo;
    }
    if (!chunks.length) chunks.push('');

    return chunks.map((chunk, i) => ({ label, text: chunk, cls, isContinuation: i > 0 }));
  }

  // Splits the references list into pages that each fit the bubble's box,
  // same binary-search idea as _paginateBubbleText but chunking references
  // instead of words. Only the first page carries the "REFERENCES" label.
  _paginateReferences(references) {
    const MAX_HEIGHT = 220 - 20;
    const pages = [];
    let start = 0;

    while (start < references.length) {
      let lo = start + 1, hi = references.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (this._referencesFit(references.slice(start, mid), MAX_HEIGHT)) lo = mid;
        else hi = mid - 1;
      }
      pages.push({
        label: 'REFERENCES',
        cls: 'references',
        text: '',
        references: references.slice(start, lo),
        isContinuation: start > 0,
      });
      start = lo;
    }
    return pages;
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

    if (this.state === 'verdict' && this.bubblePages.length) {
      const page = this.bubblePages[this.currentPage];

      // Matches designs/buble.html's exact markup:
      // <span class="claim">CLAIM: </span> &nbsp; text
      if (!page.isContinuation) {
        const labelEl = document.createElement('span');
        labelEl.className = page.cls;
        labelEl.textContent = page.label + ': ';
        contentEl.appendChild(labelEl);
        contentEl.appendChild(document.createTextNode('  '));
      }
      if (page.text) contentEl.appendChild(document.createTextNode(page.text));

      const refsEl = this._buildReferencesList(page.references);
      if (refsEl) contentEl.appendChild(refsEl);

      if (this.bubblePages.length > 1) {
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

    // this.alertReason isn't shown here -- it's identical to the bubble
    // header title (getDetectionMeta().label), so repeating it in the body
    // was pure redundancy. Only the specific signal message (with %) adds
    // anything new.
    const msgEl = document.createElement('p');
    msgEl.textContent = this.alertMessage || '';
    contentEl.appendChild(msgEl);

    // No text-based Ollama fact-check applies to a binary AI-image verdict --
    // reverse image search lets the user verify it themselves instead.
    if (this.detectionType === 'ai-media') {
      this._appendReverseImageSearchButton(contentEl);
      return;
    }

    const learnBtn = document.createElement('button');
    learnBtn.className = 'btn';
    learnBtn.type = 'button';
    learnBtn.textContent = this.state === 'checking' ? 'Checking...' : 'Learn more';
    learnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.learnMore();
    });
    contentEl.appendChild(learnBtn);

    // A 'multi' alert can combine text with an ai-media image -- Learn more
    // fact-checks the text, this verifies the image, side by side.
    this._appendReverseImageSearchButton(contentEl);
  }

  // Opens Google's reverse image search for the flagged image in a new tab
  // so the user can verify the AI-generated claim themselves -- no-op if
  // this alert has no associated image (e.g. text-only detections, or a
  // selection analysis). Deliberately a new tab, not an iframe: Google's
  // results page frame-busts (and would be blocked by X-Frame-Options even
  // if it didn't) -- embedding a search engine's own results page just isn't
  // a workable pattern, unlike Web Search above which renders results in our
  // own panel from a plain API call.
  _appendReverseImageSearchButton(contentEl) {
    if (!this.currentImageUrl) return;
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = 'Reverse Image Search';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const searchUrl = `https://www.google.com/searchbyimage?image_url=${encodeURIComponent(this.currentImageUrl)}`;
      window.open(searchUrl, '_blank', 'noopener,noreferrer');
    });
    contentEl.appendChild(btn);
  }

  renderPagination() {
    const dotsEl = this.bubbleShadow.getElementById('sg-bubble-pagination');
    dotsEl.innerHTML = '';
    this.bubblePages.forEach((_, i) => {
      const dot = document.createElement('span');
      if (i === this.currentPage) dot.className = 'active';
      dot.dataset.index = String(i);
      dotsEl.appendChild(dot);
    });

    this.bubbleShadow.getElementById('sg-bubble-prev').disabled = this.currentPage === 0;
    this.bubbleShadow.getElementById('sg-bubble-next').disabled = this.currentPage === this.bubblePages.length - 1;
  }

  goToPage(idx) {
    if (!this.bubblePages.length) return;
    this.currentPage = Math.max(0, Math.min(idx, this.bubblePages.length - 1));
    this.renderBubbleContent();
  }

  prevPage() {
    this.goToPage(this.currentPage - 1);
  }

  nextPage() {
    this.goToPage(this.currentPage + 1);
  }

  // Public entry point -- generic-scraper.js calls this once per post/image
  // with everything it's waiting on already combined into one signal set (see
  // that file for the text+image correlation/aggregation logic). Never shows
  // anything directly; just queues, since something else may already be showing.
  enqueue({ element, text, signals }) {
    if (!this.enabled) return;
    if (!signals || !signals.length) return;
    if (this.flaggedElements.has(element)) return; // never flag the same element twice
    this.flaggedElements.add(element);

    const severity = Math.max(...signals.map(s => this._severity(s.score, s.threshold)));
    this.queue.push({ element, text, signals, severity, isVisible: true });
    this.processQueue();
  }

  // Comparable 0-1 "how confidently flagged" value across differently-calibrated
  // classifiers with different thresholds -- raw scores aren't comparable as-is.
  _severity(score, threshold) {
    if (threshold >= 1) return 0;
    return Math.max(0, (score - threshold) / (1 - threshold));
  }

  // Called by generic-scraper.js whenever a queued element's on-screen state
  // changes, so "what to show next" always prefers currently-visible content.
  setElementVisibility(element, isVisible) {
    const entry = this.queue.find(e => e.element === element);
    if (!entry) return;
    entry.isVisible = isVisible;
    if (isVisible) this.processQueue(); // might unblock a queue that had nothing pickable
  }

  // Picks the next item to show: highest-severity among what's currently on
  // screen. Does nothing if the mascot is busy or nothing queued is visible --
  // it'll be called again on the next dismiss/timeout/visibility change/enqueue.
  processQueue() {
    if (!this.enabled) return;
    if (this._nubOpen) return; // don't interrupt the nub tool with an unrelated alert
    if (this.container.classList.contains('peeking')) return;
    if (!this.queue.length) return;

    const visible = this.queue.filter(e => e.isVisible && e.element.isConnected);
    if (!visible.length) return;

    const next = visible.reduce((best, e) => (e.severity > best.severity ? e : best));
    this.queue.splice(this.queue.indexOf(next), 1);
    this._showEntry(next);
  }

  _showEntry(entry) {
    this.currentEntry = entry;
    this.currentElement = entry.element; // which flagged page element is currently displayed -- see reopenFlag()
    this.currentFlaggedText = entry.text;
    this.currentVerdict = '';
    this.isSelectionAnalysis = false;
    this.pages = [];
    this.bubblePages = [];
    this.currentPage = 0;
    this.state = 'alert';

    const isMulti = entry.signals.length >= 2;
    this.detectionType = isMulti ? 'multi' : entry.signals[0].type;
    this.alertReason = isMulti ? 'Multiple Issues Detected' : this._reasonForType(this.detectionType);
    this.alertMessage = entry.signals.map(s => s.message).join('\n');
    const imageSignal = entry.signals.find(s => s.type === 'ai-media');
    this.currentImageUrl = imageSignal ? imageSignal.imageUrl : null;

    const sprite = this._spriteForType(this.detectionType);
    this.setSprite(sprite);

    this.bubbleShadow.getElementById('sg-bubble-title').textContent = this.getDetectionMeta().label;
    this.renderBubbleContent();

    this.container.classList.add('peeking');
    this._updateNubVisibility();
    this._playPeekIn(sprite);

    this.highlightElement(entry.element, {
      detectionType: this.detectionType,
      alertReason: this.alertReason,
      alertMessage: this.alertMessage,
      text: entry.text,
      imageUrl: this.currentImageUrl,
    });
  }

  _spriteForType(type) {
    if (type === 'multi') return 'shocked'; // 2+ signals combined -- outranks any single one
    if (type === 'toxicity') return 'scared'; // bad words
    return 'suspicious'; // ai-media and misinformation both read as "something's off here", and the default
  }

  _reasonForType(type) {
    if (type === 'toxicity') return 'Violent Language';
    if (type === 'misinformation') return 'Possible Misinformation';
    if (type === 'ai-media') return 'AI-Generated Media';
    return '';
  }

  // Which designs/meerkat.html animation family a sprite uses. thinking/
  // happy/sad return null on purpose -- they're swapped onto the
  // character while it's already on screen (Learn more / verdict), never a
  // fresh entry, so they get no peek/hide animation of their own.
  _animFamilyForSprite(sprite) {
    if (sprite === 'shocked') return 'fast';
    if (sprite === 'suspicious') return 'slide';
    if (sprite === 'scared') return 'slowfreeze';
    return null;
  }

  _clearPeekAnimClasses() {
    this.container.classList.remove(
      'anim-fast-peek', 'anim-fast-hide',
      'anim-slide-peek', 'anim-slide-hide',
      'anim-slowfreeze-peek', 'anim-slowfreeze-hide'
    );
  }

  // Plays the character's entry animation for the given sprite, then reveals
  // the bubble only once that finishes -- meerkat animates in first, bubble
  // fades in after, never simultaneously.
  _playPeekIn(sprite) {
    const family = this._animFamilyForSprite(sprite);
    this._clearPeekAnimClasses();
    this.bubbleHost.classList.remove('bubble-visible');

    if (!family) {
      // No character animation for this sprite -- nothing to sequence after.
      this.bubbleHost.classList.add('bubble-visible');
      return;
    }

    void this.container.offsetWidth; // force reflow so the animation (re)starts
    this.container.classList.add(`anim-${family}-peek`);

    const onEnd = (e) => {
      if (e.target !== this.container) return;
      this.container.removeEventListener('animationend', onEnd);
      // If the character was clicked closed before this entrance animation
      // even finished, .peeking is already gone by the time this fires --
      // revealing the bubble now would show a stale peek the user already
      // dismissed. The click-to-close (toggleBubble/_dismissCurrent) is the
      // only true source of truth for "is this still showing", so just
      // check it live rather than tracking a separate flag.
      if (!this.container.classList.contains('peeking')) return;
      this.bubbleHost.classList.add('bubble-visible');
    };
    this.container.addEventListener('animationend', onEnd);
  }

  // Plays the character's exit animation for whatever emotion was showing.
  _playPeekOut(sprite) {
    const family = this._animFamilyForSprite(sprite);
    this.bubbleHost.classList.remove('bubble-visible');
    this._clearPeekAnimClasses();
    if (!family) return;
    void this.container.offsetWidth;
    this.container.classList.add(`anim-${family}-hide`);
  }

  // Cheap, good-enough identity for "is this the same logical post/comment
  // I've already flagged" across a DOM node swap -- virtualized feeds
  // (windowed lists, Reddit's shreddit list, etc.) unmount off-screen items
  // and remount a BRAND NEW element for the same content when scrolled back
  // into view, so element-identity lookups (verdictByElement) silently lose
  // the highlight. Raw textContent, not the more careful contentText()
  // generic-scraper.js uses for scoring, is enough here -- a false negative
  // (fingerprint doesn't match, border doesn't reapply) just reproduces
  // today's bug, never worse; a false positive would need two genuinely
  // different posts sharing 200+ identical characters, vanishingly rare.
  fingerprintFor(element) {
    // Whitespace collapsed before slicing -- sites like Reddit front-load an
    // element's textContent with a whitespace-padded username/timestamp
    // header (hidden icon labels, spacing between badges) that alone can eat
    // the entire 200-char budget before ever reaching real body text,
    // making two totally different comments posted around the same time
    // collide on an identical-looking fingerprint. Collapsing runs of
    // whitespace to one space shrinks that header to its real length,
    // leaving the budget for what actually distinguishes the content.
    return (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  }

  // Marks the flagged element on the host page and remembers its verdict so
  // it can be reopened later even after the mascot has moved on to something
  // else in the queue.
  highlightElement(element, verdictData) {
    element.classList.add('sg-flagged', `sg-flagged--${verdictData.detectionType}`);
    this.verdictByElement.set(element, verdictData);
    const fp = this.fingerprintFor(element);
    if (fp) this.verdictByFingerprint.set(fp, verdictData);
  }

  // Called by generic-scraper.js whenever a fresh candidate container shows
  // up in the DOM -- if its content fingerprint matches something already
  // flagged, this is a remount of already-judged content, not something new,
  // so just reapply the border (the caller also skips re-scoring it) instead
  // of treating it as unseen.
  reapplyHighlightIfKnown(element) {
    if (element.classList.contains('sg-flagged')) return true; // already current
    const data = this.verdictByFingerprint.get(this.fingerprintFor(element));
    if (!data) return false;
    this.highlightElement(element, data);
    return true;
  }

  reopenFlag(element) {
    const data = this.verdictByElement.get(element);
    if (!data) return;

    // Already open for this exact element -- clicking its border again
    // shouldn't reset back to the alert stage (discarding any fetched
    // verdict) or replay the entrance animation. Only actually reopening
    // (currently dismissed, or a different flagged element) should.
    if (this.currentElement === element && this.container.classList.contains('peeking')) return;

    this.currentEntry = null; // reopened from a highlight, not the live queue
    this.currentElement = element;
    this.isSelectionAnalysis = false;
    this.state = 'alert';
    this.detectionType = data.detectionType;
    this.alertReason = data.alertReason;
    this.alertMessage = data.alertMessage;
    this.currentFlaggedText = data.text;
    this.currentImageUrl = data.imageUrl || null;
    this.currentVerdict = '';
    this.pages = [];
    this.bubblePages = [];
    this.currentPage = 0;

    const sprite = this._spriteForType(data.detectionType);
    this.setSprite(sprite);
    this.bubbleShadow.getElementById('sg-bubble-title').textContent = this.getDetectionMeta().label;
    this.renderBubbleContent();
    this.container.classList.add('peeking');
    this._updateNubVisibility();
    this._playPeekIn(sprite);
  }

  // The ONLY place a peek ends -- exclusively reached by clicking the
  // character (toggleBubble, below). Nothing else dismisses: not clicking
  // the bubble, not a timeout. Hands off to processQueue() so the next
  // already-queued visible item takes over immediately, and separately asks
  // generic-scraper.js to score whatever's on screen right now (fully lazy:
  // nothing gets scored while a peek is up, so there's usually nothing
  // queued yet at this point).
  _dismissCurrent() {
    this._playPeekOut(this._spriteForType(this.detectionType));
    this.container.classList.remove('peeking');
    this._updateNubVisibility();
    this.state = 'calm';
    this.currentEntry = null;
    this.currentElement = null;
    this.processQueue();
    if (window.sgScoreVisible) window.sgScoreVisible();
  }

  toggleBubble() {
    if (this.container.classList.contains('peeking')) {
      this._dismissCurrent();
    } else if (this.state !== 'calm') {
      this.container.classList.add('peeking');
      this._updateNubVisibility();
      this._playPeekIn(this._spriteForType(this.detectionType));
    }
  }

  // Deliberate user-selected-text analysis (right-click "Analyze with
  // Peekat", or the popup's opt-in auto-detect-on-highlight) -- called by
  // generic-scraper.js with the raw selected text. Skips the alert-only/
  // threshold stage entirely and goes straight to fetching a verdict, since
  // asking to analyze specific text is a request for information about it,
  // not a request to only be told if it's bad. Interrupts whatever's
  // currently showing rather than queuing behind it -- this is an explicit
  // ask, not a passive detection competing with others. No page element to
  // highlight/border (a selection can span partial text across several
  // elements with no single natural container), so this only ever shows in
  // the bubble/modal.
  analyzeNow(text) {
    this.currentEntry = null;
    this.currentElement = null;
    this.currentFlaggedText = text;
    this.currentVerdict = '';
    this.currentImageUrl = null;
    this.pages = [];
    this.bubblePages = [];
    this.currentPage = 0;
    this.detectionType = null;
    this.isSelectionAnalysis = true;
    this.alertReason = '';
    this.alertMessage = '';

    this.bubbleShadow.getElementById('sg-bubble-title').textContent = this.getDetectionMeta().label;
    this.container.classList.add('peeking');
    this._updateNubVisibility();
    this._playPeekIn('suspicious'); // neutral entrance (slide family); sequences the bubble reveal after, same as any other alert

    this.learnMore(); // reuses the entire checking -> fetch /verdict -> paginate -> render pipeline as-is
  }

  learnMore() {
    if (this.state === 'checking') return;

    this.state = 'checking';
    this.setSprite('thinking');
    this.renderBubbleContent();

    console.log('[Peekat] VERDICT TEXT:', this.currentFlaggedText);
    chrome.runtime.sendMessage({
      action: 'fetchVerdict',
      text: this.currentFlaggedText
    }, (response) => {
      if (response && response.claim) {
        // verdict is intentionally never rendered (the user decides for
        // themselves) -- but is_good_news now drives which face shows once
        // the verdict is actually in, same idea as the detection-type sprite
        // for the initial alert.
        this.currentVerdict = response.verdict;

        this.pages = [];
        if (response.claim) this.pages.push({ label: 'CLAIM', text: response.claim, cls: 'claim' });
        if (response.finding) this.pages.push({ label: 'FINDING', text: response.finding, cls: 'finding' });
        const references = Array.isArray(response.references) ? response.references : [];
        if (references.length) this.pages.push({ label: 'REFERENCES', isReferences: true, references });
        this.currentPage = 0;

        if (this.pages.length) {
          // The modal renders this.pages as-is (it scrolls fine on its own);
          // the bubble's fixed-height box can't, so long sections get split
          // into continuation pages here instead -- references get their
          // own pagination pass (chunked by reference, not by word).
          this.bubblePages = this.pages.flatMap(p =>
            p.isReferences ? this._paginateReferences(p.references) : this._paginateBubbleText(p.label, p.text, p.cls)
          );
          this.state = 'verdict';
          this.setSprite(response.is_good_news ? 'happy' : 'sad');
        } else {
          this.bubblePages = [];
          this.state = 'alert';
          this.alertMessage = 'No details available. Try again.';
          this.setSprite(this._spriteForType(this.detectionType));
        }
      } else {
        this.state = 'alert';
        this.alertMessage = 'Error checking. Try again.';
        this.setSprite(this._spriteForType(this.detectionType));
      }
      this.renderBubbleContent();
    });
  }
}

window.mascot = new Mascot();
