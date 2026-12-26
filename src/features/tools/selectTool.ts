import type { ToolHandler } from './types.ts';
import type { GridPosition, GridRect } from '@primitives/grid-engine/types.ts';
import { rectIntersects } from '@primitives/grid-engine/geometry.ts';
import { moveLayer } from '@primitives/document-model/operations.ts';
import { findRegionAtCell } from '@primitives/document-model/regionShape.ts';
import { flattenLayerOrder, isEffectivelyLocked, isEffectivelyHidden } from '@primitives/document-model/hierarchy.ts';
import type { FIGMIIPage } from '@primitives/document-model/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { hitTestLayers } from './hitTest.ts';

let dragOriginCol = 0;
let dragOriginRow = 0;
let dragLayerOriginalPositions: Array<{ id: string; col: number; row: number }> = [];
let isDraggingLayer = false;
let isMarqueeActive = false;
let hasPushedDragUndo = false;
let lastDeltaCol = 0;
let lastDeltaRow = 0;
let lastMarqueeRect: GridRect | null = null;
let marqueeAdditive = false;
let marqueeInitialSelection: string[] = [];

function collectDraggableLayers(
  page: FIGMIIPage,
  selectedIds: string[],
): Array<{ id: string; col: number; row: number }> {
  const result: Array<{ id: string; col: number; row: number }> = [];
  const visited = new Set<string>();

  const collect = (id: string) => {
    if (visited.has(id)) return;
    const layer = page.layers[id];
    if (!layer || layer.isBackground) return;
    if (isEffectivelyLocked(page, id)) return;
    visited.add(id);
    result.push({ id, col: layer.rect.col, row: layer.rect.row });
    if (layer.kind === 'group' && layer.children?.length) {
      for (const childId of layer.children) {
        collect(childId);
      }
    }
  };

  for (const id of selectedIds) {
    collect(id);
  }
  return result;
}

function resetSelectToolState() {
  isMarqueeActive = false;
  isDraggingLayer = false;
  hasPushedDragUndo = false;
  lastDeltaCol = 0;
  lastDeltaRow = 0;
  lastMarqueeRect = null;
  marqueeAdditive = false;
  marqueeInitialSelection = [];
  dragLayerOriginalPositions = [];
  const uiState = useUiStore.getState();
  uiState.setIsDragging(false);
  uiState.setDragStartPos(null);
  uiState.setMarqueeRect(null);
}

export function cancelSelectTool(): void {
  resetSelectToolState();
}

