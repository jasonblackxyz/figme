import type {
  Layer,
  FIGMIIPage,
  FIGMIIDocument,
  ComponentDef,
  LayerKind,
  LayerProperties,
  SemanticRegion,
  RegionShape,
  FIGMIIPageRuntime,
  DocumentRuntimeSemantics,
} from './types.ts';
import { DOCUMENT_SCHEMA_VERSION } from './types.ts';
import type { GridRect } from '@primitives/grid-engine/types.ts';
import type { StyleKey, Palette } from '@primitives/style-system/types.ts';
import type { GridConfig } from '@primitives/grid-engine/types.ts';
import { createDefaultGridConfig } from '@primitives/grid-engine/measurement.ts';
import { createEmptyRuntimeMetadata, normalizeRuntimeMetadata } from '@primitives/runtime-semantics/defaults.ts';

let idCounter = 0;
function generatePrefixedId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  idCounter += 1;
  return `${prefix}_${Date.now()}_${idCounter}`;
}

function generateId(): string {
  return generatePrefixedId('layer');
}

/**
 * Add a layer to a page. Returns the updated page.
 */
export function addLayer(
  page: FIGMIIPage,
  kind: LayerKind,
  name: string,
  rect: GridRect,
  styleKey: StyleKey,
  properties: LayerProperties,
): FIGMIIPage {
  const id = generateId();
  const layer: Layer = {
    id,
    kind,
    name,
    rect,
    visible: true,
    locked: false,
    opacity: 1,
    styleKey,
    properties,
  };

  return {
    ...page,
    layers: { ...page.layers, [id]: layer },
    layerOrder: [...page.layerOrder, id],
  };
}

/**
 * Remove a layer from a page by ID.
 * Refuses to remove Background layers. Handles hierarchy cleanup.
 */
export function removeLayer(page: FIGMIIPage, layerId: string): FIGMIIPage {
  const layer = page.layers[layerId];
  if (!layer) return page;
  if (layer.isBackground) return page;

  let result = { ...page, layers: { ...page.layers } };

  // Collect IDs to remove (layer + all descendants if group), guarded against cycles
  const toRemove = new Set<string>([layerId]);
  if (layer.kind === 'group' && layer.children?.length) {
    const collectDescendants = (ids: string[]) => {
      for (const id of ids) {
        if (toRemove.has(id)) continue;
        toRemove.add(id);
        const child = page.layers[id];
        if (child?.kind === 'group' && child.children?.length) {
          collectDescendants(child.children);
        }
      }
    };
    collectDescendants(layer.children);
  }

  // Remove from parent's children if nested
  if (layer.parentId) {
    const parent = result.layers[layer.parentId];
    if (parent?.children) {
      result.layers[layer.parentId] = {
        ...parent,
        children: parent.children.filter((id) => id !== layerId),
      };
    }
  }

  // Remove all collected IDs from layers map
  for (const id of toRemove) {
    delete result.layers[id];
  }

  result = {
    ...result,
    layerOrder: result.layerOrder.filter((id) => !toRemove.has(id)),
  };

  return result;
}

/**
 * Update a layer's properties. Returns the updated page.
 */
export function updateLayer(
  page: FIGMIIPage,
  layerId: string,
  updates: Partial<Layer>,
): FIGMIIPage {
  const existing = page.layers[layerId];
  if (!existing) return page;

  return {
    ...page,
    layers: {
      ...page.layers,
      [layerId]: { ...existing, ...updates },
    },
  };
}

/**
 * Add or replace a semantic runtime region on a page.
 */
export function addRegion(page: FIGMIIPage, region: SemanticRegion): FIGMIIPage {
  const regions = { ...(page.regions ?? {}), [region.id]: region };
  const existingOrder = page.regionOrder ?? Object.keys(page.regions ?? {});
  const regionOrder = existingOrder.includes(region.id)
    ? existingOrder
    : [...existingOrder, region.id];

  return { ...page, regions, regionOrder };
}

/**
 * Update a semantic region while preserving all unspecified fields.
 */
