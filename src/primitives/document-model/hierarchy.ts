import type { FIGMIIPage, Layer } from './types.ts';

/**
 * Recursively expand layerOrder (and group children) into a flat
 * rendering-order array.  First element = back, last = front.
 */
export function flattenLayerOrder(page: FIGMIIPage): string[] {
  const result: string[] = [];
  const visited = new Set<string>();

  function walk(ids: string[]) {
    for (const id of ids) {
      if (visited.has(id)) continue;
      const layer: Layer | undefined = page.layers[id];
      if (!layer) continue;
      visited.add(id);
      result.push(id);
      if (layer.kind === 'group' && layer.children?.length) {
        walk(layer.children);
      }
    }
  }

  walk(page.layerOrder);
  return result;
}

/**
 * True if the layer itself or any ancestor is locked.
 */
export function isEffectivelyLocked(page: FIGMIIPage, layerId: string): boolean {
  const visited = new Set<string>();
  let id: string | undefined = layerId;
  while (id && !visited.has(id)) {
    visited.add(id);
    const layer: Layer | undefined = page.layers[id];
    if (!layer) return false;
    if (layer.locked) return true;
    id = layer.parentId;
  }
  return false;
}

/**
 * True if the layer itself or any ancestor is hidden.
 */
export function isEffectivelyHidden(page: FIGMIIPage, layerId: string): boolean {
  const visited = new Set<string>();
  let id: string | undefined = layerId;
  while (id && !visited.has(id)) {
    visited.add(id);
    const layer: Layer | undefined = page.layers[id];
    if (!layer) return false;
    if (!layer.visible) return true;
    id = layer.parentId;
  }
  return false;
}

/**
 * Nesting depth (0 = root level).
 */
export function getDepth(page: FIGMIIPage, layerId: string): number {
  let depth = 0;
  const visited = new Set<string>([layerId]);
  let current: Layer | undefined = page.layers[layerId];
  while (current?.parentId && !visited.has(current.parentId)) {
    visited.add(current.parentId);
    depth++;
    current = page.layers[current.parentId];
  }
  return depth;
}
