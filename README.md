# creator_portfolio

A 3D portfolio: a Three.js book on a desk that you open and flip through.
Live: https://tetra-mix.github.io/creator_portfolio/

## Development

Requires Node.js 24+ and pnpm 12 (`npm i -g pnpm@12`).

```sh
pnpm install
pnpm dev        # dev server
pnpm build      # type-check + production build
```

## Editing content

- Pages: `content/pages/NN.md` (file name = page number; missing numbers are blank pages)
- Images: `pnpm image <file>` converts to WebP into `public/images/` and prints the Markdown to paste

Pushing to `main` deploys to GitHub Pages.
