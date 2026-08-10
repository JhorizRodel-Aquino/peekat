// Wait for mascot to initialize
setTimeout(() => {
  if (!window.mascot) return;

  const processedElements = new WeakSet();
  const observedElements = new Set();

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

  const mutationObserver = new MutationObserver(() => {
    observeTextNodes();
  });

  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true
  });
}, 500);
