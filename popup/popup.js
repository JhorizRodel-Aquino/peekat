document.getElementById('enable-toggle').addEventListener('change', (e) => {
  chrome.storage.sync.set({ enabled: e.target.checked });
});

chrome.storage.sync.get(['enabled'], (result) => {
  document.getElementById('enable-toggle').checked = result.enabled !== false;
});
