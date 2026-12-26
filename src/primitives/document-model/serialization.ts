import type { FIGMIIDocument, FIGMIIPage, Layer } from './types.ts';
import { DOCUMENT_SCHEMA_VERSION } from './types.ts';
import { normalizeRuntimeMetadata } from '@primitives/runtime-semantics/defaults.ts';
import { migrateLegacyRuntimeAuthoring } from '@primitives/runtime-semantics/regionCompat.ts';

export const MAX_GRID_COLS = 1000;
export const MAX_GRID_ROWS = 1000;
export const MAX_GRID_CELLS = 500_000;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_COLOR_RE = /^rgba?\(\s*([+-]?\d+(?:\.\d+)?)(%?)\s*,\s*([+-]?\d+(?:\.\d+)?)(%?)\s*,\s*([+-]?\d+(?:\.\d+)?)(%?)(?:\s*,\s*([+-]?\d+(?:\.\d+)?)(%?))?\s*\)$/i;
const HSL_COLOR_RE = /^hsla?\(\s*([+-]?\d+(?:\.\d+)?)(?:deg)?\s*,\s*([+-]?\d+(?:\.\d+)?)%\s*,\s*([+-]?\d+(?:\.\d+)?)%(?:\s*,\s*([+-]?\d+(?:\.\d+)?)(%?))?\s*\)$/i;
const MAX_COLOR_LEN = 64;

let migrationIdCounter = 0;

/**
 * Parse JSON while stripping prototype-pollution keys (__proto__, constructor, prototype).
 */
export function safeJsonParse(json: string): unknown {
  return JSON.parse(json, (key, value) => (DANGEROUS_KEYS.has(key) ? undefined : value));
}

/**
 * Validate a CSS color against a strict safe allowlist:
 * hex (#rgb/#rgba/#rrggbb/#rrggbbaa), 'transparent', or bounded rgb()/rgba()/hsl()/hsla().
 */
export function isSafeCssColor(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_COLOR_LEN) return false;
  if (trimmed.toLowerCase() === 'transparent') return true;
  if (HEX_COLOR_RE.test(trimmed)) return true;

  const rgbMatch = RGB_COLOR_RE.exec(trimmed);
  if (rgbMatch) {
    const isRgba = trimmed.toLowerCase().startsWith('rgba(');
    const hasAlpha = rgbMatch[7] !== undefined;
    if (isRgba !== hasAlpha) return false;
    for (const idx of [1, 3, 5] as const) {
      const num = Number(rgbMatch[idx]);
      const isPct = rgbMatch[idx + 1] === '%';
      if (!Number.isFinite(num) || num < 0 || num > (isPct ? 100 : 255)) return false;
    }
    if (hasAlpha) {
      const alpha = Number(rgbMatch[7]);
      const isPct = rgbMatch[8] === '%';
      if (!Number.isFinite(alpha) || alpha < 0 || alpha > (isPct ? 100 : 1)) return false;
    }
    return true;
  }

  const hslMatch = HSL_COLOR_RE.exec(trimmed);
  if (hslMatch) {
    const isHsla = trimmed.toLowerCase().startsWith('hsla(');
    const hasAlpha = hslMatch[4] !== undefined;
    if (isHsla !== hasAlpha) return false;
    const hue = Number(hslMatch[1]);
    const sat = Number(hslMatch[2]);
    const light = Number(hslMatch[3]);
    if (!Number.isFinite(hue) || hue < 0 || hue > 360) return false;
    if (!Number.isFinite(sat) || sat < 0 || sat > 100) return false;
    if (!Number.isFinite(light) || light < 0 || light > 100) return false;
    if (hasAlpha) {
      const alpha = Number(hslMatch[4]);
      const isPct = hslMatch[5] === '%';
      if (!Number.isFinite(alpha) || alpha < 0 || alpha > (isPct ? 100 : 1)) return false;
    }
    return true;
  }

  return false;
}

export function sanitizeCssColor(value: unknown, fallback: string): string {
  return isSafeCssColor(value) ? value.trim() : fallback;
}

