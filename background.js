const SERVER_URL = 'http://localhost:3000';

// Manual text-selection analysis -- the always-available trigger (alongside
// the popup's opt-in auto-detect-on-highlight). Relays to the content
// script rather than passing info.selectionText across: the content script
// reads window.getSelection() itself, which preserves the live DOM
// selection instead of Chrome's flattened plain-text copy.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'peekat-analyze-selection',
    title: 'Analyze with Peekat',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'peekat-analyze-selection' || !tab || !tab.id) return;
  chrome.tabs.sendMessage(tab.id, { action: 'analyzeSelection' });
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'scoreText') {
    // Layer 1: call /score endpoint for ML-based detection. Raw scores (not
    // just the server's pre-combined detectionType/message) are relayed so
    // generic-scraper.js can build its own per-signal severity/messages and
    // combine them with any correlated image result for the same post.
    fetch(`${SERVER_URL}/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: request.text })
    })
      .then(r => r.json())
      .then(data => {
        sendResponse({
          toxicity: data.toxicity,
          misinformation: data.misinformation
        });
      })
      .catch(err => {
        console.error('[Background] /score call failed:', err);
        sendResponse(null);
      });

    return true; // keep port open for async response
  }

  if (request.action === 'scoreImage') {
    // Layer 1: call /score-image endpoint for AI-generated media detection
    fetch(`${SERVER_URL}/score-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: request.imageUrl })
    })
      .then(r => r.json())
      .then(data => {
        sendResponse({
          isAiGenerated: !!data.isAiGenerated,
          confidence: data.confidence
        });
      })
      .catch(err => {
        console.error('[Background] /score-image call failed:', err);
        sendResponse({ isAiGenerated: false });
      });

    return true; // keep port open for async response
  }

  if (request.action === 'fetchVerdict') {
    // Layer 2: call /verdict endpoint for Ollama reasoning (returns structured
    // claim/finding/verdict/is_good_news directly -- no frontend parsing needed).
    // references (server-verified, not just model-asserted) is an array of
    // {title, url} for the actual sources the finding is grounded in -- can
    // be empty.
    fetch(`${SERVER_URL}/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: request.text })
    })
      .then(r => r.json())
      .then(data => {
        sendResponse({
          claim: data.claim,
          finding: data.finding,
          verdict: data.verdict,
          is_good_news: data.is_good_news,
          references: data.references
        });
      })
      .catch(err => {
        console.error('[Background] /verdict call failed:', err);
        sendResponse({ claim: null });
      });

    return true;
  }

  if (request.action === 'checkFrameable') {
    // Preflight before the drawer commits to an iframe -- a content-script
    // fetch would be CORS-limited by the host page's origin, but the
    // background service worker has host_permissions for <all_urls> and can
    // read the real response headers cross-origin. Sites that forbid framing
    // (X-Frame-Options: deny/sameorigin, or a CSP frame-ancestors that
    // doesn't allow us) get caught here so the drawer can show the "can't
    // preview this" fallback instead of a blank iframe.
    fetch(request.url, { method: 'GET' })
      .then(r => {
        const xfo = (r.headers.get('x-frame-options') || '').toLowerCase();
        const csp = (r.headers.get('content-security-policy') || '').toLowerCase();
        const blocked = xfo.includes('deny') || xfo.includes('sameorigin') ||
          (csp.includes('frame-ancestors') && !csp.includes('frame-ancestors *'));
        sendResponse({ frameable: !blocked });
      })
      .catch(err => {
        console.error('[Background] checkFrameable failed:', err);
        sendResponse({ frameable: false });
      });

    return true;
  }

  if (request.action === 'webSearch') {
    // "Web Search" -- a classic, un-reasoned list of results (title/url/
    // content snippet), no LLM pass on top. Distinct from fetchVerdict:
    // that one reasons over search results to produce a claim/finding,
    // this one just returns them as-is for the search drawer to render.
    fetch(`${SERVER_URL}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: request.query })
    })
      .then(r => r.json())
      .then(data => {
        sendResponse({ results: Array.isArray(data.results) ? data.results : [] });
      })
      .catch(err => {
        console.error('[Background] /search call failed:', err);
        sendResponse({ results: [] });
      });

    return true;
  }
});
