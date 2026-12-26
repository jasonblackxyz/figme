import type { FIGMIIDocument } from '@primitives/document-model/types.ts';
import type { StampBuffer } from '@primitives/stamp-system/types.ts';
import type { GridConfig } from '@primitives/grid-engine/types.ts';
import type { ColorOverrideMap } from '@primitives/document-model/colorOverrides.ts';
import { flattenLayerOrder } from '@primitives/document-model/hierarchy.ts';
import { getPageCanvasSizeInfo } from '@primitives/document-model/canvasSize.ts';
import {
  sanitizeCssColor,
  serializeDocument,
} from '@primitives/document-model/serialization.ts';

/**
 * Serialize the full document as formatted JSON.
 */
export function exportAsJson(doc: FIGMIIDocument): string {
  return serializeDocument(doc);
}

function safeFontWeight(weight: unknown): string | null {
  if (weight === 'normal' || weight === 'bold') return weight;
  if (typeof weight === 'number' && Number.isFinite(weight) && weight >= 100 && weight <= 900) {
    return String(Math.round(weight));
  }
  if (typeof weight === 'string') {
    const trimmed = weight.trim();
    if (trimmed === 'normal' || trimmed === 'bold') return trimmed;
    if (/^\d{3}$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (numeric >= 100 && numeric <= 900) return String(numeric);
    }
  }
  return null;
}

function safePositiveNumber(value: unknown, fallback: number, max = 100_000): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max
    ? value
    : fallback;
}

function safeNonNegativeNumber(value: unknown, fallback: number, max = 100_000): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
    ? value
    : fallback;
}

/**
 * Generate a self-contained HTML file that renders the grid buffer.
 * Each row becomes a <div> with <span> elements for styled character segments.
 */
