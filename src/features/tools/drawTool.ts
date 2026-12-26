import type { ToolHandler } from './types.ts';
import type { GridPosition } from '@primitives/grid-engine/types.ts';
import { getPageCanvasSizeInfo } from '@primitives/document-model/canvasSize.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { hitTestLayers } from './hitTest.ts';

let isPainting = false;
let hasPushedStrokeUndo = false;
let lastPaintedCol: number | null = null;
let lastPaintedRow: number | null = null;

function getBrushCells(center: GridPosition, size: 1 | 2 | 3): Array<{ row: number; col: number }> {
  if (size === 1) return [{ row: center.row, col: center.col }];
  const offset = Math.floor(size / 2);
  const cells: Array<{ row: number; col: number }> = [];
  for (let dr = -offset; dr < size - offset; dr++) {
    for (let dc = -offset; dc < size - offset; dc++) {
      cells.push({ row: center.row + dr, col: center.col + dc });
    }
  }
  return cells;
}

function paintAt(gridPos: GridPosition) {
  const { brushSize, eraserMode, activeColor } = useUiStore.getState();
  const color = eraserMode ? undefined : activeColor;
  const docStore = useDocumentStore.getState();
  const doc = docStore.document;
  const activePage = doc.pages.find((p) => p.id === doc.activePageId);
  if (!activePage) return;

  const { effectiveCols, effectiveRows } = getPageCanvasSizeInfo(activePage, doc.gridConfig);
  const cells = getBrushCells(gridPos, brushSize).filter(
    (cell) =>
      cell.col >= 0 &&
      cell.col < effectiveCols &&
      cell.row >= 0 &&
      cell.row < effectiveRows,
  );
  if (cells.length === 0) return;

  if (!hasPushedStrokeUndo) {
    docStore.pushUndo();
    hasPushedStrokeUndo = true;
  }

  const pageCells: Array<{ row: number; col: number }> = [];
  const layerCells = new Map<string, Array<{ row: number; col: number }>>();

  for (const cell of cells) {
    const hit = hitTestLayers({ col: cell.col, row: cell.row });
    if (!hit) {
      pageCells.push(cell);
      continue;
    }

    const relCell = {
      row: cell.row - hit.rect.row,
      col: cell.col - hit.rect.col,
    };
    const existing = layerCells.get(hit.id) ?? [];
    existing.push(relCell);
    layerCells.set(hit.id, existing);
  }

  if (pageCells.length > 0) {
    docStore.setPageCellOverridesBulk(pageCells, color, { pushUndo: false });
  }

  for (const [layerId, relCells] of layerCells) {
    if (relCells.length === 1) {
      const cell = relCells[0]!;
      docStore.setCellColorOverride(layerId, cell.row, cell.col, color, { pushUndo: false });
      continue;
    }

    docStore.setLayerCellOverridesBulk(layerId, relCells, color, { pushUndo: false });
  }
}

export function cancelDrawTool(): void {
  isPainting = false;
  hasPushedStrokeUndo = false;
  lastPaintedCol = null;
  lastPaintedRow = null;
}

export const drawTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(gridPos: GridPosition, _event: PointerEvent) {
    isPainting = true;
    hasPushedStrokeUndo = false;
    lastPaintedCol = gridPos.col;
    lastPaintedRow = gridPos.row;
    paintAt(gridPos);
  },

  onPointerMove(gridPos: GridPosition, _event: PointerEvent) {
    if (!isPainting) return;
    if (gridPos.col === lastPaintedCol && gridPos.row === lastPaintedRow) return;
    lastPaintedCol = gridPos.col;
    lastPaintedRow = gridPos.row;
    paintAt(gridPos);
  },

  onPointerUp(_gridPos: GridPosition, _event: PointerEvent) {
    cancelDrawTool();
  },
};