export const selectTool: ToolHandler = {
  cursor: 'default',

  onPointerDown(gridPos: GridPosition, event: PointerEvent) {
    const uiState = useUiStore.getState();

    // Region selection mode: clicking the canvas selects/clears the region under the cursor.
    if (uiState.canvasSelectionMode === 'regions') {
      const doc = useDocumentStore.getState().document;
      const page = doc.pages.find((p) => p.id === doc.activePageId);
      const region = page ? findRegionAtCell(page.regions, page.regionOrder, gridPos) : undefined;
      uiState.setSelectedLayers([]);
      uiState.setSelectedRegion(region?.id ?? null);
      return;
    }

    const hit = hitTestLayers(gridPos);

    if (hit) {
      const isShift = event.shiftKey;
      const currentSelected = uiState.selectedLayerIds;

      if (isShift) {
        if (currentSelected.includes(hit.id)) {
          // Shift+click on already-selected layer deselects it without starting a drag
          uiState.setSelectedLayers(currentSelected.filter((id) => id !== hit.id));
          return;
        }
        uiState.setSelectedLayers([...currentSelected, hit.id]);
      } else if (!currentSelected.includes(hit.id)) {
        uiState.setSelectedLayers([hit.id]);
      }

      const doc = useDocumentStore.getState().document;
      const page = doc.pages.find((p) => p.id === doc.activePageId);
      if (!page) return;

      const selected = useUiStore.getState().selectedLayerIds;
      dragLayerOriginalPositions = collectDraggableLayers(page, selected);
      if (dragLayerOriginalPositions.length === 0) return;

      isDraggingLayer = true;
      isMarqueeActive = false;
      hasPushedDragUndo = false;
      dragOriginCol = gridPos.col;
      dragOriginRow = gridPos.row;
      lastDeltaCol = 0;
      lastDeltaRow = 0;

      uiState.setIsDragging(true);
      uiState.setDragStartPos(gridPos);
    } else {
      marqueeAdditive = event.shiftKey;
      marqueeInitialSelection = event.shiftKey ? [...uiState.selectedLayerIds] : [];
      if (!event.shiftKey) {
        uiState.setSelectedLayers([]);
      }
      isMarqueeActive = true;
      isDraggingLayer = false;
      hasPushedDragUndo = false;
      dragOriginCol = gridPos.col;
      dragOriginRow = gridPos.row;
      const initialRect: GridRect = { col: gridPos.col, row: gridPos.row, width: 0, height: 0 };
      lastMarqueeRect = initialRect;
      uiState.setIsDragging(true);
      uiState.setDragStartPos(gridPos);
      uiState.setMarqueeRect(initialRect);
    }
  },

  onPointerMove(gridPos: GridPosition, _event: PointerEvent) {
    const uiState = useUiStore.getState();
    if (!uiState.isDragging) return;

    if (isDraggingLayer) {
      const deltaCol = gridPos.col - dragOriginCol;
      const deltaRow = gridPos.row - dragOriginRow;
      if (deltaCol === lastDeltaCol && deltaRow === lastDeltaRow) return;
      if (!hasPushedDragUndo && deltaCol === 0 && deltaRow === 0) return;

      const docStore = useDocumentStore.getState();
      const doc = docStore.document;
      const page = doc.pages.find((p) => p.id === doc.activePageId);
      if (!page) return;

      if (!hasPushedDragUndo) {
        docStore.pushUndo();
        hasPushedDragUndo = true;
      }

      lastDeltaCol = deltaCol;
      lastDeltaRow = deltaRow;

      let updatedPage = page;
      for (const orig of dragLayerOriginalPositions) {
        updatedPage = moveLayer(updatedPage, orig.id, orig.col + deltaCol, orig.row + deltaRow);
      }

      docStore.setDocument({
        ...doc,
        pages: doc.pages.map((p) => (p.id === doc.activePageId ? updatedPage : p)),
      });
    } else if (isMarqueeActive) {
      const col = Math.min(dragOriginCol, gridPos.col);
      const row = Math.min(dragOriginRow, gridPos.row);
      const width = Math.abs(gridPos.col - dragOriginCol);
      const height = Math.abs(gridPos.row - dragOriginRow);
      if (
        lastMarqueeRect &&
        lastMarqueeRect.col === col &&
        lastMarqueeRect.row === row &&
        lastMarqueeRect.width === width &&
        lastMarqueeRect.height === height
      ) {
        return;
      }
      const nextRect: GridRect = { col, row, width, height };
      lastMarqueeRect = nextRect;
      uiState.setMarqueeRect(nextRect);
    }
  },

  onDoubleClick(gridPos: GridPosition, _event: MouseEvent) {
    const hit = hitTestLayers(gridPos);
    if (!hit || hit.kind !== 'text-block') return;
    const doc = useDocumentStore.getState().document;
    const page = doc.pages.find((p) => p.id === doc.activePageId);
    if (!page || isEffectivelyLocked(page, hit.id)) return;
    useUiStore.getState().setEditingLayerId(hit.id);
  },

  onPointerUp(_gridPos: GridPosition, _event: PointerEvent) {
    const uiState = useUiStore.getState();

    if (isMarqueeActive && uiState.marqueeRect) {
      const marquee = uiState.marqueeRect;
      if (marquee.width > 0 || marquee.height > 0) {
        const doc = useDocumentStore.getState().document;
        const page = doc.pages.find((p) => p.id === doc.activePageId);
        if (page) {
          const hits: string[] = [];
          for (const layerId of flattenLayerOrder(page)) {
            const layer = page.layers[layerId];
            if (!layer || layer.kind === 'group') continue;
            if (isEffectivelyHidden(page, layerId) || isEffectivelyLocked(page, layerId)) continue;
            if (rectIntersects(marquee, layer.rect)) {
              hits.push(layer.id);
            }
          }
          if (marqueeAdditive) {
            const merged = Array.from(new Set([...marqueeInitialSelection, ...hits]));
            uiState.setSelectedLayers(merged);
          } else {
            uiState.setSelectedLayers(hits);
          }
        }
      }
    }

    resetSelectToolState();
  },
};
