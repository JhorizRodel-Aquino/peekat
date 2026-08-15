const DEFAULTS = {
  enabled: true,
  autoDetectEnabled: true,
  highlightEnabled: true,
  autoAnalyzeSelection: false,
  meerkatPosition: 'right',
};

const enableToggle = document.getElementById('enable-toggle');
const autoDetectToggle = document.getElementById('auto-detect-toggle');
const highlightToggle = document.getElementById('highlight-toggle');
const autoAnalyzeToggle = document.getElementById('auto-analyze-toggle');
const positionToggle = document.getElementById('position-toggle');

function applyPositionUI(pos) {
  positionToggle.querySelectorAll('button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.pos === pos);
  });
}

// Everything else only matters while the extension itself is active --
// greyed out (not just visually, actually disabled) rather than left live
// and misleading when there's nothing running to apply them to.
function applyEnabledUI(enabled) {
  [autoDetectToggle, highlightToggle, autoAnalyzeToggle].forEach(t => { t.disabled = !enabled; });
  positionToggle.querySelectorAll('button').forEach(btn => { btn.disabled = !enabled; });
  positionToggle.style.opacity = enabled ? '1' : '0.5';
}

chrome.storage.sync.get(DEFAULTS, (settings) => {
  enableToggle.checked = settings.enabled;
  autoDetectToggle.checked = settings.autoDetectEnabled;
  highlightToggle.checked = settings.highlightEnabled;
  autoAnalyzeToggle.checked = settings.autoAnalyzeSelection;
  applyPositionUI(settings.meerkatPosition);
  applyEnabledUI(settings.enabled);
});

enableToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ enabled: e.target.checked });
  applyEnabledUI(e.target.checked);
});

autoDetectToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ autoDetectEnabled: e.target.checked });
});

highlightToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ highlightEnabled: e.target.checked });
});

autoAnalyzeToggle.addEventListener('change', (e) => {
  chrome.storage.sync.set({ autoAnalyzeSelection: e.target.checked });
});

positionToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-pos]');
  if (!btn || btn.disabled) return;
  applyPositionUI(btn.dataset.pos);
  chrome.storage.sync.set({ meerkatPosition: btn.dataset.pos });
});
