export type LinkRect = { x: number; y: number; w: number; h: number; url: string };
export type MarkdownRenderOptions = {
  images?: Map<string, ImageBitmap>;
  linkRects?: LinkRect[];
};

// Resolve URLs for GitHub Pages project base. Only rewrite site-root paths.
function resolveMarkdownUrl(raw: string): string {
  // External or data/mail/tel: leave as-is
  if (/^(https?:|data:|mailto:|tel:)/i.test(raw)) return raw;
  const base = import.meta.env.BASE_URL ?? '/';
  if (raw.startsWith('/')) {
    return `${String(base).replace(/\/$/, '')}${raw}`;
  }
  return raw;
}

// microCMS assets are served through imgix: request a resized WebP instead of the original
// (some originals are several MB). Page textures are at most ~512px wide.
function optimizeImageFetchUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname !== 'images.microcms-assets.io') return url;
    if (!u.searchParams.has('w')) u.searchParams.set('w', '800');
    if (!u.searchParams.has('fm')) u.searchParams.set('fm', 'webp');
    if (!u.searchParams.has('q')) u.searchParams.set('q', '80');
    return u.toString();
  } catch {
    return url;
  }
}

export function renderMarkdownToCanvas(
  ctx: CanvasRenderingContext2D,
  markdown: string,
  width: number,
  height: number,
  opts: MarkdownRenderOptions = {},
) {
  // Clear background
  ctx.fillStyle = '#FFF';
  ctx.fillRect(0, 0, width, height);

  // Settings
  const margin = 20;
  const contentWidth = width - margin * 2;
  let cursorY = margin + 10;

  const lines = markdown.split('\n');

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trim();
    if (!line) {
      cursorY += 10; // Paragraph spacing
      continue;
    }

    // Horizontal Rule
    if (line === '---') {
      ctx.beginPath();
      ctx.moveTo(margin, cursorY + 5);
      ctx.lineTo(width - margin, cursorY + 5);
      ctx.strokeStyle = '#ccc';
      ctx.lineWidth = 1;
      ctx.stroke();
      cursorY += 15;
      continue;
    }

    // Headers
    if (line.startsWith('# ')) {
      const baseFont = 'bold 24px Arial';
      ctx.font = baseFont;
      ctx.fillStyle = '#000';
      const text = line.substring(2);
      cursorY += 24;
      cursorY = drawInlineParagraph(
        ctx,
        text,
        margin,
        cursorY,
        contentWidth,
        30,
        baseFont,
        opts.linkRects,
      );
    } else if (line.startsWith('## ')) {
      const baseFont = 'bold 16px Arial';
      ctx.font = baseFont;
      ctx.fillStyle = '#222';
      const text = line.substring(3);
      cursorY += 18;
      cursorY = drawInlineParagraph(
        ctx,
        text,
        margin,
        cursorY,
        contentWidth,
        24,
        baseFont,
        opts.linkRects,
      );
      cursorY += 3; // Reduced spacing
    }
    // Bullet Lists
    else if (line.startsWith('- ')) {
      const baseFont = '10px Arial';
      ctx.font = baseFont;
      ctx.fillStyle = '#000';
      const text = line.substring(2);

      // Draw bullet
      ctx.beginPath();
      ctx.arc(margin + 5, cursorY - 4, 2, 0, Math.PI * 2);
      ctx.fill();

      cursorY = drawInlineParagraph(
        ctx,
        text,
        margin + 15,
        cursorY,
        contentWidth - 15,
        20,
        baseFont,
        opts.linkRects,
      );
    }
    // Image (block): ![alt](url)
    else if (line.startsWith('![')) {
      const match = line.match(/^!\[[^\]]*\]\(([^)]+)\)/);
      const url = match?.[1]?.trim();
      const resolved = url ? resolveMarkdownUrl(url) : undefined;
      const marginH = 15;
      const ph = Math.max(80, Math.floor(contentWidth * 0.6));
      if (resolved && opts.images && opts.images.has(resolved)) {
        const bmp = opts.images.get(resolved)!;
        const targetW = contentWidth;
        const aspect = bmp.height / bmp.width;
        const targetH = Math.floor(targetW * aspect);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(bmp, margin, cursorY, targetW, targetH);
        cursorY += targetH + marginH;
      } else {
        // Placeholder box until image is loaded
        ctx.strokeStyle = '#bbb';
        ctx.fillStyle = '#f7f7f7';
        ctx.lineWidth = 1;
        ctx.fillRect(margin, cursorY, contentWidth, ph);
        ctx.strokeRect(margin, cursorY, contentWidth, ph);
        // Draw a tiny photo icon
        ctx.fillStyle = '#ccc';
        ctx.fillRect(margin + 8, cursorY + 8, 28, 20);
        ctx.beginPath();
        ctx.moveTo(margin + 10, cursorY + 26);
        ctx.lineTo(margin + 18, cursorY + 18);
        ctx.lineTo(margin + 22, cursorY + 22);
        ctx.lineTo(margin + 26, cursorY + 16);
        ctx.lineTo(margin + 34, cursorY + 26);
        ctx.closePath();
        ctx.fill();
        cursorY += ph + marginH;
      }
    }
    // Table (borderless): pipe-separated rows
    else if (line.startsWith('|')) {
      // Collect contiguous table lines
      const rowStrs: string[] = [];
      while (li < lines.length) {
        const raw = lines[li];
        if (raw.trim().startsWith('|')) {
          rowStrs.push(raw.trim());
          li++;
          continue;
        }
        break;
      }
      li--; // compensate for loop increment

      // Parse rows and optional separator
      const rows: string[][] = rowStrs.map((r) =>
        r
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim()),
      );
      let isHeader = false;
      if (rows.length >= 2) {
        const sep = rows[1].every((c) => /^:?-{3,}:?$/.test(c));
        if (sep) {
          rows.splice(1, 1);
          isHeader = true;
        }
      }
      const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
      const colGap = 12;
      const totalGap = Math.max(0, (cols - 1) * colGap);

      // Auto column widths based on content (measure text), scaled down to fit if necessary.
      const minColW = 40;
      const natural: number[] = Array.from({ length: cols }, () => minColW);
      // Measure pass
      {
        let headerPending = isHeader;
        for (const r of rows) {
          const baseFont = headerPending ? 'bold 14px Arial' : '14px Arial';
          for (let ci = 0; ci < cols; ci++) {
            const cell = r[ci] ?? '';
            const w = measureInlineWidth(ctx, cell, baseFont);
            if (w + 2 > natural[ci]) natural[ci] = w + 2; // small padding
          }
          if (headerPending) headerPending = false;
        }
      }
      const sumNatural = natural.reduce((a, b) => a + b, 0);
      const available = Math.max(20, contentWidth - totalGap);
      let colWidths = natural.slice();
      if (sumNatural > available) {
        const k = available / sumNatural;
        colWidths = natural.map((w) => Math.max(minColW, Math.floor(w * k)));
        // If rounding caused overflow, adjust the last column
        const diff = colWidths.reduce((a, b) => a + b, 0) - available;
        if (diff > 0)
          colWidths[colWidths.length - 1] = Math.max(
            minColW,
            colWidths[colWidths.length - 1] - diff,
          );
      }

      for (const r of rows) {
        const rowTop = cursorY;
        const baseFont = isHeader ? 'bold 14px Arial' : '14px Arial';
        // Ensure normal text color baseline for this row so non-link text won't inherit link blue
        ctx.fillStyle = '#000';
        let endY = rowTop;
        for (let ci = 0; ci < cols; ci++) {
          const cell = r[ci] ?? '';
          // x0 accumulates previous widths + gaps
          let x0 = margin;
          for (let k = 0; k < ci; k++) x0 += colWidths[k] + colGap;
          const y0 = rowTop;
          const y1 = drawInlineParagraph(
            ctx,
            cell,
            x0,
            y0,
            colWidths[ci],
            20,
            baseFont,
            opts.linkRects,
          );
          if (y1 > endY) endY = y1;
        }
        cursorY = endY + 6; // small row spacing
        // Header only for first data row
        if (isHeader) isHeader = false;
      }
    }
    // Normal Text
    else {
      const baseFont = '12px Arial';
      ctx.font = baseFont;
      ctx.fillStyle = '#000';
      cursorY = drawInlineParagraph(
        ctx,
        line,
        margin,
        cursorY,
        contentWidth,
        20,
        baseFont,
        opts.linkRects,
      );
    }
  }
}

