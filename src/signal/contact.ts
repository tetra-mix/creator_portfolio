// Same Formspree endpoint as the book site's letter form.
const FORMSPREE_ENDPOINT = 'https://formspree.io/f/xvznvpqz';

export function setupContact() {
  const form = document.getElementById('tx-form') as HTMLFormElement | null;
  const status = document.getElementById('tx-status');
  if (!form || !status) return;
  let sending = false;

  const show = (text: string, state: 'sending' | 'sent' | 'error') => {
    status.textContent = text;
    form.dataset.state = state;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '').trim();
    const message = String(data.get('message') ?? '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      show('返信先のメールアドレスを入力してください', 'error');
      return;
    }
    if (!message) {
      show('メッセージを入力してください', 'error');
      return;
    }
    sending = true;
    show('TRANSMITTING…', 'sending');
    try {
      const res = await fetch(FORMSPREE_ENDPOINT, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: data,
      });
      if (!res.ok) throw new Error(String(res.status));
      show('送信しました。信号は届きました。', 'sent');
      form.reset();
    } catch {
      show('送信できませんでした。もう一度お試しください。', 'error');
    } finally {
      sending = false;
    }
  });
}
