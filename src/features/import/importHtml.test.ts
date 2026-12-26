import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { composePageBuffer } from '@primitives/stamp-system/composeBuffer.ts';
import { renderGridToElements } from '@renderer/renderGrid.ts';
import { exportAsHtml } from '@features/export/exporters.ts';
import { importHtml } from './importHtml.ts';

function makeHtml(rows: string[]): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Imported</title>
<style>
body {
  margin: 0;
  padding: 16px;
  background: #1a1a2e;
  font-family: 'IBM Plex Mono', 'Courier New', monospace;
  font-size: 14px;
  line-height: 1.35;
}
.grid { white-space: pre; }
.row { height: 18.9px; }
</style>
</head>
<body>
<div class="grid">
${rows.join('\n')}
</div>
</body>
</html>`;
}

function buildColorOverrides(page: ReturnType<typeof importHtml>['pages'][number]) {
  const overrides: Record<string, { color?: string; bg?: string }> = {};

  for (const layerId of page.layerOrder) {
    const layer = page.layers[layerId];
    if (!layer?.customColors) continue;

    const { col, row, width, height } = layer.rect;
    for (let r = row; r < row + height; r++) {
      for (let c = col; c < col + width; c++) {
        overrides[`${r},${c}`] = {
          ...overrides[`${r},${c}`],
          ...layer.customColors,
        };
      }
    }
  }

  return overrides;
}

describe('importHtml', () => {
  it('preserves literal grid text without markdown reflow or leading-space loss', () => {
    const text = '  # keep **stars**';
    const html = makeHtml([
      `<div class="row"><span style="color:#e0e0e0;background:#1a1a2e">${text}</span></div>`,
    ]);

    const doc = importHtml(html);
    const page = doc.pages[0]!;
    const buffer = composePageBuffer(page, doc.gridConfig);

    expect(page.layerOrder).toHaveLength(1);
    expect(buffer.chars[0]!.slice(0, text.length).join('')).toBe(text);
  });

  it('preserves mixed span styling instead of collapsing to one dominant style', () => {
    const palette = createEmptyDocument('Palette').palette;
    const text = palette.text;
    const bold = palette.textBold;
    const html = makeHtml([
      `<div class="row"><span style="color:${text.color};background:${text.bg}">AA</span><span style="color:${bold.color};background:${bold.bg};font-weight:${bold.fontWeight}">BB</span></div>`,
    ]);

    const doc = importHtml(html);
    const page = doc.pages[0]!;
    const buffer = composePageBuffer(page, doc.gridConfig);
    const rows = renderGridToElements(buffer, doc.palette, buildColorOverrides(page));

    expect(page.layerOrder).toHaveLength(2);
    expect(page.layers[page.layerOrder[1]!]!.styleKey).toBe('textBold');
    expect(rows[0]!.spans).toHaveLength(2);
    expect(rows[0]!.spans[0]).toMatchObject({
      text: 'AA',
      color: text.color,
      bg: text.bg,
    });
    expect(rows[0]!.spans[1]).toMatchObject({
      text: 'BB',
      color: bold.color,
      bg: bold.bg,
      fontWeight: bold.fontWeight,
    });
  });

  it('guards line-height: 0 against Infinity cellWidth and restores embedded runtime semantics', () => {
    const zeroLineHeightHtml = `<!DOCTYPE html><html><head><title>Zero</title><style>body{font-size:14px;line-height:0;}.row{height:18.9px;}</style></head><body><div class="grid"><div class="row"><span style="color:#1a1a1a;background:transparent">Hi</span></div></div></body></html>`;
    const zeroDoc = importHtml(zeroLineHeightHtml);
    expect(Number.isFinite(zeroDoc.gridConfig.cellWidth)).toBe(true);
    expect(zeroDoc.gridConfig.lineHeight).toBeGreaterThan(0);

    // Round-trip embedded <script data-runtime-semantics>
    const base = createEmptyDocument('Runtime HTML');
    const page = base.pages[0]!;
    const withRegion = {
      ...base,
      runtime: {
        ...base.runtime,
        manifest: { ...base.runtime?.manifest, family: 'circuit-family' },
      },
      pages: [{
        ...page,
        regions: {
          'r-search': {
            id: 'r-search',
            semanticId: 'search-box',
            componentKind: 'text-input' as const,
            shape: { rect: { col: 1, row: 1, width: 12, height: 3 } },
            bindings: [{ slot: 'value', path: 'search.query' }],
          },
        },
        regionOrder: ['r-search'],
      }],
    };
    const buffer = composePageBuffer(withRegion.pages[0]!, withRegion.gridConfig);
    const html = exportAsHtml(withRegion, buffer, withRegion.gridConfig);
    const reimported = importHtml(html);

    expect(reimported.pages[0]?.regions?.['r-search']?.semanticId).toBe('search-box');
    expect(reimported.runtime?.manifest?.family).toBe('circuit-family');
  });
});
