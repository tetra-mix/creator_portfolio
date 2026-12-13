// Book pages live in /content/pages/NN.md and are bundled at build time.
// The number in the file name is the 1-based page number; missing numbers become blank pages.
const files = import.meta.glob<string>('/content/pages/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function toPages(modules: Record<string, string>): string[] {
  const pages: string[] = [];
  for (const [path, markdown] of Object.entries(modules)) {
    const match = /\/(\d+)\.md$/.exec(path);
    if (!match) {
      console.warn(`[content] ignoring ${path}: file name must be a page number like 01.md`);
      continue;
    }
    pages[Number(match[1]) - 1] = markdown;
  }
  return Array.from(pages, (page) => page ?? '');
}

export const bookPages: string[] = toPages(files);
