import './style.css';
import { createCircuit } from './circuit';
import { setupScramble } from './scramble';
import { setupContact } from './contact';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const circuit = createCircuit(reducedMotion);
setupScramble(reducedMotion);
setupContact();

const meterValue = document.getElementById('meter-value');
const meterBar = document.querySelector<HTMLElement>('#meter-bar i');

let raf = 0;
let last = performance.now();
const loop = (now: number) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const progress = circuit.tick(dt);
  const pct = Math.round(progress * 100);
  if (meterValue) meterValue.textContent = String(pct).padStart(3, '0');
  if (meterBar) meterBar.style.transform = `scaleX(${progress})`;
  raf = requestAnimationFrame(loop);
};

function relayout() {
  circuit.layout();
}

relayout();
raf = requestAnimationFrame(loop);

// Layout depends on web fonts and lazy images; re-route the trace whenever the page resizes.
new ResizeObserver(relayout).observe(document.body);
void document.fonts.ready.then(relayout);

document.addEventListener('visibilitychange', () => {
  cancelAnimationFrame(raf);
  if (!document.hidden) {
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
});

// Pointer position drives a faint glow on the board, like a probe hovering over it.
window.addEventListener('pointermove', (e) => {
  document.documentElement.style.setProperty('--mx', `${e.clientX}px`);
  document.documentElement.style.setProperty('--my', `${e.clientY}px`);
});
