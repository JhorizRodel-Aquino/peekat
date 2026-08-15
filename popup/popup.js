const DEFAULTS = { enabled: true, highlightEnabled: true, meerkatPosition: 'right' };

const enableToggle = document.getElementById('enable-toggle');
const highlightToggle = document.getElementById('highlight-toggle');
const positionToggle = document.getElementById('position-toggle');

function applyPositionUI(pos) {
  positionToggle.querySelectorAll('button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.pos === pos);
  });
}

// Highlight/position only matter while the extension itself is active --
// greyed out (not just visually, actually disabled) rather than left live
// and misleading when there's nothing running to apply them to.
function applyEnabledUI(enabled) {
  highlightToggle.disabled = !enabled;
  positionToggle.querySelectorAll('button').forEach(btn => { btn.disabled = !enabled; });
  positionToggle.style.opacity = enabled ? '1' : '0.5';
}

chrome.storage.sync.get(DEFAULTS, (settings) => {
  enableToggle.checked = settings.enabled;
  highlightToggle.checked = settings.highlightEnabled;
  applyPositionUI(settings.meerkatPosition);
  applyEnabledUI(settings.enabled);
});

enableToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ enabled: e.target.checked });
  applyEnabledUI(e.target.checked);
});

highlightToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ highlightEnabled: e.target.checked });
});

positionToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-pos]');
  if (!btn || btn.disabled) return;
  applyPositionUI(btn.dataset.pos);
  chrome.storage.sync.set({ meerkatPosition: btn.dataset.pos });
});
