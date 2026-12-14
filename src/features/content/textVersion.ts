// Show / hide the HTML text version of the book (rendered into index.html at build time by
// build/textVersion.ts). Visibility is a class on <html> (see the CSS in index.html).

function root(): HTMLElement | null {
  return document.getElementById('text-version');
}

// Open the text version, optionally with a notice (e.g. why the 3D book isn't shown).
// `closable` adds a button back to the 3D book.
export function showTextVersion(options: { notice?: string; closable?: boolean } = {}): void {
  const el = root();
  if (!el) return;
  const notice = el.querySelector<HTMLElement>('.tv-notice');
  if (notice) {
    notice.textContent = options.notice ?? '';
    notice.hidden = !options.notice;
  }
  const close = el.querySelector<HTMLButtonElement>('.tv-close');
  if (close) {
    close.hidden = !options.closable;
    close.onclick = () => hideTextVersion();
  }
  document.documentElement.classList.add('show-text');
  el.scrollTop = 0;
  el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

export function hideTextVersion(): void {
  document.documentElement.classList.remove('show-text');
}

// Esc closes the text version when it was opened from the 3D view.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const close = root()?.querySelector<HTMLButtonElement>('.tv-close');
  if (document.documentElement.classList.contains('show-text') && close && !close.hidden) {
    hideTextVersion();
  }
});
