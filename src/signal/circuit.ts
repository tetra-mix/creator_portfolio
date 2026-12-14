// The board: one PCB-style trace that runs down the page through every section's pad.
// Scrolling sends the signal along it; each pad it reaches "powers on" its section.

type Point = { x: number; y: number };

export interface Circuit {
  // Recompute the trace from the current layout (call on resize / font load).
  layout(): void;
  // Advance the signal toward the scroll position. Returns lit progress 0..1.
  tick(dt: number): number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHAMFER = 28;
const PULSE_SPEED = 900; // px per second along the trace
const PULSE_LEN = 70;

// Mulberry32: tiny deterministic PRNG so the background traces don't reshuffle on resize.
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Orthogonal route with 45° chamfers, the way PCB traces turn: down, across, down.
function route(a: Point, b: Point): Point[] {
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1) return [b];
  const dir = Math.sign(dx);
  const ymid = a.y + (b.y - a.y) * 0.5;
  const c = Math.max(2, Math.min(CHAMFER, Math.abs(dx) / 2, (b.y - a.y) / 4));
  return [
    { x: a.x, y: ymid - c },
    { x: a.x + dir * c, y: ymid },
    { x: b.x - dir * c, y: ymid },
    { x: b.x, y: ymid + c },
    b,
  ];
}

function toPath(points: Point[]): string {
  return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
}

function segLen(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// Length along the polyline at which it first reaches height y (the trace only ever moves down
// or sideways, so this is monotonic in y).
function lengthAtY(points: Point[], y: number): number {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const l = segLen(a, b);
    if (b.y <= y) {
      acc += l;
      continue;
    }
    if (a.y < y) acc += l * ((y - a.y) / (b.y - a.y));
    return acc;
  }
  return acc;
}

function pointAt(points: Point[], len: number): Point {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const l = segLen(a, b);
    if (acc + l >= len) {
      const t = l ? (len - acc) / l : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    acc += l;
  }
  return points[points.length - 1] ?? { x: 0, y: 0 };
}

function nodeX(kind: string, rect: DOMRect, vw: number): number {
  if (vw < 760) return 22; // narrow screens: the bus runs down the left gutter
  switch (kind) {
    case 'left':
      return Math.max(28, rect.left - 40);
    case 'right':
      return Math.min(vw - 40, Math.max(rect.right + 36, vw * 0.86));
    case 'start':
      return rect.left + rect.width / 2;
    default:
      return vw / 2;
  }
}

