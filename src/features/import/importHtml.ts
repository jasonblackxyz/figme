import type { FIGMIIDocument, Layer, SemanticRegion } from '@primitives/document-model/types.ts';
import type { Palette, StyleKey } from '@primitives/style-system/types.ts';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { assertSafeGridDimensions, safeJsonParse } from '@primitives/document-model/serialization.ts';
import { normalizeRuntimeMetadata } from '@primitives/runtime-semantics/defaults.ts';
import type { LegacyFigMeRuntimeMetadata } from '@primitives/runtime-semantics/types.ts';

/**
 * Import a Figmii-exported HTML file back into a FIGMIIDocument.
 *
 * Parses the character grid and inline styles from <span> elements
 * and rebuilds one literal text-block layer per styled HTML span,
 * plus any embedded runtime semantics payload in <script data-runtime-semantics>.
 */
export function importHtml(html: string): FIGMIIDocument {
  const parser = new DOMParser();
  const htmlDoc = parser.parseFromString(html, 'text/html');

  // Extract grid config from CSS and enforce safe bounds
  const gridConfig = extractGridConfig(htmlDoc);
  assertSafeGridDimensions(gridConfig.canvasCols, gridConfig.canvasRows, 'HTML import');

  // Extract embedded runtime semantics (regions + document runtime) if present
  const embeddedSemantics = extractRuntimeSemantics(htmlDoc);

  // Extract title
  const title = htmlDoc.querySelector('title')?.textContent ?? 'Imported';

  // Create document with extracted config
  const doc = createEmptyDocument(title, gridConfig);

  // Build reverse palette lookup: "color;bg;fontWeight" -> styleKey
  const reversePalette = buildReversePalette(doc.palette);
  const rows = htmlDoc.querySelectorAll('.row');
  const page = doc.pages[0]!;
  const layers: Record<string, Layer> = {};
  const layerOrder: string[] = [];
  let hasVisibleContent = false;
  let nextLayerId = 1;
  const defaultBg = normalizeStyleValue(doc.palette.bg.bg);

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]!;
    let col = 0;

    for (const span of row.querySelectorAll('span')) {
      const text = span.textContent ?? '';
      if (text.length === 0) continue;

      if (!hasVisibleContent && text.trim().length > 0) {
        hasVisibleContent = true;
      }

      const { styleKey, customColors, bg } = resolveSpanStyle(span, reversePalette, doc.palette);
      if (text.trim().length === 0 && normalizeStyleValue(bg) === defaultBg) {
        col += text.length;
        continue;
      }

      const layerId = `layer_${Date.now()}_${nextLayerId++}`;
      const layer: Layer = {
        id: layerId,
        kind: 'text-block',
        name: `Imported Row ${rowIndex + 1} Segment ${nextLayerId - 1}`,
        rect: { col, row: rowIndex, width: text.length, height: 1 },
        visible: true,
        locked: false,
        opacity: 1,
        styleKey,
        ...(customColors ? { customColors } : {}),
        properties: {
          content: text,
          fontFamily: gridConfig.fontFamily,
          kerning: 0,
          lineSpacing: 0,
          alignment: 'left',
          styleKey,
          renderMode: 'literal',
        },
      };

      layers[layerId] = layer;
      layerOrder.push(layerId);
      col += text.length;
    }
  }

  const runtimePatch = embeddedSemantics.runtime
    ? normalizeRuntimeMetadata(embeddedSemantics.runtime)
    : doc.runtime;

  const updatedPage = {
    ...page,
    ...(hasVisibleContent ? { layers, layerOrder } : {}),
    ...(embeddedSemantics.regions
      ? {
          regions: embeddedSemantics.regions,
          regionOrder: embeddedSemantics.regionOrder,
        }
      : {}),
  };

  if (!hasVisibleContent && !embeddedSemantics.regions && !embeddedSemantics.runtime) {
    return doc;
  }

  return {
    ...doc,
    runtime: runtimePatch,
    pages: [updatedPage],
  };
}

function extractRuntimeSemantics(htmlDoc: Document): {
  regions?: Record<string, SemanticRegion>;
  regionOrder?: string[];
  runtime?: Partial<LegacyFigMeRuntimeMetadata>;
} {
  const scriptEl = htmlDoc.querySelector('script[data-runtime-semantics]');
  const rawText = scriptEl?.textContent?.trim();
  if (!rawText) return {};

  try {
    const parsed = safeJsonParse(rawText);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const payload = parsed as {
      regions?: unknown;
      runtime?: unknown;
    };

    let regions: Record<string, SemanticRegion> | undefined;
    let regionOrder: string[] | undefined;

    if (Array.isArray(payload.regions)) {
      const map: Record<string, SemanticRegion> = {};
      const order: string[] = [];
      for (const candidate of payload.regions) {
        if (!isValidRegionCandidate(candidate)) continue;
        map[candidate.id] = candidate;
        order.push(candidate.id);
      }
      if (order.length > 0) {
        regions = map;
        regionOrder = order;
      }
    }

    const runtime = typeof payload.runtime === 'object' && payload.runtime !== null && !Array.isArray(payload.runtime)
      ? payload.runtime as Partial<LegacyFigMeRuntimeMetadata>
      : undefined;

    return { regions, regionOrder, runtime };
  } catch {
    return {};
  }
}