export function updateRegion(
  page: FIGMIIPage,
  regionId: string,
  updates: Partial<Omit<SemanticRegion, 'id'>>,
): FIGMIIPage {
  const existing = page.regions?.[regionId];
  if (!existing) return page;

  return {
    ...page,
    regions: {
      ...(page.regions ?? {}),
      [regionId]: { ...existing, ...updates, id: regionId },
    },
  };
}

/**
 * Remove a semantic region and its iteration-order entry.
 */
export function removeRegion(page: FIGMIIPage, regionId: string): FIGMIIPage {
  if (!page.regions?.[regionId]) return page;

  const regions = { ...page.regions };
  delete regions[regionId];

  return {
    ...page,
    regions,
    regionOrder: (page.regionOrder ?? Object.keys(page.regions)).filter((id) => id !== regionId),
  };
}

/**
 * Update only a region's shape so cell-painting tools can mutate efficiently.
 */
export function updateRegionShape(
  page: FIGMIIPage,
  regionId: string,
  shape: RegionShape,
): FIGMIIPage {
  return updateRegion(page, regionId, { shape });
}

export function updatePageRuntime(
  page: FIGMIIPage,
  runtime: Partial<FIGMIIPageRuntime> | undefined,
): FIGMIIPage {
  return {
    ...page,
    runtime: runtime === undefined ? undefined : { ...(page.runtime ?? {}), ...runtime },
  };
}

export function updateDocumentRuntime(
  doc: FIGMIIDocument,
  runtime: Partial<DocumentRuntimeSemantics> | undefined,
): FIGMIIDocument {
  if (runtime === undefined) {
    return { ...doc, runtime: undefined };
  }

  const nextRuntime = normalizeRuntimeMetadata(doc.runtime);

  return {
    ...doc,
    runtime: {
      ...nextRuntime,
      manifest: {
        ...nextRuntime.manifest,
        ...(runtime.designFamily !== undefined ? { family: runtime.designFamily } : {}),
        ...(runtime.packageVersion !== undefined ? { version: runtime.packageVersion } : {}),
        ...(runtime.sourceRefs !== undefined ? { sourceRefs: [...runtime.sourceRefs] } : {}),
      },
    },
  };
}

/**
 * Move a layer to a new grid position.
 */
export function moveLayer(
  page: FIGMIIPage,
  layerId: string,
  col: number,
  row: number,
): FIGMIIPage {
  const existing = page.layers[layerId];
  if (!existing) return page;

  return updateLayer(page, layerId, {
    rect: { ...existing.rect, col, row },
  });
}

/**
 * Reorder layers (change z-order).
 */
export function reorderLayers(
  page: FIGMIIPage,
  newOrder: string[],
): FIGMIIPage {
  return { ...page, layerOrder: newOrder };
}

/**
 * Add a new page to the document.
 */
export function addPage(
  doc: FIGMIIDocument,
  name: string,
): FIGMIIDocument {
  const page = createEmptyPage(name);
  return {
    ...doc,
    pages: [...doc.pages, page],
  };
}

/**
 * Remove a page from the document by ID.
 */
export function removePage(
  doc: FIGMIIDocument,
  pageId: string,
): FIGMIIDocument {
  const pages = doc.pages.filter((p) => p.id !== pageId);
  const activePageId =
    doc.activePageId === pageId
      ? (pages[0]?.id ?? '')
      : doc.activePageId;

  return { ...doc, pages, activePageId };
}

/**
 * Set the active page in the document.
 */
export function setActivePage(
  doc: FIGMIIDocument,
  pageId: string,
): FIGMIIDocument {
  return { ...doc, activePageId: pageId };
}

/**
 * Create a reusable component definition from layer IDs.
 */
export function createComponent(
  doc: FIGMIIDocument,
  name: string,
  description: string,
  sourceLayerIds: string[],
): FIGMIIDocument {
  const id = generatePrefixedId('comp');
  const comp: ComponentDef = {
    id,
    name,
    description,
    sourceLayerIds,
  };

  return {
    ...doc,
    components: { ...doc.components, [id]: comp },
  };
}

/**
 * Instantiate a component on a page (stub).
 */
