import { create } from 'zustand';
import type {
  DocumentRuntimeSemantics,
  FIGMIIPageRuntime,
  FIGMIIDocument,
  FIGMIIPage,
  RegionShape,
  SemanticRegion,
  SwatchCollection,
} from '@primitives/document-model/types.ts';
import type {
  DesignBinding,
  DesignInteraction,
  DesignStyleDef,
  RuntimeAnnotation,
  RuntimeComponentDef,
  RuntimeDiagnostic,
  RuntimeInferenceOptions,
  RuntimeManifestMetadata,
  PageRuntimeMetadata,
} from '@primitives/runtime-semantics/types.ts';
import {
  loadPersistedDocument,
  loadLegacyDocument,
  saveToDB,
  saveToLocalStorage,
} from '@features/file-io/persistenceDb.ts';
import {
  isLegacyMigrated,
  cleanupLegacySaves,
} from '@features/file-io/staleCleanup.ts';
import { claimTabLock } from '@features/file-io/tabSession.ts';
import {
  createEmptyDocument,
  updateLayer,
  removeLayer,
  addLayer,
  addRegion as addRegionOp,
  updateRegion as updateRegionOp,
  removeRegion as removeRegionOp,
  updateRegionShape as updateRegionShapeOp,
  updatePageRuntime as updatePageRuntimeOp,
  updateDocumentRuntime as updateDocumentRuntimeOp,
  groupLayers,
  ungroupLayers,
  bringForward as bringForwardOp,
  sendBackward as sendBackwardOp,
  bringToFront as bringToFrontOp,
  sendToBack as sendToBackOp,
  moveLayerToGroup as moveLayerToGroupOp,
} from '@primitives/document-model/operations.ts';
import {
  normalizeRuntimeMetadata,
} from '@primitives/runtime-semantics/defaults.ts';
import { inferRuntimeSemantics as inferRuntimeSemanticsOp } from '@primitives/runtime-semantics/inference.ts';
import {
  regionFromRuntimeAnnotation,
  runtimeAnnotationUpdatesToRegionUpdates,
} from '@primitives/runtime-semantics/regionCompat.ts';
import { mergeImportedDocuments } from '@features/import/importMerge.ts';
import { useUiStore } from '@stores/uiStore.ts';

export type PersistenceStatus = 'hydrating' | 'ready' | 'error';

interface CellCoord {
  row: number;
  col: number;
}

interface PaintMutationOptions {
  pushUndo?: boolean;
}

