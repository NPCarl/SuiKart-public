// Shared helpers for menus built from HTML strings. Everything a player typed, and everything read
// from a wallet or the chain, goes through esc() (or textContent) before it reaches the page.
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