export function instantiateComponent(
  page: FIGMIIPage,
  _componentId: string,
  _rect: GridRect,
): FIGMIIPage {
  return page;
}

/**
 * Detach a component instance, converting it to regular layers (stub).
 */
export function detachComponent(
  page: FIGMIIPage,
  _layerId: string,
): FIGMIIPage {
  return page;
}

/**
 * Create an empty FIGMII document with default configuration.
 */
export function createEmptyDocument(
  name?: string,
  gridConfig?: GridConfig,
  palette?: Palette,
): FIGMIIDocument {
  const defaultGridConfig: GridConfig = gridConfig ?? createDefaultGridConfig();

  const defaultPalette: Palette = palette ?? createMinimalPalette();

  const page = createEmptyPage('Page 1');

  const now = new Date().toISOString();

  return {
    id: generatePrefixedId('doc'),
    name: name ?? 'Untitled',
    gridConfig: defaultGridConfig,
    palette: defaultPalette,
    pages: [page],
    activePageId: page.id,
    components: {},
    runtime: createEmptyRuntimeMetadata(),
    metadata: {
      createdAt: now,
      updatedAt: now,
      version: DOCUMENT_SCHEMA_VERSION,
    },
  };
}

/**
 * Create an empty FIGMII page with a default Background layer.
 */
export function createEmptyPage(name?: string): FIGMIIPage {
  const bgId = generateId();
  const bgLayer: Layer = {
    id: bgId,
    kind: 'group',
    name: 'Background',
    rect: { col: 0, row: 0, width: 0, height: 0 },
    visible: true,
    locked: false,
    opacity: 1,
    styleKey: 'bg',
    children: [],
    isBackground: true,
    properties: {},
  };

  return {
    id: generatePrefixedId('page'),
    name: name ?? 'Untitled Page',
    layers: { [bgId]: bgLayer },
    layerOrder: [bgId],
    regions: {},
    regionOrder: [],
    canvasX: 0,
    canvasY: 0,
    runtime: {
      exportAsScreen: false,
      desktopBehavior: 'centered-mobile-canvas',
    },
  };
}

// ---------------------------------------------------------------------------
// Group / Ungroup
// ---------------------------------------------------------------------------

/**
 * Group the given layers into a new group.  The group is inserted at the
 * position of the frontmost selected element.
 */
export function groupLayers(
  page: FIGMIIPage,
  layerIds: string[],
  groupName?: string,
): FIGMIIPage {
  // Deduplicate and protect Background / missing layers from being grouped
  const validLayerIds: string[] = [];
  const seenIds = new Set<string>();
  for (const id of layerIds) {
    if (seenIds.has(id)) continue;
    const candidate = page.layers[id];
    if (!candidate || candidate.isBackground) continue;
    seenIds.add(id);
    validLayerIds.push(id);
  }
  if (validLayerIds.length === 0) return page;

  const layers = { ...page.layers };
  let layerOrder = [...page.layerOrder];

  // Determine each layer's sibling list and remove from it
  for (const id of validLayerIds) {
    const layer = layers[id];
    if (!layer) continue;
    if (layer.parentId) {
      const parent = layers[layer.parentId];
      if (parent?.children) {
        layers[layer.parentId] = {
          ...parent,
          children: parent.children.filter((c) => c !== id),
        };
      }
    } else {
      layerOrder = layerOrder.filter((c) => c !== id);
    }
  }

  // Compute bounding rect from children
  const rects = validLayerIds
    .map((id) => page.layers[id]?.rect)
    .filter((r): r is GridRect => r !== undefined);
  if (rects.length === 0) return page;
  const minCol = Math.min(...rects.map((r) => r.col));
  const minRow = Math.min(...rects.map((r) => r.row));
  const maxCol = Math.max(...rects.map((r) => r.col + r.width));
  const maxRow = Math.max(...rects.map((r) => r.row + r.height));

  // Create the group layer
  const groupId = generateId();
  const groupLayer: Layer = {
    id: groupId,
    kind: 'group',
    name: groupName ?? 'Group',
    rect: { col: minCol, row: minRow, width: maxCol - minCol, height: maxRow - minRow },
    visible: true,
    locked: false,
    opacity: 1,
    styleKey: 'bg',
    children: validLayerIds,
    properties: {},
  };

  // Set parentId on children
  for (const id of validLayerIds) {
    const child = layers[id];
    if (child) {
      layers[id] = { ...child, parentId: groupId };
    }
  }

  // Insert group at the position of the frontmost element in the original order
  const originalOrder = page.layerOrder;
  let insertIdx = layerOrder.length;
  for (let i = originalOrder.length - 1; i >= 0; i--) {
    if (validLayerIds.includes(originalOrder[i]!)) {
      // Find where the element _before_ this one ended up in the new order
      const beforeId = originalOrder.slice(0, i).reverse().find((id) => layerOrder.includes(id));
      insertIdx = beforeId ? layerOrder.indexOf(beforeId) + 1 : 0;
      break;
    }
  }

  // Respect Background position at root
  const minIdx = bgGuardIndex(page, layerOrder);
  layerOrder.splice(Math.max(insertIdx, minIdx), 0, groupId);
  layers[groupId] = groupLayer;

  return { ...page, layers, layerOrder };
}