//

type InlineToken = {
  text: string;
  bold?: boolean;
  strike?: boolean;
  underline?: boolean;
  linkUrl?: string;
  small?: boolean;
};

function parseInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  let buf = '';
  let bold = false;
  let strike = false;
  let underline = false;
  let small = false;

  const flush = () => {
    if (buf) {
      tokens.push({ text: buf, bold, strike, underline, small });
      buf = '';
    }
  };

  while (i < line.length) {
    const two = line.slice(i, i + 2);
    if (two === '**' || two === '__') {
      flush();
      bold = !bold;
      i += 2;
      continue;
    }
    if (two === '~~') {
      flush();
      strike = !strike;
      i += 2;
      continue;
    }
    if (two === '++') {
      flush();
      underline = !underline;
      i += 2;
      continue;
    }
    // Support <small>inline</small>
    if (line.startsWith('<small>', i)) {
      flush();
      small = true;
      i += 7;
      continue;
    }
    if (line.startsWith('</small>', i)) {
      flush();
      small = false;
      i += 8;
      continue;
    }
    if (line[i] === '[') {
      // parse [text](url)
      const close = line.indexOf(']', i + 1);
      const openParen = close >= 0 ? line.indexOf('(', close + 1) : -1;
      const closeParen = openParen >= 0 ? line.indexOf(')', openParen + 1) : -1;
      if (close >= 0 && openParen === close + 1 && closeParen > openParen + 1) {
        const label = line.slice(i + 1, close);
        const url = line
          .slice(openParen + 1, closeParen)
          .trim()
          .replace(/^</, '')
          .replace(/>$/, '');
        flush();
        tokens.push({
          text: label,
          bold,
          strike,
          underline,
          linkUrl: resolveMarkdownUrl(url),
          small,
        });
        i = closeParen + 1;
        continue;
      }
    }
    buf += line[i];
    i++;
  }
  flush();
  return tokens;
}

