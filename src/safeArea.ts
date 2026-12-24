// The screen's safe area: how far the notch, rounded corners and home bar reach in, in CSS px.

/**
 * Reads the insets through a hidden probe padded by env(safe-area-inset-*), since script cannot read env() directly.
 * Called from the page that owns the screen (a frame cannot read its parent's insets).
 */
export function readSafeAreaInsets() {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const out = {
    t: parseFloat(cs.paddingTop) || 0,
    r: parseFloat(cs.paddingRight) || 0,
    b: parseFloat(cs.paddingBottom) || 0,
    l: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return out;
}
