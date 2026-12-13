#!/usr/bin/env node
// Fail if public/images/ contains unconverted or oversized images.
// Runs in pre-push and CI. Fix with: pnpm image <original>

import fs from 'node:fs';
import path from 'node:path';
import { IMAGES_DIR, MAX_BYTES, ALLOWED_NON_WEBP } from './imagePolicy.mjs';

const problems = [];
for (const entry of fs.readdirSync(IMAGES_DIR, { withFileTypes: true })) {
  if (!entry.isFile() || entry.name.startsWith('.')) continue;
  const { size } = fs.statSync(path.join(IMAGES_DIR, entry.name));
  if (!entry.name.endsWith('.webp') && !ALLOWED_NON_WEBP.has(entry.name)) {
    problems.push(`${entry.name}: not WebP`);
  } else if (size > MAX_BYTES) {
    problems.push(`${entry.name}: ${(size / 1024).toFixed(0)}KB (limit ${MAX_BYTES / 1024}KB)`);
  }
}

if (problems.length > 0) {
  console.error('[check-images] public/images/ has images that need converting:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error('Convert the original with: pnpm image <file>  (then delete the old file)');
  process.exit(1);
}
console.log('[check-images] OK');