function isValidRegionCandidate(value: unknown): value is SemanticRegion {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Partial<SemanticRegion>;
  if (typeof candidate.id !== 'string' || !candidate.id.trim()) return false;
  if (typeof candidate.componentKind !== 'string' || !candidate.componentKind.trim()) return false;
  const rect = candidate.shape?.rect;
  if (!rect || typeof rect !== 'object') return false;
  return (
    Number.isFinite(rect.col)
    && Number.isFinite(rect.row)
    && Number.isFinite(rect.width)
    && Number.isFinite(rect.height)
    && rect.width > 0
    && rect.height > 0
  );
}

function extractGridConfig(htmlDoc: Document) {
  const style = htmlDoc.querySelector('style')?.textContent ?? '';

  const fontFamilyMatch = style.match(/font-family:\s*([^;]+)/);
  const fontSizeMatch = style.match(/font-size:\s*(\d+(?:\.\d+)?)px/);
  const lineHeightMatch = style.match(/line-height:\s*(\d+(?:\.\d+)?)/);
  const rowHeightMatch = style.match(/\.row\s*\{[^}]*height:\s*(\d+(?:\.\d+)?)px/);

  const rawFontSize = fontSizeMatch ? parseFloat(fontSizeMatch[1]!) : 14;
  const rawLineHeight = lineHeightMatch ? parseFloat(lineHeightMatch[1]!) : 1.35;
  const rawCellHeight = rowHeightMatch ? parseFloat(rowHeightMatch[1]!) : 18.9;

  const fontSize = Number.isFinite(rawFontSize) && rawFontSize > 0 ? rawFontSize : 14;
  const lineHeight = Number.isFinite(rawLineHeight) && rawLineHeight > 0 ? rawLineHeight : 1.35;
  const cellHeight = Number.isFinite(rawCellHeight) && rawCellHeight > 0 ? rawCellHeight : 18.9;
  const cellWidth = (cellHeight / lineHeight) * 0.444; // approximate mono char ratio

  // Count grid dimensions from content
  const rows = htmlDoc.querySelectorAll('.row');
  const canvasRows = rows.length || 57;
  let canvasCols = 228;
  for (const row of rows) {
    let len = 0;
    for (const span of row.querySelectorAll('span')) {
      len += (span.textContent ?? '').length;
    }
    canvasCols = Math.max(canvasCols, len);
  }

  return {
    fontFamily: fontFamilyMatch ? fontFamilyMatch[1]!.trim() : "'IBM Plex Mono', monospace",
    fontSize,
    lineHeight,
    cellWidth,
    cellHeight,
    canvasCols,
    canvasRows,
  };
}

type ReversePalette = Map<string, StyleKey>;

function buildReversePalette(palette: Palette): ReversePalette {
  const map = new Map<string, StyleKey>();
  for (const [key, def] of Object.entries(palette)) {
    const sig = `${def.color};${def.bg};${def.fontWeight ?? ''}`;
    // First-occurrence wins: when multiple style keys share the same signature
    // (e.g. 'text' and 'queryText' both resolve to '#1a1a1a;transparent;'),
    // prefer whichever appears first in palette iteration order.
    if (!map.has(sig)) map.set(sig, key as StyleKey);
  }
  return map;
}

function resolveSpanStyle(
  span: Element,
  reversePalette: ReversePalette,
  palette: Palette,
): { styleKey: StyleKey; bg: string; customColors?: { color?: string; bg?: string } } {
  const style = (span as HTMLElement).getAttribute('style') ?? '';
  const colorMatch = style.match(/(?:^|;)\s*color:\s*([^;]+)/);
  const bgMatch = style.match(/(?:^|;)\s*background(?:-color)?:\s*([^;]+)/);
  const fwMatch = style.match(/(?:^|;)\s*font-weight:\s*([^;]+)/);

  const color = normalizeStyleValue(colorMatch?.[1] ?? '');
  const bg = normalizeStyleValue(bgMatch?.[1] ?? '');
  const fontWeight = fwMatch?.[1]?.trim() ?? '';

  const sig = `${color};${bg};${fontWeight}`;
  const matchedStyleKey = reversePalette.get(sig);
  if (matchedStyleKey) {
    return { styleKey: matchedStyleKey, bg };
  }

  const styleKey = pickFallbackStyleKey(fontWeight);
  const paletteStyle = palette[styleKey];
  const customColors = {
    ...(color && color !== normalizeStyleValue(paletteStyle.color) ? { color } : {}),
    ...(bg && bg !== normalizeStyleValue(paletteStyle.bg) ? { bg } : {}),
  };

  return {
    styleKey,
    bg,
    ...(Object.keys(customColors).length > 0 ? { customColors } : {}),
  };
}

function pickFallbackStyleKey(fontWeight: string): StyleKey {
  const numericWeight = Number.parseInt(fontWeight, 10);
  if (!Number.isNaN(numericWeight) && numericWeight >= 700) {
    return 'textBold';
  }
  return 'text';
}

function normalizeStyleValue(value: string): string {
  return value.trim().toLowerCase();
}
