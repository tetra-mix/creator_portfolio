import type { LetterCanvas, LetterField, LetterStatus, LetterValues } from './letterCanvas';

// Formspree endpoint for this site's contact form.
const FORMSPREE_ENDPOINT = 'https://formspree.io/f/xvznvpqz';

// Letter writing controller. No modal: the user writes directly onto the 3D
// sheet, which has three fields (subject / email / message). A single hidden
// <textarea> captures keystrokes for whichever field is active; tapping a region
// on the paper switches the active field (driven from interactions.ts via the
// canvas hitTest). Sending is triggered by clicking the desk post; send progress
// is surfaced via a small status toast (not on the sheet).
export interface LetterWriter {
  // Enter writing mode and focus the given field (opens the mobile keyboard).
  begin(field?: LetterField): void;
  // Switch the active field (e.g. the user tapped another region).
  focusField(field: LetterField): void;
  // Submit the letter to Formspree. `onSent` runs once on a successful send
  // (used to play the "letter flies into the post" animation). No-op while
  // already sending or already sent (prevents duplicate submissions).
  submit(onSent?: () => void): void;
  // Clear all fields back to a blank, idle letter (after a successful post).
  reset(): void;
  // Leave writing mode.
  end(): void;
  // Move the hidden input to the active field's on-screen position (call after the camera
  // moves or the window resizes) so the IME candidate window appears next to it.
  reposition(): void;
  dispose(): void;
}

export interface LetterWriterOptions {
  // Screen position (CSS px) of a field's first line, or null if unknown.
  anchor?: (field: LetterField) => { x: number; y: number } | null;
}

// A small, transient toast that surfaces send progress (sending / sent / error)
// without putting any UI on the 3D sheet. Mirrors the #click-hint styling.
function createStatusToast() {
  const el = document.createElement('div');
  el.id = 'contact-status';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
  let hideTimer = 0;

  return {
    // `message` overrides the default text for the status (used for specific
    // validation hints like "メールアドレスを入力してください").
    show(status: LetterStatus, message?: string) {
      window.clearTimeout(hideTimer);
      const text =
        message ??
        (status === 'sending'
          ? '送信中…'
          : status === 'sent'
            ? '送信しました ✉'
            : status === 'error'
              ? '送信できませんでした。もう一度お試しください。'
              : '');
      if (!text) {
        el.classList.remove('is-visible');
        return;
      }
      el.textContent = text;
      el.classList.toggle('is-error', status === 'error');
      el.classList.add('is-visible');
      // Auto-dismiss terminal states; keep "Sending…" until it resolves.
      if (status === 'sent' || status === 'error') {
        hideTimer = window.setTimeout(() => el.classList.remove('is-visible'), 3200);
      }
    },
    dispose() {
      window.clearTimeout(hideTimer);
      el.remove();
    },
  };
}