export function createCircuit(reducedMotion: boolean): Circuit {
  const svg = document.getElementById('board') as unknown as SVGSVGElement;
  const bg = document.getElementById('board-bg') as unknown as SVGGElement;
  const base = document.getElementById('trace-base') as unknown as SVGPathElement;
  const lit = document.getElementById('trace-lit') as unknown as SVGPathElement;
  const pulseLayer = document.getElementById('trace-pulses') as unknown as SVGGElement;
  const head = document.getElementById('signal-head') as unknown as SVGCircleElement;
  const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-node]'));

  let points: Point[] = [];
  let total = 1;
  let nodeLens: number[] = [];
  let current = 0;
  const pulses: { el: SVGPathElement; pos: number }[] = [];

  for (let i = 0; i < 3; i++) {
    const el = document.createElementNS(SVG_NS, 'path');
    el.setAttribute('class', 'trace trace--pulse');
    pulseLayer.appendChild(el);
    pulses.push({ el, pos: -i * 420 });
  }

  function drawBackground(width: number, height: number) {
    bg.replaceChildren();
    const rand = rng(2026);
    const count = Math.round((width * height) / 80000);
    const step = 24;
    for (let i = 0; i < count; i++) {
      let x = Math.round((rand() * width) / step) * step;
      let y = Math.round((rand() * height) / step) * step;
      const pts: Point[] = [{ x, y }];
      const legs = 2 + Math.floor(rand() * 3);
      for (let j = 0; j < legs; j++) {
        const len = step * (2 + Math.floor(rand() * 8));
        const dir = Math.floor(rand() * 4);
        if (dir === 0) x += len;
        else if (dir === 1) x -= len;
        else if (dir === 2) y += len;
        else {
          x += len * (rand() < 0.5 ? -1 : 1);
          y += len;
        }
        pts.push({ x, y });
      }
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', toPath(pts));
      path.setAttribute('class', 'trace trace--bg');
      bg.appendChild(path);
      const end = pts[pts.length - 1];
      const via = document.createElementNS(SVG_NS, 'circle');
      via.setAttribute('cx', String(end.x));
      via.setAttribute('cy', String(end.y));
      via.setAttribute('r', '3.5');
      via.setAttribute('class', 'via');
      bg.appendChild(via);
    }
  }

  function layout() {
    const vw = document.documentElement.clientWidth;
    const height = document.documentElement.scrollHeight;
    svg.setAttribute('width', String(vw));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', `0 0 ${vw} ${height}`);
    svg.style.height = `${height}px`;

    const anchors = nodes.map((el) => {
      const r = el.getBoundingClientRect();
      const y = r.top + window.scrollY + r.height / 2;
      const kind = el.dataset.node ?? 'center';
      // Pads take their x from their section (they are moved onto the trace below); the start
      // chip is a fixed part of the hero and is its own anchor.
      const host = kind === 'start' ? el : (el.closest('section, footer') ?? el);
      const box = host === el ? r : (host.querySelector('h2, p')?.getBoundingClientRect() ?? r);
      return { x: nodeX(kind, box, vw), y };
    });

    points = [anchors[0]];
    nodeLens = [0];
    let acc = 0;
    for (let i = 1; i < anchors.length; i++) {
      const prev = points[points.length - 1];
      for (const p of route(prev, anchors[i])) {
        acc += segLen(points[points.length - 1], p);
        points.push(p);
      }
      nodeLens.push(acc);
      // Park each pad element on the trace so the HTML and the drawing line up.
      const el = nodes[i];
      if (el.classList.contains('pad')) {
        const parent = el.offsetParent as HTMLElement | null;
        const pr = parent?.getBoundingClientRect();
        if (pr) el.style.left = `${anchors[i].x - pr.left}px`;
      }
    }
    total = Math.max(1, acc);
    const d = toPath(points);
    base.setAttribute('d', d);
    lit.setAttribute('d', d);
    for (const p of pulses) p.el.setAttribute('d', d);
    lit.style.strokeDasharray = `${total}`;
    drawBackground(vw, height);
    if (reducedMotion) current = total;
  }

  function tick(dt: number) {
    const target = reducedMotion
      ? total
      : lengthAtY(points, window.scrollY + window.innerHeight * 0.62);
    // Ease toward the target so the signal visibly travels instead of snapping.
    current += (target - current) * Math.min(1, dt * 6);
    lit.style.strokeDashoffset = `${total - current}`;

    const hp = pointAt(points, current);
    head.setAttribute('cx', hp.x.toFixed(1));
    head.setAttribute('cy', hp.y.toFixed(1));

    // Pulses run from the source to the signal head, then loop.
    for (const p of pulses) {
      p.pos += dt * PULSE_SPEED;
      if (p.pos > current + PULSE_LEN) p.pos = -Math.random() * 300;
      const start = Math.max(0, p.pos - PULSE_LEN);
      const end = Math.min(current, p.pos);
      const len = Math.max(0, end - start);
      p.el.style.strokeDasharray = `0 ${start} ${len} ${total}`;
      p.el.style.opacity = reducedMotion || len <= 0 ? '0' : '1';
    }

    nodes.forEach((el, i) => {
      const on = current >= nodeLens[i] - 2;
      const section = el.closest('[data-section], .hero, .foot');
      el.classList.toggle('is-live', on);
      section?.classList.toggle('is-live', on);
    });
    document.body.classList.toggle('is-powered', current > 8);
    return current / total;
  }

  return { layout, tick };
}