/**
 * Dissolve a group — its children are spliced into the parent's order
 * at the group's position.
 */
export function ungroupLayers(page: FIGMIIPage, groupId: string): FIGMIIPage {
  const group = page.layers[groupId];
  if (!group || group.kind !== 'group' || group.isBackground) return page;

  const children = group.children ?? [];
  const layers = { ...page.layers };

  // Clear parentId on children (or set to group's parent if nested)
  for (const childId of children) {
    const child = layers[childId];
    if (child) {
      layers[childId] = group.parentId
        ? { ...child, parentId: group.parentId }
        : { ...child, parentId: undefined };
    }
  }

  // Splice children into the group's position in its sibling list
  if (group.parentId) {
    const parent = layers[group.parentId];
    if (parent?.children) {
      const idx = parent.children.indexOf(groupId);
      const newChildren = [...parent.children];
      if (idx >= 0) {
        newChildren.splice(idx, 1, ...children);
      } else {
        newChildren.push(...children);
      }
      layers[group.parentId] = { ...parent, children: newChildren };
    }
  } else {
    const idx = page.layerOrder.indexOf(groupId);
    const newOrder = [...page.layerOrder];
    if (idx >= 0) {
      newOrder.splice(idx, 1, ...children);
    } else {
      newOrder.push(...children);
    }
    // Remove the group from layers, return with spliced order
    delete layers[groupId];
    return { ...page, layers, layerOrder: newOrder };
  }

  delete layers[groupId];
  return { ...page, layers, layerOrder: page.layerOrder.filter((id) => id !== groupId) };
}

// ---------------------------------------------------------------------------
// Z-order operations — work within sibling list
// ---------------------------------------------------------------------------

function getSiblingList(page: FIGMIIPage, layerId: string): { list: string[]; key: 'layerOrder' | 'children'; parentId?: string } {
  const layer = page.layers[layerId];
  if (!layer) return { list: [], key: 'layerOrder' };
  if (layer.parentId) {
    const parent = page.layers[layer.parentId];
    return { list: parent?.children ?? [], key: 'children', parentId: layer.parentId };
  }
  return { list: page.layerOrder, key: 'layerOrder' };
}

function applySiblingOrder(page: FIGMIIPage, newList: string[], parentId?: string): FIGMIIPage {
  if (parentId) {
    const parent = page.layers[parentId];
    if (!parent) return page;
    return {
      ...page,
      layers: { ...page.layers, [parentId]: { ...parent, children: newList } },
    };
  }
  return { ...page, layerOrder: newList };
}

/** Smallest index that a non-background layer can occupy at root level. */
function bgGuardIndex(page: FIGMIIPage, siblings: string[]): number {
  const first = siblings[0];
  if (first && page.layers[first]?.isBackground) return 1;
  return 0;
}

