# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A 3D interactive portfolio: a Three.js book sitting on a desk that the visitor opens
and flips through. Each spread of pages renders Markdown content (from
`content/pages/*.md`) onto canvas textures. It ships as a static site to GitHub Pages under the
`/creator_portfolio/` base path.

There is no UI framework — the app is plain Three.js + TypeScript bootstrapped from
`src/app/main.ts`.

## Commands

- `pnpm dev` — Vite dev server with HMR.
- `pnpm build` — `tsc -b` type-check, then Vite production build.
- `pnpm preview` — serve the production build locally.
- `pnpm lint` / `pnpm lint:fix` — ESLint.
- `pnpm format` / `pnpm format:check` — Prettier.
- `pnpm image <file...> [--name x] [--force]` — convert images to WebP (≤1024px, q80, metadata
  stripped) into `public/images/` and print the Markdown snippet. Originals are not copied in.
- `pnpm check:images` — fail if `public/images/` has non-WebP (except `profile.jpg`) or >300KB files.

There is **no test runner configured**. AGENTS.md suggests Vitest with colocated
`src/**/__tests__/*.test.ts` if you add logic-heavy code, but none exists yet.

`.husky/pre-push` runs `format:check`, `lint`, `check:images`, and `build` — all must pass to push.

Use **pnpm 12** (not npm/yarn); the version is pinned by `packageManager` in `package.json`.
Built with Vite 8.

## Branches

- `dev` is the working branch: open feature/fix PRs (and Renovate PRs) against `dev`.
- `main` is the release branch — every push deploys to GitHub Pages. It only accepts PRs
  from `dev` (enforced by `.github/workflows/main-from-dev.yml` + a ruleset); merge them
  with a merge commit so `dev` and `main` don't diverge.
- Releases: the version lives in `package.json`. Run **Actions > Prepare release**
  (patch/minor/major) to bump it on `dev`, then merge `dev` → `main`. The release PR must
  carry an untagged version (`version-bump` check), and after a successful deploy
  `deploy.yml` tags the commit `v<version>` and publishes a GitHub Release with generated notes.

## Architecture

Entry flow in `src/app/main.ts`:

1. `bookPages` (`features/content/pages.ts`) is built at compile time from
   `content/pages/NN.md` via `import.meta.glob(..., { query: '?raw' })`. The result is
   `string[]` — one Markdown string per content page.
2. `CONFIG.pageCount` is set at runtime to `ceil(bookPages.length / 2)` — **two content
   pages (front + back) per physical sheet/spread**. This 2:1 mapping is the single most
   important invariant; tab navigation and flip math all depend on it.
3. The scene, desk, book mesh, props, and sticky tabs are built; `setupInteractions` wires
   up pointer/raycaster handling.

Module layout (feature-first under `src/`):

- `shared/three/` — `config.ts` (the central tunable `CONFIG` object: geometry, colors,
  lighting, tabs, animation), `scene.ts` (camera/renderer/lights; **OrbitControls is
  disabled** — the camera is locked and only auto-fits to viewport), `types.ts` (the
  `userData` contracts attached to meshes).
- `features/book/` — `book.ts` builds desk + book geometry (back cover, pivoting front
  cover, and `pageCount` page groups, each with front/back meshes). `tabs.ts` attaches
  sticky-note tabs parented to specific page meshes. `props.ts` adds pencil/mug.
- `features/content/` — `pages.ts` (bundles `content/pages/*.md` into `bookPages`), `state.ts`
  (module-level singleton holding current content; read via `getBookContent()`).
- `features/interaction/` — `interactions.ts` is the largest/most subtle file: raycasting,
  cover open/close, page flipping, the "tap to open" teaser animation, viewport-based camera
  scaling, letter mode, and link click handling. Book navigation is one **position** model
  (`-1` = cover closed, `0..N` = pages turned); page/cover clicks, tabs, HUD buttons and arrow
  keys all go through `goTo()`, which staggers multi-page jumps. 3D actions fire on canvas
  `click`, hover raycasts are throttled to one per frame. `hud.ts` is the DOM overlay
  (prev / page / next / text version; back / send in letter mode). `linkRegistry.ts` maps UV
  hit coordinates on a page back to clicked link URLs.
- `shared/render/textures.ts` — generates canvas textures (procedural wood for the desk,
  per-page Markdown textures at a fixed 3x scale, sRGB, max anisotropy, cached by
  `index:side`). Page images load lazily: `requestPageImages()` is called for the spread
  around the current position. Pages that overflow are shrunk to fit above the page number.
- `build/textVersion.ts` — Vite plugin that renders `content/pages/*.md` to HTML (with
  `marked`, build time only) into index.html's `<!--text-version-->` marker. Without JS it is
  the page; with JS it's behind the HUD's テキスト版 button (`features/content/textVersion.ts`),
  and it's shown automatically when WebGL is unavailable.
- `shared/markdown/markdownRenderer.ts` — a **hand-rolled Markdown→canvas renderer** (no
  markdown library). Handles headings, images, tables, and links, and records `LinkRect`s so
  clicks can be hit-tested. URL resolution respects the Vite `BASE_URL` for site-root paths.

### Key conventions / gotchas

- **`userData` is the type system for meshes.** Interactions discover what an object is by
  reading typed `userData` (`isCover`, `isPageMesh`, `pageIndex`, `isTab`, etc. — defined in
  `shared/three/types.ts`). When adding interactive geometry, attach the matching `userData`.
- **Physical page index is reversed vs. logical reading order** — page group index
  `total - 1 - spreadIndex`. Flip counts (`computeDesiredFlipsFromObject`,
  `navigateToFlipCount`) encode this; mirror that logic rather than reinventing it.
- **Back-side textures/UVs are mirrored.** `makeSetPageTexture` and the link hit-test flip
  UV/rotation for `side === 'back'`. Account for this when touching page rendering or links.
- Tabs are configured in `CONFIG.tabs` with **1-based** `pageIndex` for UX, converted to
  0-based + spread index internally.
- Animations go through GSAP with `CONFIG.animDuration` / `CONFIG.animEase`; a `busy` flag in
  interactions guards against overlapping flip sequences. `prefers-reduced-motion` speeds the
  GSAP global timeline up (near-instant) and skips the cover teaser.
- `window.setPageTexture(pageIndex, texture, side)` is exposed globally (typed in
  `src/global.d.ts`) for runtime texture swaps.

## Content

Book pages are Markdown files in `content/pages/`, one per page. The file name is the
1-based page number (`01.md`, `02.md`, …); a missing number becomes a blank page. Odd and
even pages share a physical sheet (front/back), so inserting a page shifts every later spread
— check `CONFIG.tabs` page indexes afterwards. The directory is in `.prettierignore` because
the hand-rolled renderer is whitespace-sensitive. Images go in `public/images/` as WebP — add them with `pnpm image <file>` rather than
copying files in — and are referenced as `/images/name.webp`.

## Style

TypeScript, ES modules, 2-space indent, single quotes, semicolons, trailing commas,
`printWidth` 100 (Prettier-enforced). `tsconfig.app.json` is strict with `noUnusedLocals`
and `noUnusedParameters` — unused symbols fail the build. Filenames `camelCase`, types
`PascalCase`. Prefer named exports for utilities. Colocate helpers near usage.