export function assertSafeGridDimensions(
  cols: unknown,
  rows: unknown,
  context = 'Grid dimensions',
): void {
  if (typeof cols !== 'number' || !Number.isInteger(cols) || cols <= 0) {
    throw new Error(`${context}: cols must be a positive integer.`);
  }
  if (typeof rows !== 'number' || !Number.isInteger(rows) || rows <= 0) {
    throw new Error(`${context}: rows must be a positive integer.`);
  }
  if (cols > MAX_GRID_COLS || rows > MAX_GRID_ROWS) {
    throw new Error(`${context}: dimensions ${cols}x${rows} exceed maximum ${MAX_GRID_COLS}x${MAX_GRID_ROWS}.`);
  }
  if (cols * rows > MAX_GRID_CELLS) {
    throw new Error(`${context}: cell count ${cols * rows} exceeds maximum ${MAX_GRID_CELLS}.`);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertPositiveFiniteNumber(value: unknown, label: string, max = 10_000): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    throw new Error(`Invalid document: ${label} must be a finite positive number <= ${max}.`);
  }
}

function isValidFontWeight(weight: unknown): boolean {
  if (weight === undefined) return true;
  if (weight === 'normal' || weight === 'bold') return true;
  return typeof weight === 'number' && Number.isFinite(weight) && weight >= 100 && weight <= 900;
}

/**
 * Strictly validate an unknown deserialized value as a FIGMIIDocument structure
 * before applying migrations.
 */
export function validateDocumentStructure(candidate: unknown): FIGMIIDocument {
  if (!isPlainRecord(candidate)) {
    throw new Error('Invalid document: expected a JSON object.');
  }

  if (typeof candidate.id !== 'string' || !candidate.id.trim()) {
    throw new Error('Invalid document: missing id.');
  }
  if (typeof candidate.name !== 'string') {
    throw new Error('Invalid document: missing name.');
  }

  if (!Array.isArray(candidate.pages) || candidate.pages.length === 0) {
    throw new Error('Invalid document: pages must be a non-empty array.');
  }

  if (!isPlainRecord(candidate.gridConfig)) {
    throw new Error('Invalid document: missing gridConfig.');
  }
  const gc = candidate.gridConfig;
  if (typeof gc.fontFamily !== 'string' || !gc.fontFamily.trim()) {
    throw new Error('Invalid document: gridConfig.fontFamily must be a non-empty string.');
  }
  assertPositiveFiniteNumber(gc.fontSize, 'gridConfig.fontSize', 500);
  assertPositiveFiniteNumber(gc.lineHeight, 'gridConfig.lineHeight', 20);
  assertPositiveFiniteNumber(gc.cellWidth, 'gridConfig.cellWidth', 500);
  assertPositiveFiniteNumber(gc.cellHeight, 'gridConfig.cellHeight', 500);
  assertSafeGridDimensions(gc.canvasCols, gc.canvasRows, 'Invalid document gridConfig');

  if (!isPlainRecord(candidate.palette) || !Object.hasOwn(candidate.palette, 'bg')) {
    throw new Error('Invalid document: palette must be an object containing a "bg" entry.');
  }
  for (const [key, entry] of Object.entries(candidate.palette)) {
    if (!isPlainRecord(entry)) {
      throw new Error(`Invalid document: palette.${key} must be an object.`);
    }
    if (!isSafeCssColor(entry.color) || !isSafeCssColor(entry.bg)) {
      throw new Error(`Invalid document: palette.${key} contains an invalid color value.`);
    }
    if (!isValidFontWeight(entry.fontWeight)) {
      throw new Error(`Invalid document: palette.${key} contains an invalid fontWeight.`);
    }
  }

  if (!isPlainRecord(candidate.metadata)) {
    throw new Error('Invalid document: missing metadata.');
  }
  if (
    typeof candidate.metadata.version !== 'number'
    || !Number.isFinite(candidate.metadata.version)
    || candidate.metadata.version < 1
  ) {
    throw new Error('Invalid document: metadata.version must be a positive finite number.');
  }

  if (candidate.components !== undefined && !isPlainRecord(candidate.components)) {
    throw new Error('Invalid document: components must be an object.');
  }

  for (let i = 0; i < candidate.pages.length; i++) {
    const page = candidate.pages[i];
    if (!isPlainRecord(page)) {
      throw new Error(`Invalid document: pages[${i}] must be an object.`);
    }
    if (typeof page.id !== 'string' || !page.id.trim()) {
      throw new Error(`Invalid document: pages[${i}].id must be a non-empty string.`);
    }
    if (typeof page.name !== 'string') {
      throw new Error(`Invalid document: pages[${i}].name must be a string.`);
    }
    if (!isPlainRecord(page.layers)) {
      throw new Error(`Invalid document: pages[${i}].layers must be an object.`);
    }
    if (!Array.isArray(page.layerOrder)) {
      throw new Error(`Invalid document: pages[${i}].layerOrder must be an array.`);
    }
    if (page.canvasColsOverride !== undefined || page.canvasRowsOverride !== undefined) {
      const effectiveCols = page.canvasColsOverride ?? gc.canvasCols;
      const effectiveRows = page.canvasRowsOverride ?? gc.canvasRows;
      assertSafeGridDimensions(effectiveCols, effectiveRows, `Invalid document pages[${i}] canvas override`);
    }
  }

  return candidate as unknown as FIGMIIDocument;
}