export function bringForward(page: FIGMIIPage, layerId: string): FIGMIIPage {
  if (page.layers[layerId]?.isBackground) return page;
  const { list, parentId } = getSiblingList(page, layerId);
  const idx = list.indexOf(layerId);
  if (idx === -1 || idx >= list.length - 1) return page;
  const next = [...list];
  [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
  return applySiblingOrder(page, next, parentId);
}

export function sendBackward(page: FIGMIIPage, layerId: string): FIGMIIPage {
  if (page.layers[layerId]?.isBackground) return page;
  const { list, parentId } = getSiblingList(page, layerId);
  const idx = list.indexOf(layerId);
  const minIdx = parentId ? 0 : bgGuardIndex(page, list);
  if (idx === -1 || idx <= minIdx) return page;
  const next = [...list];
  [next[idx], next[idx - 1]] = [next[idx - 1]!, next[idx]!];
  return applySiblingOrder(page, next, parentId);
}

export function bringToFront(page: FIGMIIPage, layerId: string): FIGMIIPage {
  if (page.layers[layerId]?.isBackground) return page;
  const { list, parentId } = getSiblingList(page, layerId);
  const idx = list.indexOf(layerId);
  if (idx === -1 || idx >= list.length - 1) return page;
  const next = list.filter((id) => id !== layerId);
  next.push(layerId);
  return applySiblingOrder(page, next, parentId);
}

export function sendToBack(page: FIGMIIPage, layerId: string): FIGMIIPage {
  if (page.layers[layerId]?.isBackground) return page;
  const { list, parentId } = getSiblingList(page, layerId);
  const idx = list.indexOf(layerId);
  const minIdx = parentId ? 0 : bgGuardIndex(page, list);
  if (idx === -1 || idx <= minIdx) return page;
  const next = list.filter((id) => id !== layerId);
  next.splice(minIdx, 0, layerId);
  return applySiblingOrder(page, next, parentId);
}

// ---------------------------------------------------------------------------
// Reparent (drag-and-drop)
// ---------------------------------------------------------------------------

/**
 * Move a layer to a different group (or to root if targetGroupId is null).
 * Validates against circular references.
 */
export function moveLayerToGroup(
  page: FIGMIIPage,
  layerId: string,
  targetGroupId: string | null,
  insertIndex?: number,
): FIGMIIPage {
  const layer = page.layers[layerId];
  if (!layer || layer.isBackground) return page;

  // Prevent circular ref and disallow moving into Background
  if (targetGroupId) {
    const targetGroup = page.layers[targetGroupId];
    if (!targetGroup || targetGroup.kind !== 'group' || targetGroup.isBackground) return page;

    const visited = new Set<string>();
    let check: string | undefined = targetGroupId;
    while (check && !visited.has(check)) {
      if (check === layerId) return page;
      visited.add(check);
      check = page.layers[check]?.parentId;
    }
  }

  const layers = { ...page.layers };
  let layerOrder = [...page.layerOrder];

  // Remove from current parent
  if (layer.parentId) {
    const parent = layers[layer.parentId];
    if (parent?.children) {
      layers[layer.parentId] = {
        ...parent,
        children: parent.children.filter((id) => id !== layerId),
      };
    }
  } else {
    layerOrder = layerOrder.filter((id) => id !== layerId);
  }

  // Insert into target
  if (targetGroupId) {
    const target = layers[targetGroupId];
    if (!target || target.kind !== 'group') return page;
    const children = [...(target.children ?? [])];
    const idx = insertIndex !== undefined ? Math.min(insertIndex, children.length) : children.length;
    children.splice(idx, 0, layerId);
    layers[targetGroupId] = { ...target, children };
    layers[layerId] = { ...layer, parentId: targetGroupId };
  } else {
    const idx = insertIndex !== undefined ? Math.min(insertIndex, layerOrder.length) : layerOrder.length;
    // Respect Background position at root
    const minIdx = bgGuardIndex(page, layerOrder);
    layerOrder.splice(Math.max(idx, minIdx), 0, layerId);
    layers[layerId] = { ...layer, parentId: undefined };
  }

  return { ...page, layers, layerOrder };
}

/**
 * Create a minimal palette with default light theme colors for all 56 style keys.
 * This is used internally when no palette is provided.
 */
function createMinimalPalette(): Palette {
  const def = { color: '#1a1a1a', bg: '#faf6ef' };
  return {
    bg: def,
    dot: { color: '#c0c0cc', bg: 'transparent' },
    border: { color: '#6b6b80', bg: 'transparent' },
    dim: { color: '#999999', bg: 'transparent' },
    text: { color: '#1a1a1a', bg: 'transparent' },
    badge: { color: '#ffffff', bg: '#2563eb' },
    edge: { color: '#6b6b80', bg: 'transparent' },
    accentBorder: { color: '#2563eb', bg: 'transparent' },
    accentText: { color: '#2563eb', bg: 'transparent' },
    nodeBg: { color: '#3a3a4a', bg: '#f0ece4' },
    modalBorder: { color: '#6b6b80', bg: '#f0ece4' },
    modalBg: { color: '#3a3a4a', bg: '#f0ece4' },
    modalTitle: { color: '#1a1a1a', bg: '#f0ece4', fontWeight: 700 },
    modalText: { color: '#3a3a4a', bg: '#f0ece4' },
    modalClose: { color: '#999999', bg: '#f0ece4' },
    modalTab: { color: '#999999', bg: '#f0ece4' },
    modalTabActive: { color: '#2563eb', bg: '#f0ece4' },
    modalHint: { color: '#999999', bg: '#f0ece4' },
    modalTitleBold: { color: '#1a1a1a', bg: '#f0ece4', fontWeight: 700 },
    modalHeading: { color: '#2563eb', bg: '#f0ece4', fontWeight: 700 },
    queryBorder: { color: '#2563eb', bg: 'transparent' },
    queryBg: { color: '#1a1a1a', bg: 'transparent' },
    queryText: { color: '#1a1a1a', bg: 'transparent' },
    queryCursor: { color: '#2563eb', bg: 'transparent' },
    queryHint: { color: '#999999', bg: 'transparent' },
    queryButton: { color: '#999999', bg: 'transparent' },
    queryButtonActive: { color: '#ffffff', bg: '#2563eb' },
    queryError: { color: '#dc2626', bg: 'transparent' },
    queryPill: { color: '#2563eb', bg: 'transparent' },
    queryPillBlink: { color: '#ffffff', bg: '#2563eb' },
    queryDivider: { color: '#6b6b80', bg: 'transparent' },
    queryCitation: { color: '#999999', bg: 'transparent' },
    queryMatch: { color: '#2563eb', bg: 'transparent', fontWeight: 700 },
    textBold: { color: '#1a1a1a', bg: 'transparent', fontWeight: 700 },
    dimOnCard: { color: '#999999', bg: '#f0ece4' },
    etchFrame: { color: '#cc3333', bg: '#aa2222' },
    etchScreen: { color: '#88aa66', bg: '#667744' },
    etchScreenBorder: { color: '#556633', bg: '#667744' },
    etchTrail: { color: '#334422', bg: '#667744' },
    etchCursor: { color: '#ffffff', bg: '#667744' },
    etchKnob: { color: '#ffffff', bg: '#cc3333' },
    ghostBlob: { color: '#aaaaff', bg: 'transparent' },
    ghostEye: { color: '#ffffff', bg: '#aaaaff' },
    ghostBubbleBorder: { color: '#6b6b80', bg: '#f0ece4' },
    ghostBubbleBg: { color: '#3a3a4a', bg: '#f0ece4' },
    ghostBubbleText: { color: '#1a1a1a', bg: '#f0ece4' },
    ghostBubbleUser: { color: '#2563eb', bg: '#f0ece4' },
    ghostInput: { color: '#1a1a1a', bg: '#f0ece4' },
    ghostInputCursor: { color: '#2563eb', bg: '#f0ece4' },
    ghostClose: { color: '#999999', bg: '#f0ece4' },
    ghostInputHint: { color: '#999999', bg: '#f0ece4' },
    imageDeep: { color: '#222222', bg: 'transparent' },
    imageMid: { color: '#888888', bg: 'transparent' },
    imageLight: { color: '#cccccc', bg: 'transparent' },
    imageEdge: { color: '#ffffff', bg: 'transparent' },
    success: { color: '#16a34a', bg: 'transparent' },
  };
}
