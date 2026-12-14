// Headings "decode" from noise the first time their section powers on.
const GLYPHS = '01<>/\\[]{}=+*#%&ABCDEFXYZ';

function scrambleText(el: HTMLElement, duration = 900) {
  const targets = el.children.length
    ? Array.from(el.children as HTMLCollectionOf<HTMLElement>)
    : [el];
  const finals = targets.map((t) => t.textContent ?? '');
  const start = performance.now();
  const frame = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    targets.forEach((node, i) => {
      const text = finals[i];
      const revealed = Math.floor(text.length * t);
      let out = text.slice(0, revealed);
      for (let k = revealed; k < text.length; k++) {
        out += text[k] === ' ' ? ' ' : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }
      node.textContent = out;
    });
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function setupScramble(reducedMotion: boolean) {
  if (reducedMotion) return;
  const els = Array.from(document.querySelectorAll<HTMLElement>('[data-scramble]'));
  const done = new WeakSet<HTMLElement>();
  // Sections toggle .is-live from the circuit; watch for it instead of coupling the modules.
  const observer = new MutationObserver(() => {
    for (const el of els) {
      if (done.has(el)) continue;
      const host = el.closest('.is-live');
      if (host && document.body.classList.contains('is-powered')) {
        done.add(el);
        scrambleText(el);
      }
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}
