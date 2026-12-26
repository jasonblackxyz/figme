import type { StyleKey } from '@primitives/style-system/types.ts';
import type { StampBuffer } from './types.ts';

export const MAX_BUFFER_WIDTH = 1000;
export const MAX_BUFFER_HEIGHT = 1000;

function sanitizeBufferDimension(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/**
 * Create an empty StampBuffer of the given dimensions.
 * Dimensions are floored to safe integers and clamped to [0, 1000].
 * All cells are initialized to space characters with the 'bg' style key.
 */
export function createBuffer(width: number, height: number): StampBuffer {
  const safeWidth = sanitizeBufferDimension(width, MAX_BUFFER_WIDTH);
  const safeHeight = sanitizeBufferDimension(height, MAX_BUFFER_HEIGHT);
  const chars: string[][] = new Array<string[]>(safeHeight);
  const styles: StyleKey[][] = new Array<StyleKey[]>(safeHeight);

  for (let row = 0; row < safeHeight; row++) {
    const charRow = new Array<string>(safeWidth).fill(' ');
    const styleRow = new Array<StyleKey>(safeWidth).fill('bg');
    chars[row] = charRow;
    styles[row] = styleRow;
  }

  return { chars, styles, width: safeWidth, height: safeHeight };
}

/**
 * Blit an overlay buffer in-place onto a mutable target buffer at (col, row).
 * Cells with the default 'bg' style are treated as transparent and skipped.
 */
export function blitBufferInPlace(
  target: StampBuffer,
  overlay: StampBuffer,
  col: number,
  row: number,
): void {
  const baseCol = Math.floor(col);
  const baseRow = Math.floor(row);

  for (let r = 0; r < overlay.height; r++) {
    const targetRow = baseRow + r;
    if (targetRow < 0 || targetRow >= target.height) continue;

    const overlayCharRow = overlay.chars[r];
    const overlayStyleRow = overlay.styles[r];
    const targetCharRow = target.chars[targetRow];
    const targetStyleRow = target.styles[targetRow];
    if (!overlayCharRow || !overlayStyleRow || !targetCharRow || !targetStyleRow) continue;

    for (let c = 0; c < overlay.width; c++) {
      const targetCol = baseCol + c;
      if (targetCol < 0 || targetCol >= target.width) continue;

      const overlayChar = overlayCharRow[c];
      const overlayStyle = overlayStyleRow[c];
      if (overlayChar !== undefined && overlayStyle !== undefined && overlayStyle !== 'bg') {
        targetCharRow[targetCol] = overlayChar;
        targetStyleRow[targetCol] = overlayStyle;
      }
    }
  }
}

/**
 * Merge an overlay buffer onto a base buffer at the given position.
 * Cells with the default 'bg' style are treated as transparent and skipped,
 * allowing lower-layer content to show through empty areas of upper layers.
 * Returns a new buffer (does not mutate the base).
 */
export function mergeBuffers(
  base: StampBuffer,
  overlay: StampBuffer,
  col: number,
  row: number,
): StampBuffer {
  const result = cloneBuffer(base);
  blitBufferInPlace(result, overlay, col, row);
  return result;
}

/**
 * Create a deep clone of a StampBuffer.
 */
export function cloneBuffer(buffer: StampBuffer): StampBuffer {
  return {
    chars: buffer.chars.map((row) => [...row]),
    styles: buffer.styles.map((row) => [...row]),
    width: buffer.width,
    height: buffer.height,
  };
}
