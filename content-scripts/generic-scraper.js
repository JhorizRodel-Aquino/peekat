// Wait for mascot to initialize
setTimeout(() => {
  if (!window.mascot) return;

  const processedElements = new WeakSet();
  const observedElements = new Set();
  const observedImages = new Set();
  const scoredImageUrls = new Set();

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting && !processedElements.has(entry.target)) {
        processedElements.add(entry.target);

        const text = entry.target.textContent || '';
        if (text.length < 10) return;

        // Skip own messages
        if (text.match(/\b(you|your|my profile|i posted)\b/i)) return;

        // Send all posts to server for ML scoring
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
  }, { rootMargin: '300px' });

  const imageObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting && !processedElements.has(entry.target)) {
        processedElements.add(entry.target);

        const img = entry.target;
        const src = img.currentSrc || img.src;
        if (!src || scoredImageUrls.has(src)) return;
        scoredImageUrls.add(src);

        chrome.runtime.sendMessage({
          action: 'scoreImage',
          imageUrl: src
        }, (response) => {
          if (response && response.isAiGenerated) {
            const pct = Math.round((response.confidence || 0) * 100);
            window.mascot.flag(
              src,
              'ai-media',
              `AI-generated media detected (${pct}% confidence)`,
              img
            );
          }
        });
      }
    });
  }, { rootMargin: '300px' });

  // Observe images -- skips icons/avatars (too small) and data: URIs
  // (not a fetchable URL for the server to re-download and classify).
  const observeImages = () => {
    document.querySelectorAll('img').forEach(img => {
      if (observedImages.has(img)) return;
      if (img.src.startsWith('data:')) return;
      if (img.naturalWidth < 150 || img.naturalHeight < 150) return;

      observedImages.add(img);
      imageObserver.observe(img);
    });
  };

  // Observe text nodes
  const observeTextNodes = () => {
    const selectors = [
      '[role="article"]',
      '[role="listitem"]',
      '[class*="message"]',
      '[class*="post"]',
      '[class*="comment"]',
      '[class*="feed"]',
      'p, div[style*="text"]'
    ];

    document.querySelectorAll(selectors.join(',')).forEach(elem => {
      if (!observedElements.has(elem) && elem.textContent.length > 10) {
        observedElements.add(elem);
        observer.observe(elem);
      }
    });
  };

  observeTextNodes();
  observeImages();

  const mutationObserver = new MutationObserver(() => {
    observeTextNodes();
    observeImages();
  });

  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true
  });
}, 500);
