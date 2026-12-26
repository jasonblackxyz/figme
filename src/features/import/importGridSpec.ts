import type { FIGMIIDocument, FIGMIIPage, Layer, LayerKind, LayerProperties, ComponentDef } from '@primitives/document-model/types.ts';
import type { GridConfig } from '@primitives/grid-engine/types.ts';
import type { Palette, StyleKey } from '@primitives/style-system/types.ts';
import type { GridSpec, GridSpecPage, GridSpecLayer } from '@features/export/gridspec/types.ts';
import { normalizeRuntimeMetadata } from '@primitives/runtime-semantics/defaults.ts';
import {
  assertSafeGridDimensions,
  migrateDocument,
  safeJsonParse,
  validateDocumentStructure,
} from '@primitives/document-model/serialization.ts';

/**
 * Import a GridSpec JSON string back into a FIGMIIDocument.
 *
 * GridSpec preserves raw layer `properties`, so this is near-lossless.
 * Only `customColors`, `cellColorOverrides`, and viewport scroll are lost.
 */
export function importGridSpec(json: string): FIGMIIDocument {
  const parsed: unknown = safeJsonParse(json);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Invalid GridSpec: expected a JSON object');
  }
  const schema = (parsed as { $schema?: unknown }).$schema;

  if (schema !== 'figmii-gridspec-v1' && schema !== 'figme-gridspec-v1') {
    throw new Error('Invalid GridSpec: missing or wrong $schema');
  }

  const spec = parsed as GridSpec;
  if (!spec.grid || typeof spec.grid !== 'object') {
    throw new Error('Invalid GridSpec: missing grid configuration');
  }
  assertSafeGridDimensions(spec.grid.cols, spec.grid.rows, 'Invalid GridSpec grid');

  if (!Array.isArray(spec.pages) || spec.pages.length === 0) {
    throw new Error('Invalid GridSpec: pages must be a non-empty array');
  }

  const gridConfig: GridConfig = {
    fontFamily: spec.grid.fontFamily,
    fontSize: spec.grid.fontSize,
    lineHeight: spec.grid.lineHeight,
    cellWidth: spec.grid.cellWidth,
    cellHeight: spec.grid.cellHeight,
    canvasCols: spec.grid.cols,
    canvasRows: spec.grid.rows,
  };

  const palette = spec.palette as Palette;

  const pages: FIGMIIPage[] = spec.pages.map((specPage) => {
    if (specPage.gridOverride) {
      assertSafeGridDimensions(
        specPage.gridOverride.cols ?? spec.grid.cols,
        specPage.gridOverride.rows ?? spec.grid.rows,
        `Invalid GridSpec page "${specPage.name}" gridOverride`,
      );
    }
    return rebuildPage(specPage);
  });

  const components: Record<string, ComponentDef> = {};
  for (const comp of spec.components ?? []) {
    components[comp.id] = {
      id: comp.id,
      name: comp.name,
      description: comp.description,
      sourceLayerIds: [...comp.sourceLayerIds],
    };
  }

  const candidate: FIGMIIDocument = {
    id: spec.document.id,
    name: spec.document.name,
    gridConfig,
    palette,
    pages,
    activePageId: pages[0]?.id ?? '',
    components,
    runtime: normalizeRuntimeMetadata(spec.runtime),
    metadata: {
      createdAt: spec.document.createdAt,
      updatedAt: spec.document.updatedAt,
      version: spec.document.version,
    },
  };

  return migrateDocument(validateDocumentStructure(candidate));
}

function rebuildPage(specPage: GridSpecPage): FIGMIIPage {
  const layers: Record<string, Layer> = {};
  const layerOrder: string[] = [];

  for (const specLayer of specPage.layers) {
    const layer = rebuildLayer(specLayer);
    layers[layer.id] = layer;
    layerOrder.push(layer.id);
  }

  return {
    id: specPage.id,
    name: specPage.name,
    layers,
    layerOrder,
    regions: specPage.regions ?? {},
    regionOrder: specPage.regionOrder ?? Object.keys(specPage.regions ?? {}),
    canvasColsOverride: specPage.gridOverride?.cols,
    canvasRowsOverride: specPage.gridOverride?.rows,
    canvasX: 0,
    canvasY: 0,
    runtime: specPage.runtime,
  };
}

function rebuildLayer(specLayer: GridSpecLayer): Layer {
  const layer: Layer = {
    id: specLayer.id,
    kind: specLayer.kind as LayerKind,
    name: specLayer.name,
    rect: {
      col: specLayer.gridRect.col,
      row: specLayer.gridRect.row,
      width: specLayer.gridRect.width,
      height: specLayer.gridRect.height,
    },
    visible: specLayer.visible,
    locked: specLayer.locked,
    opacity: specLayer.opacity,
    styleKey: specLayer.styleKey as StyleKey,
    properties: specLayer.properties as LayerProperties,
  };

  if (specLayer.parentId) {
    layer.parentId = specLayer.parentId;
  }
  if (specLayer.childIds && specLayer.childIds.length > 0) {
    layer.children = [...specLayer.childIds];
  }
  if (specLayer.autoLayout) {
    layer.autoLayout = { ...specLayer.autoLayout };
  }
  if (specLayer.runtime) {
    return { ...layer, runtime: { ...specLayer.runtime } } as Layer;
  }

  return layer;
}
