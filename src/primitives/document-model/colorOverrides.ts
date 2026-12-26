import type { FIGMIIPage, Layer, CanvasProperties } from './types.ts';
import { flattenLayerOrder, isEffectivelyHidden } from './hierarchy.ts';

export type ColorOverrideMap = Record<string, { color?: string; bg?: string }>;

export interface ColorOverrideBounds {
  cols: number;
  rows: number;
}

const MAX_OVERRIDE_COLS = 1000;
const MAX_OVERRIDE_ROWS = 1000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function parseCellKey(key: string): { row: number; col: number } | null {
  if (FORBIDDEN_KEYS.has(key)) return null;
  const comma = key.indexOf(',');
  if (comma === -1 || key.indexOf(',', comma + 1) !== -1) return null;
  const rowStr = key.slice(0, comma).trim();
  const colStr = key.slice(comma + 1).trim();
  if (rowStr.length === 0 || colStr.length === 0) return null;
  const row = Number(rowStr);
  const col = Number(colStr);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  return { row, col };
}

function resolveBounds(page: FIGMIIPage, bounds?: ColorOverrideBounds): { maxCols: number; maxRows: number } {
  const rawCols = bounds?.cols ?? page.canvasColsOverride ?? MAX_OVERRIDE_COLS;
  const rawRows = bounds?.rows ?? page.canvasRowsOverride ?? MAX_OVERRIDE_ROWS;
  const maxCols = Number.isFinite(rawCols)
    ? Math.max(0, Math.min(MAX_OVERRIDE_COLS, Math.floor(rawCols)))
    : MAX_OVERRIDE_COLS;
  const maxRows = Number.isFinite(rawRows)
    ? Math.max(0, Math.min(MAX_OVERRIDE_ROWS, Math.floor(rawRows)))
    : MAX_OVERRIDE_ROWS;
  return { maxCols, maxRows };
}

function setCellOverride(
  map: ColorOverrideMap,
  row: number,
  col: number,
  maxRows: number,
  maxCols: number,
  patch: { color?: string; bg?: string },
): void {
  if (row < 0 || row >= maxRows || col < 0 || col >= maxCols) return;
  const absKey = `${row},${col}`;
  if (FORBIDDEN_KEYS.has(absKey)) return;
  const existing = Object.hasOwn(map, absKey) ? map[absKey] : undefined;
  map[absKey] = {
    ...existing,
    ...patch,
  };
}

/**
 * Compute color overrides from page-level and per-layer custom colors.
 * Clips coordinates to canvas bounds and blocks prototype-polluting keys.
 * Pure function — no React or store dependencies.
 */
export function computeColorOverrides(
  page: FIGMIIPage,
  bounds?: ColorOverrideBounds,
): ColorOverrideMap {
  const colorOverrides: ColorOverrideMap = {};
  const { maxCols, maxRows } = resolveBounds(page, bounds);

  // Seed page-level cell overrides (drawn on bare canvas, below all layers)
  if (page.cellColorOverrides) {
    for (const [key, bgColor] of Object.entries(page.cellColorOverrides)) {
      const parsed = parseCellKey(key);
      if (!parsed) continue;
      setCellOverride(colorOverrides, parsed.row, parsed.col, maxRows, maxCols, { bg: bgColor });
    }
  }

  // Build color overrides from layers (higher z-order overwrites lower)
  for (const layerId of flattenLayerOrder(page)) {
    const layer: Layer | undefined = page.layers[layerId];
    if (!layer || layer.kind === 'group') continue;
    if (isEffectivelyHidden(page, layerId)) continue;

    if (layer.customColors) {
      const { col, row, width, height } = layer.rect;
      const startRow = Math.max(0, Math.floor(row));
      const endRow = Math.min(maxRows, Math.floor(row + height));
      const startCol = Math.max(0, Math.floor(col));
      const endCol = Math.min(maxCols, Math.floor(col + width));
      for (let r = startRow; r < endRow; r++) {
        for (let c = startCol; c < endCol; c++) {
          setCellOverride(colorOverrides, r, c, maxRows, maxCols, layer.customColors);
        }
      }
    }

    if (layer.cellColorOverrides) {
      const baseCol = Math.floor(layer.rect.col);
      const baseRow = Math.floor(layer.rect.row);
      for (const [relKey, bgColor] of Object.entries(layer.cellColorOverrides)) {
        const parsed = parseCellKey(relKey);
        if (!parsed) continue;
        setCellOverride(
          colorOverrides,
          baseRow + parsed.row,
          baseCol + parsed.col,
          maxRows,
          maxCols,
          { bg: bgColor },
        );
      }
    }

    // Canvas layers: per-cell fg + bg from CanvasProperties.cellColors
    if (layer.kind === 'canvas') {
      const canvasProps = layer.properties as CanvasProperties;
      if (canvasProps.cellColors) {
        const baseCol = Math.floor(layer.rect.col);
        const baseRow = Math.floor(layer.rect.row);
        for (const [relKey, colors] of Object.entries(canvasProps.cellColors)) {
          const parsed = parseCellKey(relKey);
          if (!parsed) continue;
          setCellOverride(
            colorOverrides,
            baseRow + parsed.row,
            baseCol + parsed.col,
            maxRows,
            maxCols,
            colors,
          );
        }
      }
    }
  }

  return colorOverrides;
}