export function createLetterWriter(
  letter: LetterCanvas,
  options: LetterWriterOptions = {},
): LetterWriter {
  const values: LetterValues = { subject: '', email: '', message: '' };
  let active: LetterField = 'subject';
  let writing = false;
  let caretOn = true;
  let blinkTimer = 0;
  let status: LetterStatus = 'idle';

  // One hidden, focusable textarea reused for every field: invisible, but a real input so
  // desktop focus, the mobile keyboard and IME composition all work. It is moved onto the
  // active field (see reposition) so the IME candidate window shows up next to the text.
  // 16px font keeps iOS from zooming the page when it gains focus.
  const input = document.createElement('textarea');
  input.id = 'letter-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Write your message');
  input.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'width:1px',
    'height:1px',
    'font-size:16px',
    'opacity:0',
    'color:transparent',
    'background:transparent',
    'caret-color:transparent',
    'border:0',
    'outline:none',
    'padding:0',
    'margin:0',
    'resize:none',
    'overflow:hidden',
    'z-index:5',
  ].join(';');
  document.body.appendChild(input);

  const toast = createStatusToast();
  const setStatus = (s: LetterStatus, message?: string) => {
    status = s;
    toast.show(s, message);
  };

  const render = () =>
    letter.draw(values, active, writing && caretOn, writing, input.selectionStart ?? undefined);

  const reposition = () => {
    const p = options.anchor?.(active);
    if (!p) return;
    input.style.left = `${Math.round(p.x)}px`;
    input.style.top = `${Math.round(p.y)}px`;
  };

  // Email/subject are single-line: collapse newlines as the user types.
  const onInput = () => {
    caretOn = true;
    const v = active === 'message' ? input.value : input.value.replace(/\n/g, '');
    values[active] = v;
    // Editing after a send/error clears the status so the toast goes away.
    if (status === 'sent' || status === 'error') setStatus('idle');
    render();
  };
  input.addEventListener('input', onInput);

  // Enter advances subject -> email -> message (message keeps newlines).
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && active !== 'message') {
      e.preventDefault();
      focusField(active === 'subject' ? 'email' : 'message');
    }
  };
  input.addEventListener('keydown', onKeyDown);

  // Arrow keys / Home / End move the caret without an input event: redraw it there.
  const onCaretMove = () => {
    caretOn = true;
    render();
  };
  input.addEventListener('keyup', onCaretMove);
  input.addEventListener('select', onCaretMove);

  // Keep focus on the field while writing so desktop typing never silently stops.
  const onFocusOut = () => {
    if (!writing) return;
    window.setTimeout(() => {
      if (writing) input.focus({ preventScroll: true });
    }, 0);
  };
  input.addEventListener('focusout', onFocusOut);

  const startBlink = () => {
    window.clearInterval(blinkTimer);
    caretOn = true;
    render();
    blinkTimer = window.setInterval(() => {
      caretOn = !caretOn;
      render();
    }, 530);
  };
  const stopBlink = () => {
    window.clearInterval(blinkTimer);
    blinkTimer = 0;
  };

  function focusField(field: LetterField) {
    active = field;
    // Matching on-screen keyboard and IME behaviour for the field.
    input.inputMode = field === 'email' ? 'email' : 'text';
    input.enterKeyHint = field === 'message' ? 'enter' : 'next';
    input.setAttribute('autocapitalize', field === 'email' ? 'off' : 'sentences');
    input.setAttribute(
      'aria-label',
      field === 'subject' ? 'タイトル' : field === 'email' ? 'メールアドレス' : '内容',
    );
    reposition();
    input.value = values[field];
    // Move the textarea caret to the end of the existing content.
    const len = input.value.length;
    input.setSelectionRange(len, len);
    input.focus({ preventScroll: true });
    caretOn = true;
    render();
  }

  return {
    begin(field: LetterField = 'subject') {
      writing = true;
      focusField(field); // focus() runs in the tap gesture -> mobile keyboard
      startBlink();
    },
    focusField,
    submit(onSent?: () => void) {
      // Block while a request is in flight AND after a success, so the in-flight
      // letter (which is flying off) can't be submitted again.
      if (status === 'sending' || status === 'sent') return;

      // Minimal client-side validation; mirror what Formspree expects.
      const email = values.email.trim();
      const message = values.message.trim();
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      if (!emailOk || !message) {
        setStatus(
          'error',
          !emailOk ? 'メールアドレスを正しく入力してください。' : '本文を入力してください。',
        );
        // Re-enter writing mode and focus the field that needs fixing so the
        // caret blinks and keystrokes are captured even if the post was tapped
        // after focus was lost.
        writing = true;
        focusField(!emailOk ? 'email' : 'message');
        startBlink();
        return;
      }

      setStatus('sending');
      // Stop editing UI while the request is in flight.
      writing = false;
      input.blur();
      stopBlink();
      render();

      fetch(FORMSPREE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          subject: values.subject.trim() || '(no subject)',
          email,
          message,
          // To harden against spam later, add Formspree's honeypot ("_gotcha":
          // "") or a reCAPTCHA token here.
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`Formspree responded ${res.status}`);
          setStatus('sent');
          render();
          onSent?.();
        })
        .catch((err) => {
          console.error('[contact] send failed', err);
          setStatus('error');
          render();
        });
    },
    reset() {
      values.subject = '';
      values.email = '';
      values.message = '';
      active = 'subject';
      writing = false;
      setStatus('idle');
      input.value = '';
      input.blur();
      stopBlink();
      render();
    },
    end() {
      writing = false;
      input.blur();
      stopBlink();
      render();
    },
    reposition,
    dispose() {
      stopBlink();
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('focusout', onFocusOut);
      input.removeEventListener('keyup', onCaretMove);
      input.removeEventListener('select', onCaretMove);
      input.remove();
      toast.dispose();
    },
  };
}
