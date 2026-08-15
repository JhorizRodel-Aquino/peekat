const SERVER_URL = 'http://localhost:3000';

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
});