/**
 * Serialize a FIGMIIDocument to a JSON string.
 */
export function serializeDocument(doc: FIGMIIDocument): string {
  return JSON.stringify(migrateDocument(doc), null, 2);
}

/**
 * Deserialize a JSON string into a FIGMIIDocument.
 * Strips prototype-pollution keys, strictly validates required structure,
 * and applies migrations for older document versions without downgrading newer ones.
 */
export function deserializeDocument(json: string): FIGMIIDocument {
  const parsed = safeJsonParse(json);
  const validated = validateDocumentStructure(parsed);
  return migrateDocument(validated);
}

/**
 * Ensure older documents load into the current additive schema.
 * Handles documents saved before background layers and runtime regions existed.
 * Preserves metadata.version when higher than DOCUMENT_SCHEMA_VERSION.
 */
export function migrateDocument(doc: FIGMIIDocument): FIGMIIDocument {
  const legacyMigration = migrateLegacyRuntimeAuthoring(doc);
  const migratedDoc = legacyMigration.document;
  const currentVersion = migratedDoc.metadata?.version ?? DOCUMENT_SCHEMA_VERSION;
  const isFutureVersion = Number.isFinite(currentVersion) && currentVersion > DOCUMENT_SCHEMA_VERSION;
  const targetVersion = isFutureVersion ? currentVersion : DOCUMENT_SCHEMA_VERSION;
  let changed = legacyMigration.changed || (!isFutureVersion && currentVersion !== DOCUMENT_SCHEMA_VERSION);

  const pages = migratedDoc.pages.map((page): FIGMIIPage => {
    let nextPage = page.runtime
      ? page
      : {
          ...page,
          runtime: {
            exportAsScreen: false,
            desktopBehavior: 'centered-mobile-canvas' as const,
          },
        };
    if (!page.runtime) changed = true;

    if (nextPage.regions === undefined) {
      changed = true;
      nextPage = {
        ...nextPage,
        regions: {},
        regionOrder: nextPage.regionOrder ?? [],
      };
    } else if (nextPage.regionOrder === undefined) {
      changed = true;
      nextPage = {
        ...nextPage,
        regionOrder: Object.keys(nextPage.regions),
      };
    }

    const layers: Record<string, Layer> = {};
    let strippedLayerRuntime = false;
    for (const [layerId, layer] of Object.entries(nextPage.layers)) {
      const { runtime: _runtime, ...cleanLayer } = layer as Layer & { runtime?: unknown };
      if (_runtime !== undefined) strippedLayerRuntime = true;
      layers[layerId] = cleanLayer;
    }
    if (strippedLayerRuntime) {
      changed = true;
      nextPage = { ...nextPage, layers };
    }

    const hasBackground = Object.values(nextPage.layers).some(
      (l: Layer | undefined) => l?.isBackground,
    );
    if (hasBackground) return nextPage;

    changed = true;
    const bgId = `layer_migrate_${Date.now()}_${++migrationIdCounter}`;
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
    nextPage = {
      ...nextPage,
      layers: { ...nextPage.layers, [bgId]: bgLayer },
      layerOrder: [bgId, ...nextPage.layerOrder],
    };
    return nextPage;
  });

  const runtime = normalizeRuntimeMetadata(migratedDoc.runtime);
  if (!migratedDoc.runtime) changed = true;

  if (!changed) return { ...migratedDoc, runtime };

  return {
    ...migratedDoc,
    pages,
    runtime,
    metadata: {
      ...doc.metadata,
      version: targetVersion,
    },
  };
}
