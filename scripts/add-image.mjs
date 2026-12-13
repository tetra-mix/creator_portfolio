#!/usr/bin/env node
// Convert images to WebP for the book pages and save them into public/images/.
//
//   pnpm image ~/Desktop/photo.png              -> public/images/photo.webp
//   pnpm image ~/Desktop/IMG_0001.jpg --name kit -> public/images/kit.webp
//   pnpm image a.png b.jpg                      -> converts both
//   add --force to overwrite an existing file
//
// Originals are not copied into the repo, so large source files never enter git history.
// Metadata (EXIF, GPS) is stripped. Names are limited to a-z 0-9 _ - for safe URLs.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { IMAGES_DIR, MAX_EDGE, MAX_BYTES } from './imagePolicy.mjs';

const QUALITY = 80;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    force: { type: 'boolean', default: false },
  },
});

if (positionals.length === 0) {
  console.error('Usage: pnpm image <file...> [--name <name>] [--force]');
  process.exit(1);
}
if (values.name && positionals.length > 1) {
  console.error('--name can only be used with a single file');
  process.exit(1);
}

function toSlug(file) {
  const base = path.basename(file, path.extname(file));
  return base
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

const kb = (n) => `${(n / 1024).toFixed(0)}KB`;

fs.mkdirSync(IMAGES_DIR, { recursive: true });
let failed = false;

for (const input of positionals) {
  const name = values.name ? toSlug(values.name) : toSlug(input);
  if (!name) {
    console.error(
      `✗ ${input}: no ASCII file name could be made, pass --name (e.g. --name stackchan)`,
    );
    failed = true;
    continue;
  }
  const output = path.join(IMAGES_DIR, `${name}.webp`);
  if (fs.existsSync(output) && !values.force) {
    console.error(`✗ ${input}: ${path.relative(process.cwd(), output)} exists (use --force)`);
    failed = true;
    continue;
  }

  try {
    const info = await sharp(input)
      .autoOrient()
      .resize(MAX_EDGE, MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toFile(output);
    const before = fs.statSync(input).size;
    const warn = info.size > MAX_BYTES ? `  ⚠ over ${kb(MAX_BYTES)}, the push check will fail` : '';
    console.log(
      `✓ ${path.relative(process.cwd(), output)}  ${info.width}x${info.height}  ${kb(before)} -> ${kb(info.size)}${warn}`,
    );
    console.log(`  ![${name}](/images/${name}.webp)`);
  } catch (err) {
    console.error(`✗ ${input}: ${err.message}`);
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