interface DocumentState {
  document: FIGMIIDocument;
  undoStack: FIGMIIDocument[];
  redoStack: FIGMIIDocument[];
  persistenceStatus: PersistenceStatus;
  isDirty: boolean;
  mutationVersion: number;
  setDocument: (doc: FIGMIIDocument) => void;
  initializeFromPersistence: (tabId: string) => Promise<void>;
  undo: () => void;
  redo: () => void;
  pushUndo: () => void;
  toggleLayerVisibility: (layerId: string) => void;
  toggleLayerLock: (layerId: string) => void;
  renameLayer: (layerId: string, name: string) => void;
  clearActivePage: () => void;
  deleteSelectedLayers: () => void;
  duplicateSelectedLayers: () => void;
  updateLayerColors: (layerId: string, customColors: { color?: string; bg?: string } | undefined) => void;
  addRegion: (region: SemanticRegion) => void;
  updateRegion: (regionId: string, updates: Partial<Omit<SemanticRegion, 'id'>>) => void;
  removeRegion: (regionId: string) => void;
  updateRegionShape: (regionId: string, shape: RegionShape) => void;
  updateActivePageRuntime: (runtime: Partial<FIGMIIPageRuntime> | undefined) => void;
  updateDocumentRuntime: (runtime: Partial<DocumentRuntimeSemantics> | undefined) => void;
  setCellColorOverride: (
    layerId: string,
    relRow: number,
    relCol: number,
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => void;
  setLayerCellOverridesBulk: (
    layerId: string,
    cells: CellCoord[],
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => void;
  addSwatchCollection: (name: string) => void;
  removeSwatchCollection: (collectionId: string) => void;
  renameSwatchCollection: (collectionId: string, name: string) => void;
  addColorToCollection: (collectionId: string, hex: string) => void;
  removeColorFromCollection: (collectionId: string, colorIndex: number) => void;
  appendImportedDocuments: (docs: FIGMIIDocument[]) => void;
  setPageCellOverride: (
    row: number,
    col: number,
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => void;
  setPageCellOverridesBulk: (
    cells: CellCoord[],
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => void;
  groupSelectedLayers: () => void;
  ungroupSelectedLayers: () => void;
  bringForward: () => void;
  sendBackward: () => void;
  bringToFront: () => void;
  sendToBack: () => void;
  moveLayerToGroup: (layerId: string, targetGroupId: string | null, insertIndex?: number) => void;
  toggleLockOnSelection: () => void;
  toggleVisibilityOnSelection: () => void;
  setRuntimeManifest: (manifest: Partial<RuntimeManifestMetadata>) => void;
  setPageRuntime: (pageId: string, runtime: Partial<PageRuntimeMetadata>) => void;
  setRuntimeToken: (id: string, token: DesignStyleDef) => void;
  setRuntimeComponent: (component: RuntimeComponentDef) => void;
  setRuntimeBinding: (binding: DesignBinding) => void;
  setRuntimeInteraction: (interaction: DesignInteraction) => void;
  createRuntimeAnnotation: (annotation: Partial<RuntimeAnnotation>) => string | null;
  updateRuntimeAnnotation: (annotationId: string, updates: Partial<RuntimeAnnotation>) => void;
  removeRuntimeAnnotation: (annotationId: string) => void;
  inferRuntimeSemantics: (options?: RuntimeInferenceOptions) => RuntimeDiagnostic[];
}

function buildOverrideMap(
  existing: Record<string, string> | undefined,
  cells: CellCoord[],
  bgColor: string | undefined,
): Record<string, string> | undefined {
  if (cells.length === 0) return existing;

  const next = { ...(existing ?? {}) };
  const keys = new Set(cells.map(({ row, col }) => `${row},${col}`));

  for (const key of keys) {
    if (bgColor === undefined) {
      delete next[key];
    } else {
      next[key] = bgColor;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Prune stale layer/region references from uiStore whenever the active document changes.
 * Prevents dangling editingLayerId/selectedLayerIds from locking out keyboard shortcuts.
 */
function reconcileUiSelection(doc: FIGMIIDocument): void {
  const activePage = doc.pages.find((p) => p.id === doc.activePageId);
  const ui = useUiStore.getState();

  const nextSelectedLayerIds = activePage
    ? ui.selectedLayerIds.filter((id) => Object.hasOwn(activePage.layers, id))
    : [];
  const nextSelectedRegionId = ui.selectedRegionId && activePage?.regions && Object.hasOwn(activePage.regions, ui.selectedRegionId)
    ? ui.selectedRegionId
    : null;
  const nextEditingLayerId = ui.editingLayerId && activePage && Object.hasOwn(activePage.layers, ui.editingLayerId)
    ? ui.editingLayerId
    : null;
  const nextHoveredLayerId = ui.hoveredLayerId && activePage && Object.hasOwn(activePage.layers, ui.hoveredLayerId)
    ? ui.hoveredLayerId
    : null;

  const selectedLayersChanged = nextSelectedLayerIds.length !== ui.selectedLayerIds.length;
  const selectedRegionChanged = nextSelectedRegionId !== ui.selectedRegionId;
  const editingChanged = nextEditingLayerId !== ui.editingLayerId;
  const hoveredChanged = nextHoveredLayerId !== ui.hoveredLayerId;

  if (selectedLayersChanged || selectedRegionChanged || editingChanged || hoveredChanged) {
    useUiStore.setState({
      ...(selectedLayersChanged ? { selectedLayerIds: nextSelectedLayerIds } : {}),
      ...(selectedRegionChanged
        ? { selectedRegionId: nextSelectedRegionId, selectedRuntimeAnnotationId: nextSelectedRegionId }
        : {}),
      ...(editingChanged ? { editingLayerId: nextEditingLayerId } : {}),
      ...(hoveredChanged ? { hoveredLayerId: nextHoveredLayerId } : {}),
    });
  }
}

export const useDocumentStore = create<DocumentState>((set, get) => ({
  document: createEmptyDocument(),
  undoStack: [],
  redoStack: [],
  persistenceStatus: 'hydrating',
  isDirty: false,
  mutationVersion: 0,

  setDocument: (doc: FIGMIIDocument) => {
    commitDocumentState(set, get, doc);
  },

  initializeFromPersistence: async (tabId: string) => {
    const startMutationVersion = get().mutationVersion;
    set({ persistenceStatus: 'hydrating' });

    try {
      const activeTabId = await claimTabLock(tabId);
      // Try loading this tab's persisted document
      let doc = await loadPersistedDocument(activeTabId);

      // Abort hydration overwrite if user or agent already mutated before async load finished
      if (get().mutationVersion !== startMutationVersion) {
        set({ persistenceStatus: 'ready' });
        return;
      }

      // Migration: if no tab-scoped save exists, check for legacy v1 data
      if (!doc && !isLegacyMigrated()) {
        doc = await loadLegacyDocument();
        if (get().mutationVersion !== startMutationVersion) {
          set({ persistenceStatus: 'ready' });
          return;
        }
        if (doc) {
          // Adopt legacy document under this tab's scope
          saveToLocalStorage(doc, activeTabId);
          void saveToDB(doc, activeTabId);
        }
        // Mark migration done regardless (prevents re-checking on future new tabs)
        cleanupLegacySaves().catch(() => {});
      }

      if (doc) {
        set({
          document: doc,
          undoStack: [],
          redoStack: [],
          persistenceStatus: 'ready',
          isDirty: false,
        });
        reconcileUiSelection(doc);
      } else {
        set({ persistenceStatus: 'ready' });
      }
    } catch {
      set({ persistenceStatus: 'error' });
      useUiStore.getState().setPersistenceWarning('Failed to restore saved canvas from browser storage.');
    }
  },

  pushUndo: () => {
    const { document, undoStack } = get();
    set({
      undoStack: [...undoStack.slice(-49), document],
      redoStack: [],
    });
  },

  undo: () => {
    const { undoStack, document, mutationVersion } = get();
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1]!;
    set({
      document: prev,
      undoStack: undoStack.slice(0, -1),
      redoStack: [...get().redoStack, document],
      isDirty: true,
      mutationVersion: mutationVersion + 1,
    });
    reconcileUiSelection(prev);
  },

  redo: () => {
    const { redoStack, document, mutationVersion } = get();
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1]!;
    set({
      document: next,
      redoStack: redoStack.slice(0, -1),
      undoStack: [...get().undoStack, document],
      isDirty: true,
      mutationVersion: mutationVersion + 1,
    });
    reconcileUiSelection(next);
  },

  toggleLayerVisibility: (layerId: string) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: toggleLayerVisibility skipped \u2014 no active page.'); return; }
    const layer = page.layers[layerId];
    if (!layer) { console.warn(`FIGMII store: toggleLayerVisibility skipped \u2014 layer "${layerId}" not found.`); return; }
    get().pushUndo();
    const updatedPage = updateLayer(page, layerId, { visible: !layer.visible });
    commitPage(set, get, doc, page, updatedPage);
  },

  toggleLayerLock: (layerId: string) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: toggleLayerLock skipped \u2014 no active page.'); return; }
    const layer = page.layers[layerId];
    if (!layer) { console.warn(`FIGMII store: toggleLayerLock skipped \u2014 layer "${layerId}" not found.`); return; }
    get().pushUndo();
    const updatedPage = updateLayer(page, layerId, { locked: !layer.locked });
    commitPage(set, get, doc, page, updatedPage);
  },

  renameLayer: (layerId: string, name: string) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: renameLayer skipped \u2014 no active page.'); return; }
    const layer = page.layers[layerId];
    if (!layer) { console.warn(`FIGMII store: renameLayer skipped \u2014 layer "${layerId}" not found.`); return; }
    get().pushUndo();
    const updatedPage = updateLayer(page, layerId, { name });
    commitPage(set, get, doc, page, updatedPage);
  },

  clearActivePage: () => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) return;
    const nonBackgroundIds = page.layerOrder.filter(id => !page.layers[id]?.isBackground);
    const hasCellOverrides = Boolean(page.cellColorOverrides && Object.keys(page.cellColorOverrides).length > 0);
    const hasRegions = Boolean(page.regions && Object.keys(page.regions).length > 0);
    if (nonBackgroundIds.length === 0 && !hasCellOverrides && !hasRegions) return;
    get().pushUndo();
    let updatedPage = page;
    for (const id of nonBackgroundIds) {
      updatedPage = removeLayer(updatedPage, id);
    }
    updatedPage = {
      ...updatedPage,
      cellColorOverrides: undefined,
      regions: {},
      regionOrder: [],
    };
    commitPage(set, get, doc, page, updatedPage);
    useUiStore.getState().setSelectedLayers([]);
    useUiStore.getState().setSelectedRegion(null);
  },

  deleteSelectedLayers: () => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) return;
    const selectedIds = useUiStore.getState().selectedLayerIds;
    if (selectedIds.length === 0) return;
    get().pushUndo();
    let updatedPage = page;
    for (const id of selectedIds) {
      updatedPage = removeLayer(updatedPage, id);
    }
    commitPage(set, get, doc, page, updatedPage);
    useUiStore.getState().setSelectedLayers([]);
  },

