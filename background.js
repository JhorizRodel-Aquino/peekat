const SERVER_URL = 'http://localhost:3000';

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'scoreText') {
    // Layer 1: call /score endpoint for ML-based detection
    fetch(`${SERVER_URL}/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: request.text })
    })
      .then(r => r.json())
      .then(data => {
        sendResponse({
          detectionType: data.detectionType, // 'toxicity', 'misinformation', 'both', null
          message: data.message
        });
      })
      .catch(err => {
        console.error('[Background] /score call failed:', err);
        sendResponse({ detectionType: null });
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
    // claim/finding/verdict/is_good_news directly -- no frontend parsing needed)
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
          is_good_news: data.is_good_news
        });
      })
      .catch(err => {
        console.error('[Background] /verdict call failed:', err);
        sendResponse({ claim: null });
      });

    return true;
  }
});
