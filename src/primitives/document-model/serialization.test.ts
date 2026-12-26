import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from './operations.ts';
import { DOCUMENT_SCHEMA_VERSION } from './types.ts';
import {
  assertSafeGridDimensions,
  deserializeDocument,
  isSafeCssColor,
  migrateDocument,
  safeJsonParse,
  sanitizeCssColor,
  serializeDocument,
} from './serialization.ts';

describe('serialization security & validation', () => {
  it('strips __proto__, constructor, and prototype keys via safeJsonParse', () => {
    const malicious = '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"x":2},"ok":42}';
    const parsed = safeJsonParse(malicious) as Record<string, unknown>;

    expect(parsed.ok).toBe(42);
    expect(Object.hasOwn(parsed, '__proto__')).toBe(false);
    expect(Object.hasOwn(parsed, 'constructor')).toBe(false);
    expect(Object.hasOwn(parsed, 'prototype')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('validates safe CSS colors and rejects injection payloads', () => {
    expect(isSafeCssColor('#fff')).toBe(true);
    expect(isSafeCssColor('#ffff')).toBe(true);
    expect(isSafeCssColor('#1a2b3c')).toBe(true);
    expect(isSafeCssColor('#1a2b3c80')).toBe(true);
    expect(isSafeCssColor('transparent')).toBe(true);
    expect(isSafeCssColor('TRANSPARENT')).toBe(true);
    expect(isSafeCssColor('rgb(0, 128, 255)')).toBe(true);
    expect(isSafeCssColor('rgba(10, 20, 30, 0.5)')).toBe(true);
    expect(isSafeCssColor('hsl(180, 50%, 50%)')).toBe(true);
    expect(isSafeCssColor('hsla(180, 50%, 50%, 0.75)')).toBe(true);

    expect(isSafeCssColor('#fff; background:url(javascript:alert(1))')).toBe(false);
    expect(isSafeCssColor('rgb(300, 0, 0)')).toBe(false);
    expect(isSafeCssColor('rgba(0, 0, 0, 2)')).toBe(false);
    expect(isSafeCssColor('hsl(400, 50%, 50%)')).toBe(false);
    expect(isSafeCssColor('expression(alert(1))')).toBe(false);
    expect(isSafeCssColor('red')).toBe(false);
    expect(sanitizeCssColor('evil; } body { display:none', '#000000')).toBe('#000000');
  });

  it('rejects documents with missing/empty pages, unbounded gridConfig, or unsafe palette colors', () => {
    const valid = createEmptyDocument('Valid');

    expect(() => deserializeDocument(JSON.stringify({ ...valid, pages: [] }))).toThrow(/pages/i);
    expect(() => deserializeDocument(JSON.stringify({
      ...valid,
      gridConfig: { ...valid.gridConfig, canvasCols: 1001 },
    }))).toThrow(/maximum/i);
    expect(() => deserializeDocument(JSON.stringify({
      ...valid,
      gridConfig: { ...valid.gridConfig, canvasCols: 1000, canvasRows: 600 },
    }))).toThrow(/cell count/i);
    expect(() => deserializeDocument(JSON.stringify({
      ...valid,
      gridConfig: { ...valid.gridConfig, lineHeight: 0 },
    }))).toThrow(/lineHeight/i);
    expect(() => deserializeDocument(JSON.stringify({
      ...valid,
      palette: {
        ...valid.palette,
        bg: { color: '#fff; background:url(x)', bg: '#000000' },
      },
    }))).toThrow(/invalid color/i);
    expect(() => deserializeDocument(JSON.stringify({
      ...valid,
      pages: [{ ...valid.pages[0]!, canvasColsOverride: 9999 }],
    }))).toThrow(/maximum/i);
  });

  it('preserves future metadata.version > DOCUMENT_SCHEMA_VERSION without downgrading', () => {
    const doc = createEmptyDocument('Future');
    const futureDoc = {
      ...doc,
      metadata: {
        ...doc.metadata,
        version: DOCUMENT_SCHEMA_VERSION + 3,
      },
    };

    const migrated = migrateDocument(futureDoc);
    expect(migrated.metadata.version).toBe(DOCUMENT_SCHEMA_VERSION + 3);

    const roundTripped = deserializeDocument(serializeDocument(futureDoc));
    expect(roundTripped.metadata.version).toBe(DOCUMENT_SCHEMA_VERSION + 3);
  });

  it('enforces grid dimension upper bounds via assertSafeGridDimensions', () => {
    expect(() => assertSafeGridDimensions(1000, 500)).not.toThrow();
    expect(() => assertSafeGridDimensions(1001, 10)).toThrow();
    expect(() => assertSafeGridDimensions(10, 1001)).toThrow();
    expect(() => assertSafeGridDimensions(800, 800)).toThrow();
    expect(() => assertSafeGridDimensions(0, 10)).toThrow();
  });
});
