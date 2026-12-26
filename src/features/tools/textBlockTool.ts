import type { ToolHandler } from './types.ts';
import type { GridPosition } from '@primitives/grid-engine/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { useToolStore } from '@stores/toolStore.ts';
import { addLayer } from '@primitives/document-model/operations.ts';
import type { TextBlockProperties } from '@primitives/document-model/types.ts';

let pointerDownActive = false;

export function cancelTextBlockTool(): void {
  pointerDownActive = false;
}

export const textBlockTool: ToolHandler = {
  onPointerDown(_gridPos: GridPosition, event: PointerEvent) {
    if (event.button != null && event.button !== 0) return;
    pointerDownActive = true;
  },

  onPointerMove(_gridPos: GridPosition, _event: PointerEvent) {
    // No preview during move
  },

  onPointerUp(gridPos: GridPosition, _event: PointerEvent) {
    if (!pointerDownActive) return;
    pointerDownActive = false;

    const docStore = useDocumentStore.getState();
    const doc = docStore.document;
    const activePage = doc.pages.find(p => p.id === doc.activePageId);
    if (!activePage) return;

    docStore.pushUndo();

    const rect = { col: gridPos.col, row: gridPos.row, width: 20, height: 5 };
    const props: TextBlockProperties = {
      content: 'Text',
      fontFamily: doc.gridConfig.fontFamily,
      kerning: 0,
      lineSpacing: 0,
      alignment: 'left',
      styleKey: 'text',
    };

    const updatedPage = addLayer(activePage, 'text-block', 'Text Block', rect, 'text', props);
    const newLayerId = updatedPage.layerOrder[updatedPage.layerOrder.length - 1];
    const updatedDoc = {
      ...doc,
      pages: doc.pages.map(p => p.id === activePage.id ? updatedPage : p),
    };
    docStore.setDocument(updatedDoc);

    if (newLayerId) {
      useUiStore.getState().setSelectedLayers([newLayerId]);
      useUiStore.getState().setEditingLayerId(newLayerId);
    }

    // Switch back to select tool after placing
    useToolStore.getState().setActiveTool('select');
  },

  cursor: 'text',
};
