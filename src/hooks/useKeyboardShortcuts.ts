import { useEffect } from 'react';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useToolStore, isToolAllowedInInterfaceMode, type ToolType } from '@stores/toolStore.ts';
import { useViewportStore } from '@stores/viewportStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { removeLayer } from '@primitives/document-model/operations.ts';
import { isEffectivelyLocked } from '@primitives/document-model/hierarchy.ts';
import { saveDocument } from '@features/file-io/fileSaveLoad.ts';
import { getToolHandler } from '@features/tools/toolRegistry.ts';

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

/**
 * Hook that registers global keyboard shortcuts for the design tool.
 */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const uiState = useUiStore.getState();

      if (uiState.importDialogOpen) {
        if (e.key === 'Escape' || (ctrl && !e.shiftKey && key === 'o')) {
          e.preventDefault();
          uiState.setImportDialogOpen(false);
        }
        return;
      }

      if (uiState.exportDialogOpen) {
        if (e.key === 'Escape' || (ctrl && e.shiftKey && key === 'e')) {
          e.preventDefault();
          uiState.setExportDialogOpen(false);
        }
        return;
      }

      if (uiState.clearCanvasDialogOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          uiState.toggleClearCanvasDialog();
        }
        return;
      }

      if (uiState.specViewOpen) {
        if (e.key === 'Escape' || (ctrl && e.shiftKey && key === 's')) {
          e.preventDefault();
          uiState.toggleSpecView();
        }
        return;
      }

      if (uiState.labelPicker.open) {
        if (e.key === 'Escape') {
          e.preventDefault();
          uiState.closeLabelPicker();
          uiState.clearRegionDraft();
        }
        return;
      }

      // Don't fire when typing in inputs/textareas/selects/contentEditable
      if (isEditableElement(document.activeElement) || isEditableElement(e.target)) return;

      // Don't fire shortcuts while a text layer is being edited (closes the
      // timing gap between setEditingLayerId being called and the textarea
      // actually receiving focus via useEffect)
      if (uiState.editingLayerId !== null) return;

      // Ctrl/Cmd+Z: undo
      if (ctrl && !e.shiftKey && key === 'z') {
        e.preventDefault();
        useDocumentStore.getState().undo();
        return;
      }

      // Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y: redo
      if ((ctrl && e.shiftKey && key === 'z') || (ctrl && !e.shiftKey && key === 'y')) {
        e.preventDefault();
        useDocumentStore.getState().redo();
        return;
      }

      // Ctrl+Shift+E: toggle export dialog
      if (ctrl && e.shiftKey && key === 'e') {
        e.preventDefault();
        useUiStore.getState().setExportDialogOpen(true);
        return;
      }

      // Ctrl+Shift+S: toggle spec view
      if (ctrl && e.shiftKey && key === 's') {
        e.preventDefault();
        useUiStore.getState().toggleSpecView();
        return;
      }

      // Ctrl+Shift+M: toggle interface mode (AI/Human)
      if (ctrl && e.shiftKey && key === 'm') {
        e.preventDefault();
        useUiStore.getState().toggleInterfaceMode();
        return;
      }

      // Ctrl+O: import file
      if (ctrl && !e.shiftKey && key === 'o') {
        e.preventDefault();
        useUiStore.getState().setImportDialogOpen(true);
        return;
      }

      // Ctrl+S: save document (must be after Ctrl+Shift+S check)
      if (ctrl && !e.shiftKey && key === 's') {
        e.preventDefault();
        void saveDocument(useDocumentStore.getState().document);
        return;
      }

      // Ctrl+1: fit to page (auto-fit)
      if (ctrl && e.key === '1') {
        e.preventDefault();
        useViewportStore.getState().setAutoFitEnabled(true);
        return;
      }

      // Ctrl+0: reset view
      if (ctrl && e.key === '0') {
        e.preventDefault();
        useViewportStore.getState().resetView();
        return;
      }

      // Ctrl+= or Ctrl++: zoom in
      if (ctrl && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        const state = useViewportStore.getState();
        state.setZoom(state.zoom + 0.25);
        return;
      }

      // Ctrl+-: zoom out
      if (ctrl && e.key === '-') {
        e.preventDefault();
        const state = useViewportStore.getState();
        state.setZoom(state.zoom - 0.25);
        return;
      }

      // Ctrl+;: toggle smart guides
      if (ctrl && e.key === ';') {
        e.preventDefault();
        useUiStore.getState().toggleSmartGuides();
        return;
      }

      // -- Layer z-order shortcuts (Figma-style; use e.code for macOS Alt-bracket) --
      const isBracketRight = e.code === 'BracketRight' || e.key === ']';
      const isBracketLeft = e.code === 'BracketLeft' || e.key === '[';

      // Cmd+Alt+] / Cmd+Alt+[: bring to front / send to back
      if (ctrl && e.altKey && isBracketRight) {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().bringToFront();
        }
        return;
      }
      if (ctrl && e.altKey && isBracketLeft) {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().sendToBack();
        }
        return;
      }

      // Cmd+] / Cmd+[: bring forward / send backward (one step)
      if (ctrl && !e.altKey && isBracketRight) {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().bringForward();
        }
        return;
      }
      if (ctrl && !e.altKey && isBracketLeft) {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().sendBackward();
        }
        return;
      }

      // Cmd+Shift+G: ungroup (must be before Cmd+G)
      if (ctrl && e.shiftKey && key === 'g') {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().ungroupSelectedLayers();
        }
        return;
      }

      // Cmd+G: group
      if (ctrl && !e.shiftKey && key === 'g') {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 1) {
          useDocumentStore.getState().groupSelectedLayers();
        }
        return;
      }

      // Cmd+Shift+L: toggle lock on selection
      if (ctrl && e.shiftKey && key === 'l') {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().toggleLockOnSelection();
        }
        return;
      }

      // Cmd+Shift+H: toggle visibility on selection
      if (ctrl && e.shiftKey && key === 'h') {
        e.preventDefault();
        if (useUiStore.getState().selectedLayerIds.length > 0) {
          useDocumentStore.getState().toggleVisibilityOnSelection();
        }
        return;
      }

      // Don't process single-key shortcuts if ctrl is held
      if (ctrl) return;

      // Route Enter/Escape to the active tool first (e.g., region-paint commits/cancels).
      if (e.key === 'Enter' || e.key === 'Escape') {
        const tool = useToolStore.getState().activeTool;
        const toolHandler = getToolHandler(tool);
        if (toolHandler.onKeyDown) {
          const before = e.defaultPrevented;
          toolHandler.onKeyDown(e);
          if (e.defaultPrevented && !before) return;
        }
      }

      // Single-key tool shortcuts (ignore when Alt or Shift is held)
      if (!e.altKey && !e.shiftKey) {
        const toolShortcuts: Partial<Record<string, ToolType>> = {
          v: 'select',
          b: 'border-box',
          d: 'divider',
          h: 'hand',
          t: 'text-block',
          f: 'figlet-text',
          p: 'draw',
          r: 'region-paint',
        };
        const shortcutTool = toolShortcuts[key];
        if (shortcutTool) {
          const mode = useUiStore.getState().interfaceMode;
          e.preventDefault();
          useToolStore.getState().setActiveTool(
            isToolAllowedInInterfaceMode(shortcutTool, mode) ? shortcutTool : 'select',
          );
          return;
        }
      }

      // Delete/Backspace: delete selected region (region mode) or unlocked selected layers.
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const currentUiState = useUiStore.getState();

        if (currentUiState.selectedRegionId) {
          useDocumentStore.getState().removeRegion(currentUiState.selectedRegionId);
          currentUiState.setSelectedRegion(null);
          return;
        }

        const selected = currentUiState.selectedLayerIds;
        if (selected.length === 0) return;

        const docStore = useDocumentStore.getState();
        const doc = docStore.document;
        const pageIndex = doc.pages.findIndex((p) => p.id === doc.activePageId);
        if (pageIndex === -1) return;

        const activePage = doc.pages[pageIndex]!;
        const deletableIds = selected.filter((layerId) => {
          const layer = activePage.layers[layerId];
          if (!layer || layer.isBackground) return false;
          return !isEffectivelyLocked(activePage, layerId);
        });
        if (deletableIds.length === 0) return;

        docStore.pushUndo();

        let page = activePage;
        for (const layerId of deletableIds) {
          page = removeLayer(page, layerId);
        }

        const updatedDoc = {
          ...doc,
          pages: doc.pages.map((p, i) => (i === pageIndex ? page : p)),
        };

        docStore.setDocument(updatedDoc);
        const remainingSelection = selected.filter((id) => !deletableIds.includes(id));
        currentUiState.setSelectedLayers(remainingSelection);
        return;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
}
