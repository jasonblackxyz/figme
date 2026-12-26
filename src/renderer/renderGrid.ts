import type { StampBuffer } from '@primitives/stamp-system/types.ts';
import type { Palette, StyleKey } from '@primitives/style-system/types.ts';
import type { ColorOverrideMap } from '@primitives/document-model/colorOverrides.ts';

/** Style key for empty/background cells — matches the default in createBuffer(). */
const BG_STYLE: StyleKey = 'bg';

/**
 * A span segment: consecutive cells with the same style, merged into one element.
 * `startCol` is the first column, `text` is the concatenated characters.
 */
export interface GridSpan {
  key: string;
  text: string;
  color: string;
  bg: string;
  fontWeight?: number;
  startCol: number;
  endCol: number; // exclusive
  row: number;
}

export interface GridRowElements {
  row: number;
  spans: GridSpan[];
}

function resolveCell(
  r: number,
  c: number,
  styleKey: StyleKey,
  palette: Palette,
  colorOverrides?: ColorOverrideMap,
): { color: string; bg: string; fontWeight?: number; overrideKey: string } {
  const styleDef = Object.hasOwn(palette, styleKey) ? palette[styleKey] : undefined;
  const key = `${r},${c}`;
  const override = colorOverrides && Object.hasOwn(colorOverrides, key)
    ? colorOverrides[key]
    : undefined;
  return {
    color: override?.color ?? styleDef?.color ?? '#ffffff',
    bg: override?.bg ?? (styleKey === BG_STYLE ? 'transparent' : (styleDef?.bg ?? '#000000')),
    fontWeight: styleDef?.fontWeight,
    overrideKey: override ? `${override.color ?? ''}_${override.bg ?? ''}` : '',
  };
}

/**
 * Render a StampBuffer into an array of row/span data suitable for React rendering.
 *
 * Groups consecutive cells with the same StyleKey and resolved colors into single
 * GridSpan objects. Color overrides break span coalescing when they change the
 * resolved color for a cell.
 */
export function renderGridToElements(
  buffer: StampBuffer,
  palette: Palette,
  colorOverrides?: ColorOverrideMap,
): GridRowElements[] {
  // Pre-index rightmost colorOverride column per row in O(K) so rows with bare-canvas
  // Draw tool strokes or colored spaces are included even when every cell has style 'bg'.
  let maxOverrideColByRow: Map<number, number> | null = null;
  if (colorOverrides) {
    for (const key of Object.keys(colorOverrides)) {
      const comma = key.indexOf(',');
      if (comma === -1) continue;
      const row = Number(key.slice(0, comma));
      const col = Number(key.slice(comma + 1));
      if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
      if (row < 0 || row >= buffer.height || col < 0 || col >= buffer.width) continue;
      const override = colorOverrides[key];
      if (!override || (override.color === undefined && override.bg === undefined)) continue;
      if (!maxOverrideColByRow) maxOverrideColByRow = new Map<number, number>();
      const prev = maxOverrideColByRow.get(row);
      if (prev === undefined || col > prev) {
        maxOverrideColByRow.set(row, col);
      }
    }
  }

  const result: GridRowElements[] = [];

  for (let r = 0; r < buffer.height; r++) {
    const charRow = buffer.chars[r];
    const styleRow = buffer.styles[r];
    if (!charRow || !styleRow) continue;

    // Find the rightmost column with non-bg style or a color override so we stop
    // before trailing untouched background cells. Interior bg cells are still included.
    let lastContentCol = maxOverrideColByRow?.get(r) ?? -1;
    for (let c = Math.max(0, lastContentCol + 1); c < buffer.width; c++) {
      if (styleRow[c] !== BG_STYLE) lastContentCol = c;
    }

    // All-bg row with no color overrides — emit empty spans, skip cell resolution entirely
    if (lastContentCol < 0) {
      result.push({ row: r, spans: [] });
      continue;
    }

    const spans: GridSpan[] = [];
    let spanStart = 0;
    let spanChars = '';
    let currentStyleKey: StyleKey | undefined = styleRow[0];
    let currentResolved = currentStyleKey !== undefined
      ? resolveCell(r, 0, currentStyleKey, palette, colorOverrides)
      : undefined;

    for (let c = 0; c <= lastContentCol; c++) {
      const styleKey = styleRow[c];
      const char = charRow[c] ?? ' ';

      if (styleKey === currentStyleKey) {
        // Same style key — but check if override changes the resolved color
        const resolved = styleKey !== undefined
          ? resolveCell(r, c, styleKey, palette, colorOverrides)
          : undefined;
        if (resolved && currentResolved && resolved.overrideKey === currentResolved.overrideKey) {
          spanChars += char;
          continue;
        }
      }

      // Flush current span (endCol uses cell index `c`, not UTF-16 string length)
      if (currentStyleKey !== undefined && currentResolved && spanChars.length > 0) {
        spans.push({
          key: `${r}-${spanStart}`,
          text: spanChars,
          color: currentResolved.color,
          bg: currentResolved.bg,
          fontWeight: currentResolved.fontWeight,
          startCol: spanStart,
          endCol: c,
          row: r,
        });
      }
      spanStart = c;
      spanChars = char;
      currentStyleKey = styleKey;
      currentResolved = styleKey !== undefined
        ? resolveCell(r, c, styleKey, palette, colorOverrides)
        : undefined;
    }

    // Flush final span
    if (currentStyleKey !== undefined && currentResolved && spanChars.length > 0) {
      spans.push({
        key: `${r}-${spanStart}`,
        text: spanChars,
        color: currentResolved.color,
        bg: currentResolved.bg,
        fontWeight: currentResolved.fontWeight,
        startCol: spanStart,
        endCol: lastContentCol + 1,
        row: r,
      });
    }

    result.push({ row: r, spans });
  }

  return result;
}
