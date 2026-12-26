import { useEffect } from 'react';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { addLayer, removeLayer, updateLayer } from '@primitives/document-model/operations.ts';
import { isEffectivelyLocked } from '@primitives/document-model/hierarchy.ts';
import type { FIGMIIPage, Layer } from '@primitives/document-model/types.ts';

interface ClipboardLayerNode {
  layer: Layer;
  children: ClipboardLayerNode[];
}

// Internal clipboard (for layer data — richer than system clipboard)
let internalClipboard: ClipboardLayerNode[] = [];

function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

function hasOpenModal(): boolean {
  const ui = useUiStore.getState();
  return (
    ui.importDialogOpen ||
    ui.exportDialogOpen ||
    ui.clearCanvasDialogOpen ||
    ui.specViewOpen ||
    ui.labelPicker.open
  );
}

function hasSelectedAncestor(page: FIGMIIPage, layerId: string, selectedSet: Set<string>): boolean {
  const visited = new Set<string>([layerId]);
  let parentId = page.layers[layerId]?.parentId;
  while (parentId && !visited.has(parentId)) {
    if (selectedSet.has(parentId)) return true;
    visited.add(parentId);
    parentId = page.layers[parentId]?.parentId;
  }
  return false;
}

function snapshotLayerTree(
  page: FIGMIIPage,
  layerId: string,
  visited: Set<string>,
): ClipboardLayerNode | null {
  if (visited.has(layerId)) return null;
  const layer = page.layers[layerId];
  if (!layer || layer.isBackground) return null;
  visited.add(layerId);

  const children: ClipboardLayerNode[] = [];
  if (layer.kind === 'group' && layer.children?.length) {
    for (const childId of layer.children) {
      const childNode = snapshotLayerTree(page, childId, visited);
      if (childNode) children.push(childNode);
    }
  }

  return {
    layer: deepClone(layer),
    children,
  };
}

function insertClonedNode(
  page: FIGMIIPage,
  node: ClipboardLayerNode,
  parentId: string | undefined,
  isRoot: boolean,
): { page: FIGMIIPage; id: string | null } {
  const src = node.layer;
  const rect = {
    col: src.rect.col + 2,
    row: src.rect.row + 2,
    width: src.rect.width,
    height: src.rect.height,
  };
  const name = isRoot ? `${src.name} copy` : src.name;
  let nextPage = addLayer(
    page,
    src.kind,
    name,
    rect,
    src.styleKey,
    deepClone(src.properties),
  );
  const newId = nextPage.layerOrder[nextPage.layerOrder.length - 1] ?? null;
  if (!newId) return { page: nextPage, id: null };

  // Remove nested children from root layerOrder — they belong in parent's children[]
  if (!isRoot) {
    nextPage = {
      ...nextPage,
      layerOrder: nextPage.layerOrder.filter((id) => id !== newId),
    };
  }

  const childIds: string[] = [];
  if (src.kind === 'group') {
    for (const childNode of node.children) {
      const inserted = insertClonedNode(nextPage, childNode, newId, false);
      nextPage = inserted.page;
      if (inserted.id) {
        childIds.push(inserted.id);
      }
    }
  }

  nextPage = updateLayer(nextPage, newId, {
    visible: src.visible,
    locked: false,
    opacity: src.opacity,
    parentId,
    ...(src.kind === 'group' ? { children: childIds } : {}),
    ...(src.customColors ? { customColors: deepClone(src.customColors) } : {}),
    ...(src.cellColorOverrides ? { cellColorOverrides: deepClone(src.cellColorOverrides) } : {}),
    ...(src.autoLayout ? { autoLayout: deepClone(src.autoLayout) } : {}),
  });

  return { page: nextPage, id: newId };
}

export function useClipboard(): void {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (hasOpenModal()) return;
      if (useUiStore.getState().editingLayerId !== null) return;
      if (isEditableElement(document.activeElement) || isEditableElement(e.target)) return;

      const isCtrl = e.ctrlKey || e.metaKey;
      if (!isCtrl || e.altKey || e.shiftKey) return;

      const key = e.key.toLowerCase();
      if (key === 'c') {
        if (useUiStore.getState().selectedLayerIds.length === 0) return;
        e.preventDefault();
        handleCopy();
      } else if (key === 'x') {
        if (useUiStore.getState().selectedLayerIds.length === 0) return;
        e.preventDefault();
        handleCut();
      } else if (key === 'v') {
        if (internalClipboard.length === 0) return;
        e.preventDefault();
        handlePaste();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
}

function handleCopy() {
  const selectedIds = useUiStore.getState().selectedLayerIds;
  if (selectedIds.length === 0) return;

  const doc = useDocumentStore.getState().document;
  const page = doc.pages.find(p => p.id === doc.activePageId);
  if (!page) return;

  const selectedSet = new Set(selectedIds);
  const visited = new Set<string>();
  const nodes: ClipboardLayerNode[] = [];

  for (const id of selectedIds) {
    if (hasSelectedAncestor(page, id, selectedSet)) continue;
    const node = snapshotLayerTree(page, id, visited);
    if (node) nodes.push(node);
  }

  if (nodes.length === 0) return;
  internalClipboard = nodes;

  // Also copy as text to system clipboard (best effort)
  try {
    const text = nodes.map(n => n.layer.name).join('\n');
    navigator.clipboard.writeText(text).catch(() => {});
  } catch {
    // Clipboard API unavailable
  }
}

function handleCut() {
  handleCopy();

  const selectedIds = useUiStore.getState().selectedLayerIds;
  if (selectedIds.length === 0) return;

  const docStore = useDocumentStore.getState();
  const doc = docStore.document;
  const activePage = doc.pages.find(p => p.id === doc.activePageId);
  if (!activePage) return;

  const cuttableIds = selectedIds.filter((id) => {
    const layer = activePage.layers[id];
    if (!layer || layer.isBackground) return false;
    return !isEffectivelyLocked(activePage, id);
  });
  if (cuttableIds.length === 0) return;

  docStore.pushUndo();

  let page = activePage;
  for (const id of cuttableIds) {
    page = removeLayer(page, id);
  }

  docStore.setDocument({
    ...doc,
    pages: doc.pages.map(p => p.id === doc.activePageId ? page : p),
  });
  const remainingSelection = selectedIds.filter((id) => !cuttableIds.includes(id));
  useUiStore.getState().setSelectedLayers(remainingSelection);
}

function handlePaste() {
  if (internalClipboard.length === 0) return;

  const docStore = useDocumentStore.getState();
  const doc = docStore.document;
  let page = doc.pages.find(p => p.id === doc.activePageId);
  if (!page) return;

  docStore.pushUndo();

  const newIds: string[] = [];

  for (const node of internalClipboard) {
    const inserted = insertClonedNode(page, node, undefined, true);
    page = inserted.page;
    if (inserted.id) newIds.push(inserted.id);
  }

  docStore.setDocument({
    ...doc,
    pages: doc.pages.map(p => p.id === doc.activePageId ? page : p),
  });
  useUiStore.getState().setSelectedLayers(newIds);
}