export function exportAsHtml(
  doc: FIGMIIDocument,
  buffer: StampBuffer,
  gridConfig: GridConfig,
  colorOverrides?: ColorOverrideMap,
): string {
  const palette = doc.palette;
  const activePage = doc.pages.find((p) => p.id === doc.activePageId) ?? doc.pages[0];
  const semanticRegions = activePage
    ? Object.values(activePage.regions ?? {}).filter((region) => region.exportMode !== 'ignore')
    : [];

  const safeFontSize = safePositiveNumber(gridConfig.fontSize, 14, 500);
  const safeLineHeight = safePositiveNumber(gridConfig.lineHeight, 1.35, 20);
  const safeCellWidth = safePositiveNumber(gridConfig.cellWidth, 8.4, 500);
  const safeCellHeight = safePositiveNumber(gridConfig.cellHeight, 18.9, 500);
  const safeCanvasCols = safePositiveNumber(gridConfig.canvasCols, buffer.width || 1, 1000);
  const bodyBg = sanitizeCssColor(
    Object.hasOwn(palette, 'bg') ? palette.bg?.bg : undefined,
    '#000000',
  );

  let bodyRows = '';
  for (let r = 0; r < buffer.height; r++) {
    const row = buffer.chars[r];
    const styleRow = buffer.styles[r];
    if (!row || !styleRow) continue;

    let spans = '';
    let currentStyle = '';
    let segment = '';

    for (let c = 0; c < buffer.width; c++) {
      const ch = row[c] ?? ' ';
      const styleKey = styleRow[c] ?? 'bg';
      const styleDef = Object.hasOwn(palette, styleKey) ? palette[styleKey] : undefined;
      const override = colorOverrides?.[`${r},${c}`];
      const resolvedColor = sanitizeCssColor(override?.color ?? styleDef?.color, '#ffffff');
      const resolvedBg = sanitizeCssColor(override?.bg ?? styleDef?.bg, '#000000');
      const fontWeight = safeFontWeight(styleDef?.fontWeight);
      const style = `color:${resolvedColor};background:${resolvedBg}${fontWeight ? `;font-weight:${fontWeight}` : ''}`;

      if (style !== currentStyle) {
        if (segment) {
          spans += `<span style="${escapeAttr(currentStyle)}">${escapeHtml(segment)}</span>`;
        }
        currentStyle = style;
        segment = ch;
      } else {
        segment += ch;
      }
    }
    if (segment) {
      spans += `<span style="${escapeAttr(currentStyle)}">${escapeHtml(segment)}</span>`;
    }
    bodyRows += `<div class="row">${spans}</div>\n`;
  }

  const semanticOverlays = semanticRegions.map((region) => {
    const attrs = [
      `data-region-id="${escapeAttr(region.id)}"`,
      `data-semantic-id="${escapeAttr(region.semanticId ?? region.id)}"`,
      region.role ? `data-role="${escapeAttr(region.role)}"` : '',
      `data-component-kind="${escapeAttr(region.componentKind)}"`,
    ].filter(Boolean).join(' ');
    const rectCol = safeNonNegativeNumber(region.shape?.rect?.col, 0);
    const rectRow = safeNonNegativeNumber(region.shape?.rect?.row, 0);
    const rectWidth = safePositiveNumber(region.shape?.rect?.width, 1);
    const rectHeight = safePositiveNumber(region.shape?.rect?.height, 1);
    const style = [
      `left:${rectCol * safeCellWidth}px`,
      `top:${rectRow * safeCellHeight}px`,
      `width:${rectWidth * safeCellWidth}px`,
      `height:${rectHeight * safeCellHeight}px`,
    ].join(';');
    return `<div class="semantic-region" ${attrs} style="${escapeAttr(style)}"></div>`;
  }).join('\n');

  const runtimeJson = JSON.stringify({
    pageId: activePage?.id,
    regions: semanticRegions,
    runtime: doc.runtime,
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>${escapeHtml(doc.name)}</title>
<style>
body {
  margin: 0;
  padding: 16px;
  background: ${bodyBg};
  font-family: 'IBM Plex Mono', 'Courier New', monospace;
  font-size: ${safeFontSize}px;
  line-height: ${safeLineHeight};
}
.grid { white-space: pre; position: relative; width: ${safeCanvasCols * safeCellWidth}px; }
.row { height: ${safeCellHeight}px; }
.semantic-layer { position: absolute; inset: 0; pointer-events: none; }
.semantic-region {
  position: absolute;
  border: 1px dashed rgba(255,255,255,0.6);
  box-sizing: border-box;
}
</style>
</head>
<body>
<div class="grid">
${bodyRows}<div class="semantic-layer" aria-hidden="true">
${semanticOverlays}
</div>
<script type="application/json" data-runtime-semantics>${escapeJsonScript(runtimeJson)}</script>
</div>
</body>
</html>`;
}

/**
 * Generate a Markdown table summarizing all layers in the document.
 */
export function exportAsMarkdown(doc: FIGMIIDocument): string {
  let md = `# ${doc.name}\n\n`;
  md += `- **Pages:** ${doc.pages.length}\n`;
  md += `- **Default Grid:** ${doc.gridConfig.canvasCols} x ${doc.gridConfig.canvasRows} cells\n\n`;

  for (const page of doc.pages) {
    const canvasSize = getPageCanvasSizeInfo(page, doc.gridConfig);
    md += `## ${page.name}\n\n`;
    md += `- **Canvas:** ${canvasSize.effectiveCols} x ${canvasSize.effectiveRows} cells (${canvasSize.isOverridden ? 'custom' : 'default'})\n\n`;
    md += `| Name | Kind | Position | Size | Style | Visible |\n`;
    md += `|------|------|----------|------|-------|---------|\n`;

    for (const layerId of flattenLayerOrder(page)) {
      const layer = page.layers[layerId];
      if (!layer) continue;
      md += `| ${layer.name} | ${layer.kind} | ${layer.rect.col},${layer.rect.row} | ${layer.rect.width}x${layer.rect.height} | ${layer.styleKey} | ${layer.visible ? 'Yes' : 'No'} |\n`;
    }

    if (flattenLayerOrder(page).length === 0) {
      md += `| _(no layers)_ | | | | | |\n`;
    }
    md += `\n`;
  }

  return md;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonScript(str: string): string {
  return str
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