  duplicateSelectedLayers: () => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) return;
    const selectedIds = useUiStore.getState().selectedLayerIds;
    if (selectedIds.length === 0) return;
    get().pushUndo();
    let updatedPage = page;
    const newIds: string[] = [];
    const layerIdMap = new Map<string, string>();
    for (const id of selectedIds) {
      const layer = updatedPage.layers[id];
      if (!layer) continue;
      const offsetRect = {
        ...layer.rect,
        col: layer.rect.col + 2,
        row: layer.rect.row + 2,
      };
      updatedPage = addLayer(
        updatedPage,
        layer.kind,
        `${layer.name} copy`,
        offsetRect,
        layer.styleKey,
        layer.properties,
      );
      const newId = updatedPage.layerOrder[updatedPage.layerOrder.length - 1];
      if (newId) {
        newIds.push(newId);
        layerIdMap.set(id, newId);
        // Copy custom color fields to the duplicated layer
        const newLayer = updatedPage.layers[newId];
        if (newLayer) {
          updatedPage = updateLayer(updatedPage, newId, {
            customColors: layer.customColors,
            cellColorOverrides: layer.cellColorOverrides ? { ...layer.cellColorOverrides } : undefined,
          });
        }
      }
    }
    const updatedDoc = {
      ...doc,
      pages: doc.pages.map(p => p.id === page.id ? updatedPage : p),
    };
    void layerIdMap;
    commitDocumentState(set, get, updatedDoc);
    useUiStore.getState().setSelectedLayers(newIds);
  },

  updateLayerColors: (layerId: string, customColors: { color?: string; bg?: string } | undefined) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: updateLayerColors skipped \u2014 no active page.'); return; }
    if (!page.layers[layerId]) { console.warn(`FIGMII store: updateLayerColors skipped \u2014 layer "${layerId}" not found.`); return; }
    get().pushUndo();
    const updatedPage = updateLayer(page, layerId, { customColors });
    commitPage(set, get, doc, page, updatedPage);
  },

  addRegion: (region: SemanticRegion) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: addRegion skipped \u2014 no active page.'); return; }
    get().pushUndo();
    commitPage(set, get, doc, page, addRegionOp(page, region));
  },

  updateRegion: (regionId: string, updates: Partial<Omit<SemanticRegion, 'id'>>) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: updateRegion skipped \u2014 no active page.'); return; }
    if (!page.regions?.[regionId]) { console.warn(`FIGMII store: updateRegion skipped \u2014 region "${regionId}" not found.`); return; }
    get().pushUndo();
    commitPage(set, get, doc, page, updateRegionOp(page, regionId, updates));
  },

  removeRegion: (regionId: string) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: removeRegion skipped \u2014 no active page.'); return; }
    if (!page.regions?.[regionId]) { console.warn(`FIGMII store: removeRegion skipped \u2014 region "${regionId}" not found.`); return; }
    get().pushUndo();
    commitPage(set, get, doc, page, removeRegionOp(page, regionId));
  },

  updateRegionShape: (regionId: string, shape: RegionShape) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: updateRegionShape skipped \u2014 no active page.'); return; }
    if (!page.regions?.[regionId]) { console.warn(`FIGMII store: updateRegionShape skipped \u2014 region "${regionId}" not found.`); return; }
    get().pushUndo();
    commitPage(set, get, doc, page, updateRegionShapeOp(page, regionId, shape));
  },

  updateActivePageRuntime: (runtime: Partial<FIGMIIPageRuntime> | undefined) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: updateActivePageRuntime skipped \u2014 no active page.'); return; }
    get().pushUndo();
    commitPage(set, get, doc, page, updatePageRuntimeOp(page, runtime));
  },

  updateDocumentRuntime: (runtime: Partial<DocumentRuntimeSemantics> | undefined) => {
    const { document: doc } = get();
    get().pushUndo();
    commitDocumentState(set, get, updateDocumentRuntimeOp(doc, runtime));
  },

  setCellColorOverride: (
    layerId: string,
    relRow: number,
    relCol: number,
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => {
    get().setLayerCellOverridesBulk(layerId, [{ row: relRow, col: relCol }], bgColor, options);
  },

  setLayerCellOverridesBulk: (
    layerId: string,
    cells: CellCoord[],
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => {
    if (cells.length === 0) return;
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) { console.warn('FIGMII store: setLayerCellOverridesBulk skipped \u2014 no active page.'); return; }
    const layer = page.layers[layerId];
    if (!layer) { console.warn(`FIGMII store: setLayerCellOverridesBulk skipped \u2014 layer "${layerId}" not found.`); return; }
    if (options?.pushUndo !== false) {
      get().pushUndo();
    }
    const overrides = buildOverrideMap(layer.cellColorOverrides, cells, bgColor);
    const updatedPage = updateLayer(page, layerId, { cellColorOverrides: overrides });
    commitPage(set, get, doc, page, updatedPage);
  },

  addSwatchCollection: (name: string) => {
    const { document: doc } = get();
    get().pushUndo();
    const collection: SwatchCollection = {
      id: `swatch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      colors: [],
    };
    commitDocumentState(set, get, {
      ...doc,
      swatchCollections: [...(doc.swatchCollections ?? []), collection],
    });
  },

  removeSwatchCollection: (collectionId: string) => {
    const { document: doc } = get();
    if (!doc.swatchCollections) return;
    get().pushUndo();
    commitDocumentState(set, get, {
      ...doc,
      swatchCollections: doc.swatchCollections.filter(c => c.id !== collectionId),
    });
  },

  renameSwatchCollection: (collectionId: string, name: string) => {
    const { document: doc } = get();
    if (!doc.swatchCollections) return;
    get().pushUndo();
    commitDocumentState(set, get, {
      ...doc,
      swatchCollections: doc.swatchCollections.map(c =>
        c.id === collectionId ? { ...c, name } : c,
      ),
    });
  },

  addColorToCollection: (collectionId: string, hex: string) => {
    const { document: doc } = get();
    if (!doc.swatchCollections) return;
    get().pushUndo();
    commitDocumentState(set, get, {
      ...doc,
      swatchCollections: doc.swatchCollections.map(c =>
        c.id === collectionId ? { ...c, colors: [...c.colors, hex] } : c,
      ),
    });
  },

  removeColorFromCollection: (collectionId: string, colorIndex: number) => {
    const { document: doc } = get();
    if (!doc.swatchCollections) return;
    get().pushUndo();
    commitDocumentState(set, get, {
      ...doc,
      swatchCollections: doc.swatchCollections.map(c =>
        c.id === collectionId
          ? { ...c, colors: c.colors.filter((_, i) => i !== colorIndex) }
          : c,
      ),
    });
  },

  appendImportedDocuments: (docs: FIGMIIDocument[]) => {
    if (docs.length === 0) return;
    const { document: doc } = get();
    const merged = mergeImportedDocuments(doc, docs);
    get().pushUndo();
    commitDocumentState(set, get, merged);
    useUiStore.getState().setSelectedLayers([]);
  },

  setPageCellOverride: (
    row: number,
    col: number,
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => {
    get().setPageCellOverridesBulk([{ row, col }], bgColor, options);
  },

  setPageCellOverridesBulk: (
    cells: CellCoord[],
    bgColor: string | undefined,
    options?: PaintMutationOptions,
  ) => {
    if (cells.length === 0) return;
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) return;
    if (options?.pushUndo !== false) {
      get().pushUndo();
    }
    const overrides = buildOverrideMap(page.cellColorOverrides, cells, bgColor);
    commitPage(set, get, doc, page, { ...page, cellColorOverrides: overrides });
  },

  // -- Layer hierarchy actions -----------------------------------------------

  groupSelectedLayers: () => {
    const doc = get().document;
    const page = doc.pages.find(p => p.id === doc.activePageId);
    const selected = useUiStore.getState().selectedLayerIds;
    if (!page || selected.length < 2) return;
    get().pushUndo();
    const updated = groupLayers(page, selected);
    commitPage(set, get, doc, page, updated);
    // Select the new group
    const newGroupId = updated.layerOrder.find(id => updated.layers[id]?.kind === 'group' && !updated.layers[id]?.isBackground && !page.layerOrder.includes(id));
    if (newGroupId) useUiStore.getState().setSelectedLayers([newGroupId]);
  },

  ungroupSelectedLayers: () => {
    const doc = get().document;
    const page = doc.pages.find(p => p.id === doc.activePageId);
    const selected = useUiStore.getState().selectedLayerIds;
    if (!page || selected.length === 0) return;
    get().pushUndo();
    let updated = page;
    const freedChildren: string[] = [];
    for (const id of selected) {
      const layer = updated.layers[id];
      if (layer?.kind === 'group' && !layer.isBackground) {
        freedChildren.push(...(layer.children ?? []));
        updated = ungroupLayers(updated, id);
      }
    }
    commitPage(set, get, doc, page, updated);
    useUiStore.getState().setSelectedLayers(freedChildren);
  },

  bringForward: () => {
    applyZOrder(get, set, bringForwardOp);
  },

  sendBackward: () => {
    applyZOrder(get, set, sendBackwardOp);
  },

  bringToFront: () => {
    applyZOrder(get, set, bringToFrontOp);
  },

  sendToBack: () => {
    applyZOrder(get, set, sendToBackOp);
  },

  moveLayerToGroup: (layerId: string, targetGroupId: string | null, insertIndex?: number) => {
    const doc = get().document;
    const page = doc.pages.find(p => p.id === doc.activePageId);
    if (!page) return;
    get().pushUndo();
    const updated = moveLayerToGroupOp(page, layerId, targetGroupId, insertIndex);
    commitPage(set, get, doc, page, updated);
  },

  toggleLockOnSelection: () => {
    const doc = get().document;
    const page = doc.pages.find(p => p.id === doc.activePageId);
    const selected = useUiStore.getState().selectedLayerIds;
    if (!page || selected.length === 0) return;
    const anyUnlocked = selected.some(id => !page.layers[id]?.locked);
    get().pushUndo();
    let updated = page;
    for (const id of selected) {
      updated = updateLayer(updated, id, { locked: anyUnlocked });
    }
    commitPage(set, get, doc, page, updated);
  },

  toggleVisibilityOnSelection: () => {
    const doc = get().document;
    const page = doc.pages.find(p => p.id === doc.activePageId);
    const selected = useUiStore.getState().selectedLayerIds;
    if (!page || selected.length === 0) return;
    const anyVisible = selected.some(id => page.layers[id]?.visible);
    get().pushUndo();
    let updated = page;
    for (const id of selected) {
      updated = updateLayer(updated, id, { visible: !anyVisible });
    }
    commitPage(set, get, doc, page, updated);
  },

  setRuntimeManifest: (manifest: Partial<RuntimeManifestMetadata>) => {
    const { document: doc } = get();
    get().pushUndo();
    const runtime = normalizeRuntimeMetadata(doc.runtime);
    commitDocumentState(set, get, {
      ...doc,
      runtime: {
        ...runtime,
        manifest: { ...runtime.manifest, ...manifest },
      },
    });
  },

  setPageRuntime: (pageId: string, runtimePatch: Partial<PageRuntimeMetadata>) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === pageId);
    if (!page) return;
    get().pushUndo();
    commitPage(set, get, doc, page, { ...page, runtime: { ...page.runtime, ...runtimePatch } });
  },

  setRuntimeToken: (id: string, token: DesignStyleDef) => {
    const { document: doc } = get();
    if (!id.trim()) return;
    get().pushUndo();
    const runtime = normalizeRuntimeMetadata(doc.runtime);
    commitDocumentState(set, get, {
      ...doc,
      runtime: {
        ...runtime,
        tokens: { ...runtime.tokens, [id]: token },
      },
    });
  },

  setRuntimeComponent: (component: RuntimeComponentDef) => {
    void component;
    console.warn('FIGMII store: setRuntimeComponent is deprecated; component definitions are derived from page.regions during Design Package export.');
  },

  setRuntimeBinding: (binding: DesignBinding) => {
    void binding;
    console.warn('FIGMII store: setRuntimeBinding is deprecated; add bindings directly to page.regions.');
  },

  setRuntimeInteraction: (interaction: DesignInteraction) => {
    void interaction;
    console.warn('FIGMII store: setRuntimeInteraction is deprecated; add interactions directly to page.regions.');
  },

  createRuntimeAnnotation: (annotation: Partial<RuntimeAnnotation>) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.id === (annotation.pageId ?? doc.activePageId));
    if (!page) return null;

    const region = regionFromRuntimeAnnotation({
      ...annotation,
      pageId: page.id,
      rect: annotation.rect ?? { col: 0, row: 0, width: 8, height: 3 },
      export: annotation.export ?? true,
    }, doc.runtime, page);
    const updatedPage = addRegionOp(page, region);

    get().pushUndo();
    commitPage(set, get, doc, page, updatedPage);
    return region.id;
  },

  updateRuntimeAnnotation: (annotationId: string, updates: Partial<RuntimeAnnotation>) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.regions?.[annotationId]);
    const existing = page?.regions?.[annotationId];
    if (!page || !existing) return;
    const regionUpdates = runtimeAnnotationUpdatesToRegionUpdates(updates, doc.runtime, existing);
    const updatedPage = updateRegionOp(page, annotationId, regionUpdates);
    get().pushUndo();
    commitPage(set, get, doc, page, updatedPage);
  },

  removeRuntimeAnnotation: (annotationId: string) => {
    const { document: doc } = get();
    const page = doc.pages.find(p => p.regions?.[annotationId]);
    if (!page) return;
    const updatedPage = removeRegionOp(page, annotationId);
    get().pushUndo();
    commitPage(set, get, doc, page, updatedPage);
  },

  inferRuntimeSemantics: (options?: RuntimeInferenceOptions) => {
    const { document: doc } = get();
    get().pushUndo();
    const result = inferRuntimeSemanticsOp(doc, options);
    commitDocumentState(set, get, result.document);
    return result.diagnostics;
  },
}));

// Helpers to reduce repetition in store actions

type StoreGet = () => DocumentState;
type StoreSet = (partial: Partial<DocumentState>) => void;

function commitDocumentState(set: StoreSet, get: StoreGet, nextDoc: FIGMIIDocument): void {
  set({
    document: nextDoc,
    isDirty: true,
    mutationVersion: get().mutationVersion + 1,
  });
  reconcileUiSelection(nextDoc);
}

function commitPage(set: StoreSet, get: StoreGet, doc: FIGMIIDocument, oldPage: FIGMIIPage, newPage: FIGMIIPage) {
  commitDocumentState(set, get, {
    ...doc,
    pages: doc.pages.map(p => p.id === oldPage.id ? newPage : p),
  });
}

function applyZOrder(getState: StoreGet, set: StoreSet, op: (page: FIGMIIPage, layerId: string) => FIGMIIPage) {
  const doc = getState().document;
  const page = doc.pages.find(p => p.id === doc.activePageId);
  const selected = useUiStore.getState().selectedLayerIds;
  if (!page || selected.length === 0) return;
  getState().pushUndo();
  let updated = page;
  for (const id of selected) {
    updated = op(updated, id);
  }
  commitPage(set, getState, doc, page, updated);
}
