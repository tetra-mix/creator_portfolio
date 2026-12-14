// Vite plugin: render content/pages/*.md into plain HTML and put it in index.html as the
// "text version" of the book. The 3D book draws everything on <canvas>, which search engines
// and screen readers can't read; this gives them (and anyone who prefers text, has no
// WebGL, or has JavaScript off) the same content as real HTML.
//
// The markup goes where index.html has the <!--text-version--> marker. Visibility is handled
// by CSS/JS in index.html and main.ts: visible without JS, hidden behind a toggle with JS.
import fs from 'node:fs';
import path from 'node:path';
import { Marked, type Tokens } from 'marked';
import type { Plugin, ResolvedConfig } from 'vite';

const PAGES_DIR = 'content/pages';
const MARKER = '<!--text-version-->';

function readPages(root: string): Array<{ number: number; markdown: string }> {
  const dir = path.join(root, PAGES_DIR);
  return fs
    .readdirSync(dir)
    .map((file) => ({ file, match: /^(\d+)\.md$/.exec(file) }))
    .filter((f): f is { file: string; match: RegExpExecArray } => f.match !== null)
    .map(({ file, match }) => ({
      number: Number(match[1]),
      markdown: fs.readFileSync(path.join(dir, file), 'utf8'),
    }))
    .sort((a, b) => a.number - b.number);
}

function createMarked(base: string): Marked {
  const withBase = (href: string) =>
    href.startsWith('/') && !href.startsWith('//') ? `${base.replace(/\/$/, '')}${href}` : href;
  return new Marked({
    // The book pages use single newlines as line breaks.
    breaks: true,
    walkTokens(token) {
      if (token.type === 'image') {
        const image = token as Tokens.Image;
        image.href = withBase(image.href);
      }
    },
    renderer: {
      // The page's <h1> is the site title; push page headings down one level.
      heading({ tokens, depth }) {
        const level = Math.min(6, depth + 1);
        return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>\n`;
      },
    },
  });
}

// The book renderer treats every line on its own, so a plain line right after a list item
// (e.g. the next year in History) is a new block. In Markdown it would continue the list
// item, so separate it with a blank line.
function endListsAtPlainLines(markdown: string): string {
  const isItem = (line: string) => /^\s*[-*+]\s/.test(line);
  const out: string[] = [];
  for (const line of markdown.split('\n')) {
    const prev = out[out.length - 1];
    if (prev !== undefined && isItem(prev) && !isItem(line) && line.trim() !== '') out.push('');
    out.push(line);
  }
  return out.join('\n');
}

export function renderTextVersion(root: string, base: string): string {
  const marked = createMarked(base);
  const sections = readPages(root)
    .filter((p) => p.markdown.trim() !== '')
    .map((p) => {
      const html = (marked.parse(endListsAtPlainLines(p.markdown)) as string)
        // External links open in a new tab, without giving it access to this page.
        .replace(
          /<a href="(https?:[^"]*)"/g,
          '<a href="$1" target="_blank" rel="noopener noreferrer"',
        )
        .replace(/<img /g, '<img loading="lazy" decoding="async" ');
      return `<section class="tv-page" aria-label="${p.number} ページ">\n${html}</section>`;
    });

  return [
    '<main id="text-version" class="text-version" lang="ja">',
    '  <header class="tv-header">',
    '    <h1>Ryoma Yoshitaka</h1>',
    '    <p class="tv-lead">Digital Creator &amp; Developer — ポートフォリオ（テキスト版）</p>',
    '    <p class="tv-notice" hidden></p>',
    '    <button type="button" class="tv-close" hidden>3D の本に戻る</button>',
    '  </header>',
    ...sections,
    '</main>',
  ].join('\n');
}

export function textVersionPlugin(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'text-version',
    configResolved(resolved) {
      config = resolved;
    },
    // Rebuild the HTML when a page changes during `pnpm dev`.
    configureServer(server) {
      server.watcher.add(path.join(config.root, PAGES_DIR));
      server.watcher.on('change', (file) => {
        if (file.includes(`${path.sep}${PAGES_DIR.replace('/', path.sep)}${path.sep}`)) {
          server.ws.send({ type: 'full-reload' });
        }
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes(MARKER)) return html;
        return html.replace(MARKER, renderTextVersion(config.root, config.base));
      },
    },
  };
}
