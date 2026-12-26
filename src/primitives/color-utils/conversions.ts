import type { HSV, RGB } from './types.ts';
import type { FIGMIIPage } from '@primitives/document-model/types.ts';
import type { Palette } from '@primitives/style-system/types.ts';
import { flattenLayerOrder } from '@primitives/document-model/hierarchy.ts';

function normalizeHexDigits(value: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'transparent') return null;
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return raw.toLowerCase();
  }
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return (
      raw[0]! + raw[0]! +
      raw[1]! + raw[1]! +
      raw[2]! + raw[2]!
    ).toLowerCase();
  }
  return null;
}

export function hexToRgb(hex: string): RGB {
  const h = normalizeHexDigits(hex);
  if (!h) {
    return { r: 0, g: 0, b: 0 };
  }
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function clampChannel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(255, value)));
}

export function rgbToHex(rgb: RGB): string {
  const r = clampChannel(rgb.r);
  const g = clampChannel(rgb.g);
  const b = clampChannel(rgb.b);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function rgbToHsv(rgb: RGB): HSV {
  const r = clampChannel(rgb.r) / 255;
  const g = clampChannel(rgb.g) / 255;
  const b = clampChannel(rgb.b) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }

  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb(hsv: HSV): RGB {
  const h = Number.isFinite(hsv.h) ? ((hsv.h % 360) + 360) % 360 : 0;
  const s = Number.isFinite(hsv.s) ? Math.max(0, Math.min(1, hsv.s)) : 0;
  const v = Number.isFinite(hsv.v) ? Math.max(0, Math.min(1, hsv.v)) : 0;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }

  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

export function hexToHsv(hex: string): HSV {
  return rgbToHsv(hexToRgb(hex));
}

export function hsvToHex(hsv: HSV): string {
  return rgbToHex(hsvToRgb(hsv));
}

export function isValidHex(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

/**
 * Extract all unique colors currently in use on a page.
 * Scans layer styleKey palette lookups, customColors, and cellColorOverrides.
 */
export function extractDocumentColors(page: FIGMIIPage, palette: Palette): string[] {
  const colors = new Set<string>();
  const addColor = (raw: string | undefined) => {
    if (!raw) return;
    const normalized = normalizeHexDigits(raw);
    if (normalized) {
      colors.add(`#${normalized}`);
    }
  };

  // Page-level cell overrides
  if (page.cellColorOverrides) {
    for (const hex of Object.values(page.cellColorOverrides)) {
      addColor(hex);
    }
  }

  for (const layerId of flattenLayerOrder(page)) {
    const layer = page.layers[layerId];
    if (!layer) continue;

    const styleDef = Object.hasOwn(palette, layer.styleKey) ? palette[layer.styleKey] : undefined;
    if (styleDef) {
      addColor(styleDef.color);
      addColor(styleDef.bg);
    }

    if (layer.customColors?.color) {
      addColor(layer.customColors.color);
    }
    if (layer.customColors?.bg) {
      addColor(layer.customColors.bg);
    }

    if (layer.cellColorOverrides) {
      for (const hex of Object.values(layer.cellColorOverrides)) {
        addColor(hex);
      }
    }
  }

  return [...colors];
}
