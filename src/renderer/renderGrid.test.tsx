import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createBuffer } from '@primitives/stamp-system/buffer.ts';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { renderGridToElements } from './renderGrid.ts';
import { GridRenderer } from './GridRenderer.tsx';

describe('renderGridToElements', () => {
  const palette = createEmptyDocument().palette;

  it('renders rows with bare-canvas colorOverrides even when all cells have bg style', () => {
    const buffer = createBuffer(10, 3);
    const rows = renderGridToElements(buffer, palette, {
      '1,4': { bg: '#ff0000' },
    });

    expect(rows[0]!.spans).toEqual([]);
    expect(rows[1]!.spans.length).toBeGreaterThan(0);
    const paintedSpan = rows[1]!.spans.find((s) => s.startCol === 4);
    expect(paintedSpan).toBeDefined();
    expect(paintedSpan?.bg).toBe('#ff0000');
    expect(paintedSpan?.endCol).toBe(5);
    expect(rows[2]!.spans).toEqual([]);
  });

  it('computes endCol from cell column index rather than UTF-16 code unit length', () => {
    const buffer = createBuffer(4, 1);
    buffer.chars[0]![0] = '🚀';
    buffer.styles[0]![0] = 'text';
    buffer.chars[0]![1] = 'A';
    buffer.styles[0]![1] = 'text';

    const rows = renderGridToElements(buffer, palette);
    expect(rows[0]!.spans).toHaveLength(1);
    expect(rows[0]!.spans[0]!.startCol).toBe(0);
    expect(rows[0]!.spans[0]!.endCol).toBe(2);
    expect(rows[0]!.spans[0]!.text).toBe('🚀A');
  });

  it('uses Object.hasOwn when looking up palette entries', () => {
    const buffer = createBuffer(2, 1);
    buffer.chars[0]![0] = 'X';
    buffer.styles[0]![0] = 'toString' as unknown as typeof buffer.styles[0][0];

    const rows = renderGridToElements(buffer, palette);
    expect(rows[0]!.spans[0]!.color).toBe('#ffffff');
    expect(rows[0]!.spans[0]!.bg).toBe('#000000');
  });
});

describe('GridRenderer', () => {
  it('marks decorative grid rows aria-hidden while keeping accessible canvas label', () => {
    const doc = createEmptyDocument();
    const buffer = createBuffer(4, 2);
    buffer.chars[0]![0] = '#';
    buffer.styles[0]![0] = 'text';

    const { container } = render(
      <GridRenderer buffer={buffer} palette={doc.palette} gridConfig={doc.gridConfig} />,
    );

    const grid = container.querySelector('.grid-renderer');
    expect(grid).toHaveAttribute('role', 'application');
    expect(grid).toHaveAttribute('aria-label', 'Design Canvas');
    const rows = container.querySelectorAll('.grid-row');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toHaveAttribute('aria-hidden', 'true');
    }
  });
});
