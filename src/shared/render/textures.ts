import * as THREE from 'three';
import {
  preloadMarkdownImages,
  renderMarkdownToCanvas,
  type LinkRect,
} from '../markdown/markdownRenderer';
import { getBookContent } from '../../features/content/state';
import { CONFIG } from '../three/config';
import type { PageSide } from '../three/types';
import { setPageLinks } from '../../features/interaction/linkRegistry';

export function createWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  // Background
  ctx.fillStyle = '#DEB887';
  ctx.fillRect(0, 0, 512, 512);

  // Grain
  ctx.fillStyle = '#CD853F';
  for (let i = 0; i < 100; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const w = Math.random() * 200 + 50;
    const h = Math.random() * 2 + 1;
    ctx.fillRect(x, y, w, h);
  }

  // Stripes
  ctx.strokeStyle = '#8B4513';
  ctx.lineWidth = 1;
  for (let i = 0; i < 20; i++) {
    ctx.beginPath();
    ctx.moveTo(0, i * 25 + Math.random() * 10);
    ctx.lineTo(512, i * 25 + Math.random() * 10);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // Keep the grain density consistent on the enlarged (40x40) desk.
  texture.repeat.set(8, 8);
  return texture;
}

const pageTextureCache = new Map<string, THREE.CanvasTexture>();

// Page number baseline, and the lowest Y page content may reach (keeps a gap above the number).
const PAGE_NUMBER_Y = 330;
const CONTENT_BOTTOM = 310;
const MAX_FIT_PASSES = 4;

// Pages are viewed at a slant, so render them sharper than the screen DPR would suggest
// (256x350 logical -> 768x1050 px). Fixed so the result doesn't depend on the device.
const PAGE_TEXTURE_SCALE = 3;

// Set once from the renderer (renderer.capabilities.getMaxAnisotropy()) before pages are built.
let pageAnisotropy = 1;
export function setPageTextureAnisotropy(value: number): void {
  pageAnisotropy = Math.max(1, value);
}

// Image loading is deferred until a page is near the reader (see requestPageImages).
const pendingImageLoads = new Map<string, () => void>();

// Start loading the images on a page (no-op if already requested or the page has none).
export function requestPageImages(index: number, side: PageSide): void {
  const key = `${index}:${side}`;
  const load = pendingImageLoads.get(key);
  if (!load) return;
  pendingImageLoads.delete(key);
  load();
}

export function createPageTexture(index: number, side: PageSide): THREE.CanvasTexture {
  const key = `${index}:${side}`;
  const cached = pageTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  const logicalW = 256;
  const logicalH = 350;
  const scale = PAGE_TEXTURE_SCALE;
  canvas.width = Math.floor(logicalW * scale);
  canvas.height = Math.floor(logicalH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const tex = new THREE.CanvasTexture(canvas);
    pageTextureCache.set(key, tex);
    return tex;
  }
  // High DPI: draw using logical units while the canvas is scaled
  ctx.scale(scale, scale);

  const pageCount = CONFIG.pageCount;
  const logicalIndex = pageCount - 1 - index;
  const contentIndex = side === 'front' ? logicalIndex * 2 : logicalIndex * 2 + 1;
  const content = getBookContent();
  const markdown = content[contentIndex] || '';

  const pageNum = contentIndex + 1;
  // Render markdown, then the page number on top (re-run after images load, which clears the canvas).
  // Content that would run into the page number is shrunk to fit above it: render into a wider,
  // taller logical page and scale it down, so text re-wraps instead of leaving a side gap.
  // Image heights follow the width, so the fit is refined over a few passes.
  const drawPage = (images?: Map<string, ImageBitmap>): LinkRect[] => {
    let fit = 1;
    let rects: LinkRect[] = [];
    for (let pass = 0; pass < MAX_FIT_PASSES; pass++) {
      rects = [];
      ctx.save();
      ctx.scale(fit, fit);
      const bottom = renderMarkdownToCanvas(ctx, markdown, logicalW / fit, logicalH / fit, {
        images,
        linkRects: rects,
      });
      ctx.restore();
      const used = bottom * fit;
      if (used <= CONTENT_BOTTOM || pass === MAX_FIT_PASSES - 1) break;
      fit *= CONTENT_BOTTOM / used;
    }
    ctx.fillStyle = '#000';
    ctx.font = '14px Arial';
    ctx.fillText(`${pageNum}`, 120, PAGE_NUMBER_Y);
    return rects.map((r) => ({ ...r, x: r.x * fit, y: r.y * fit, w: r.w * fit, h: r.h * fit }));
  };

  // Initial render (text + placeholders for images)
  const linkRects = drawPage();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = pageAnisotropy;
  if (side === 'back') {
    tex.center.set(0.5, 0.5);
    tex.rotation = Math.PI;
  }
  pageTextureCache.set(key, tex);
  // Persist link rectangles for interactions (click navigation)
  // Scale link rects to physical pixel coordinates
  const scaled = linkRects.map((r) => ({
    x: r.x * scale,
    y: r.y * scale,
    w: r.w * scale,
    h: r.h * scale,
    url: r.url,
  }));
  setPageLinks(index, side, canvas.width, canvas.height, scaled);

  // Images load later, when the page comes near the reader (requestPageImages), then the
  // page is redrawn with them. Until then it shows placeholders.
  pendingImageLoads.set(key, () => {
    preloadMarkdownImages(markdown)
      .then((images) => {
        if (images.size === 0) return;
        const linkRects2 = drawPage(images);
        const scaled2 = linkRects2.map((r) => ({
          x: r.x * scale,
          y: r.y * scale,
          w: r.w * scale,
          h: r.h * scale,
          url: r.url,
        }));
        setPageLinks(index, side, canvas.width, canvas.height, scaled2);
        tex.needsUpdate = true;
      })
      .catch(() => {
        // ignore image failures; placeholders stay
      });
  });

  return tex;
}