function withWeightAndSize(baseFont: string, makeBold: boolean, makeSmall?: boolean): string {
  const m = baseFont.match(/^(bold\s+)?(\d+)px\s+(.+)$/);
  if (!m) return makeBold && !baseFont.startsWith('bold ') ? `bold ${baseFont}` : baseFont;
  const hasBold = !!m[1];
  const size = parseInt(m[2], 10);
  const fam = m[3];
  const finalBold = makeBold || hasBold;
  const finalSize = Math.max(8, Math.floor(size * (makeSmall ? 0.6 : 1)));
  return `${finalBold ? 'bold ' : ''}${finalSize}px ${fam}`;
}

function measureInlineWidth(ctx: CanvasRenderingContext2D, text: string, baseFont: string): number {
  const tokens = parseInline(text);
  let sum = 0;
  for (const token of tokens) {
    const parts = token.text.split(/(\s+)/);
    for (const part of parts) {
      if (part === '') continue;
      ctx.font = withWeightAndSize(baseFont, !!token.bold, !!token.small);
      sum += ctx.measureText(part).width;
    }
  }
  return Math.ceil(sum);
}

function drawInlineParagraph(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  baseFont: string,
  linkRects?: LinkRect[],
) {
  const tokens = parseInline(text);
  let currentY = y;
  let lineSegments: Array<InlineToken & { text: string }> = [];
  const normalColor = ctx.fillStyle as string;
  const linkColor = '#1a0dab';

  const lineWidth = (segments: typeof lineSegments) => {
    let w = 0;
    for (const s of segments) {
      ctx.font = withWeightAndSize(baseFont, !!s.bold, !!s.small);
      w += ctx.measureText(s.text).width;
    }
    return w;
  };

  const flushLine = () => {
    let cursorX = x;
    for (const seg of lineSegments) {
      ctx.font = withWeightAndSize(baseFont, !!seg.bold, !!seg.small);
      // Use link blue for link segments, otherwise keep normal text color
      ctx.fillStyle = seg.linkUrl ? linkColor : normalColor;
      ctx.fillText(seg.text, cursorX, currentY);
      const metrics = ctx.measureText(seg.text);
      // Collect link rects if requested
      if (seg.linkUrl && linkRects) {
        const ascent = (metrics as TextMetrics).actualBoundingBoxAscent ?? lineHeight * 0.8;
        const descent = (metrics as TextMetrics).actualBoundingBoxDescent ?? lineHeight * 0.2;
        const rectY = currentY - ascent;
        const rectH = ascent + descent;
        linkRects.push({ x: cursorX, y: rectY, w: metrics.width, h: rectH, url: seg.linkUrl });
      }
      if (seg.underline || seg.strike) {
        const ascent = (metrics as TextMetrics).actualBoundingBoxAscent ?? lineHeight * 0.8;
        const descent = (metrics as TextMetrics).actualBoundingBoxDescent ?? lineHeight * 0.2;
        ctx.beginPath();
        ctx.strokeStyle = ctx.fillStyle as string;
        ctx.lineWidth = 1;
        if (seg.underline) {
          const uy = currentY + descent - 1;
          ctx.moveTo(cursorX, uy);
          ctx.lineTo(cursorX + metrics.width, uy);
        }
        if (seg.strike) {
          const sy = currentY - ascent * 0.4;
          ctx.moveTo(cursorX, sy);
          ctx.lineTo(cursorX + metrics.width, sy);
        }
        ctx.stroke();
      }
      cursorX += metrics.width;
    }
    currentY += lineHeight;
    lineSegments = [];
  };

  for (const token of tokens) {
    const parts = token.text.split(/(\s+)/);
    for (const part of parts) {
      if (part === '') continue;
      const seg: InlineToken & { text: string } = { ...token, text: part };
      // Avoid inserting leading whitespace at the beginning of a new line
      if (lineSegments.length === 0 && /^\s+$/.test(part)) continue;

      // If the segment fits as a whole, use normal flow
      ctx.font = withWeightAndSize(baseFont, !!seg.bold, !!seg.small);
      const segWidth = ctx.measureText(seg.text).width;
      const usedWidth = lineWidth(lineSegments);
      const wouldExceed = usedWidth + segWidth > maxWidth;

      if (!wouldExceed) {
        lineSegments.push(seg);
        continue;
      }

      // If this is a long unbroken run (e.g., Japanese without spaces), wrap by characters
      // Also handle the case where segWidth > maxWidth and lineSegments is empty
      if (!/\s/.test(part)) {
        for (const ch of Array.from(part)) {
          const chSeg: InlineToken & { text: string } = { ...token, text: ch };
          ctx.font = withWeightAndSize(baseFont, !!chSeg.bold, !!chSeg.small);
          const chW = ctx.measureText(chSeg.text).width;
          const used = lineWidth(lineSegments);
          if (used + chW > maxWidth && lineSegments.length > 0) {
            flushLine();
          }
          lineSegments.push(chSeg);
        }
        continue;
      }

      // Otherwise break at whitespace boundary
      if (lineSegments.length > 0 && part.trim() !== '') flushLine();
      lineSegments.push(seg);
    }
  }
  if (lineSegments.length) flushLine();
  return currentY;
}

export function extractImageUrls(markdown: string): string[] {
  const urls: string[] = [];
  const re = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    if (m[1]) urls.push(m[1].trim());
  }
  return Array.from(new Set(urls));
}

export async function preloadMarkdownImages(markdown: string): Promise<Map<string, ImageBitmap>> {
  const urls = extractImageUrls(markdown);
  const out = new Map<string, ImageBitmap>();
  await Promise.all(
    urls.map(async (u) => {
      try {
        const resolved = resolveMarkdownUrl(u);
        const res = await fetch(optimizeImageFetchUrl(resolved));
        if (!res.ok) return;
        const blob = await res.blob();
        const bmp = await createImageBitmap(blob);
        out.set(resolved, bmp);
      } catch {
        // ignore failed image
      }
    }),
  );
  return out;
}
