// On-screen controls layered over the 3D scene (styled in index.html).
// - book mode:   previous / page indicator / next
// - letter mode: back to the book / hint / send
// Real <button>s, so they work with keyboard and screen readers, and clicks on them
// never reach the 3D canvas underneath.

export interface HudActions {
  prev(): void;
  next(): void;
  back(): void;
  send(): void;
  text(): void;
}

export interface PageState {
  label: string; // e.g. "表紙", "2–3 / 14"
  canPrev: boolean;
  canNext: boolean;
}

export interface Hud {
  setMode(mode: 'book' | 'letter'): void;
  setPage(state: PageState): void;
  dispose(): void;
}

function button(className: string, text: string, label: string, onClick: () => void) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = text;
  el.setAttribute('aria-label', label);
  el.addEventListener('click', onClick);
  return el;
}

export function createHud(actions: HudActions): Hud {
  const nav = document.createElement('nav');
  nav.id = 'book-nav';
  nav.className = 'hud';
  nav.setAttribute('aria-label', 'ページ操作');
  const prev = button('hud-btn', '‹', '前のページ', actions.prev);
  const next = button('hud-btn', '›', '次のページ', actions.next);
  const indicator = document.createElement('span');
  indicator.className = 'hud-label';
  indicator.setAttribute('aria-live', 'polite');
  const text = button('hud-btn hud-wide', 'テキスト版', 'テキスト版で読む', actions.text);
  nav.append(prev, indicator, next, text);

  const letterBar = document.createElement('div');
  letterBar.id = 'letter-bar';
  letterBar.className = 'hud';
  letterBar.hidden = true;
  letterBar.setAttribute('role', 'toolbar');
  letterBar.setAttribute('aria-label', 'お問い合わせ');
  const back = button('hud-btn hud-wide', '← 本に戻る', '本に戻る (Esc)', actions.back);
  const hint = document.createElement('span');
  hint.className = 'hud-hint';
  hint.textContent = 'ポストをタップしても送信できます';
  const send = button('hud-btn hud-wide hud-primary', '送信 ✉', '送信する', actions.send);
  letterBar.append(back, hint, send);

  document.body.append(nav, letterBar);

  return {
    setMode(mode) {
      nav.hidden = mode !== 'book';
      letterBar.hidden = mode !== 'letter';
    },
    setPage({ label, canPrev, canNext }) {
      indicator.textContent = label;
      prev.disabled = !canPrev;
      next.disabled = !canNext;
    },
    dispose() {
      nav.remove();
      letterBar.remove();
    },
  };
}
