import { deserializeDocument } from '@primitives/document-model/serialization.ts';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import type { FigMeDocument, Layer } from '@primitives/document-model/types.ts';
import { inferRuntimeSemantics } from './inference.ts';
import { buildDesignPackage } from './exporter.ts';
import { buildDesignPackageExport } from './designPackageExporter.ts';
import { validateRuntimeSemantics } from './validator.ts';

function addLayer(doc: FigMeDocument, layer: Layer): FigMeDocument {
  const page = doc.pages[0]!;
  return {
    ...doc,
    pages: [{
      ...page,
      layers: { ...page.layers, [layer.id]: layer },
      layerOrder: [...page.layerOrder, layer.id],
    }],
  };
}

function borderLayer(id: string, name: string, row: number, height = 3): Layer {
  return {
    id,
    kind: 'border-box',
    name,
    rect: { col: 2, row, width: 28, height },
    visible: true,
    locked: false,
    opacity: 1,
    styleKey: 'border',
    properties: {
      borderStyle: 'rounded',
      padding: { top: 1, right: 1, bottom: 1, left: 1 },
    },
  };
}

describe('runtime semantics', () => {
  it('migrates older documents without runtime metadata', () => {
    const doc = createEmptyDocument('Legacy');
    const legacy = {
      ...doc,
      runtime: undefined,
      pages: doc.pages.map((page) => ({ ...page, runtime: undefined })),
    };

    const migrated = deserializeDocument(JSON.stringify(legacy));

    expect(migrated.runtime).toBeDefined();
    expect(migrated.pages[0]?.runtime).toMatchObject({
      exportAsScreen: false,
      desktopBehavior: 'centered-mobile-canvas',
    });
  });

  it('migrates legacy runtime annotations into page regions', () => {
    const doc = createEmptyDocument('Legacy Annotations');
    const page = doc.pages[0]!;
    const legacy: FigMeDocument = {
      ...doc,
      pages: [{
        ...page,
        runtime: { ...page.runtime, screenId: 'search', exportAsScreen: true },
      }],
      runtime: {
        ...doc.runtime,
        bindings: {
          queryValue: { id: 'queryValue', path: 'search.query', fallback: '' },
        },
        interactions: {
          submitSearch: { id: 'submitSearch', action: { kind: 'submitQuery', target: 'search-input' } },
        },
        annotations: {
          search: {
            id: 'search',
            pageId: page.id,
            semanticId: 'search-input',
            rect: { col: 2, row: 2, width: 24, height: 3 },
            export: true,
            role: 'input',
            componentKind: 'text-input',
            bindingSlots: { value: 'queryValue' },
            interactionIds: ['submitSearch'],
          },
        },
      },
    } as FigMeDocument;

    const migrated = deserializeDocument(JSON.stringify(legacy));
    const region = migrated.pages[0]?.regions?.search;

    expect(region).toMatchObject({
      semanticId: 'search-input',
      componentKind: 'text-input',
      shape: { rect: { col: 2, row: 2, width: 24, height: 3 } },
      bindings: [{ slot: 'value', path: 'search.query', fallback: '' }],
      interactions: [{ id: 'submitSearch', action: { kind: 'submitQuery', target: 'search-input' } }],
    });
    expect('annotations' in (migrated.runtime as object)).toBe(false);
  });

  it('migrates legacy layer runtime into regions and strips layer runtime', () => {
    const doc = createEmptyDocument('Legacy Layer Runtime');
    const layer = {
      ...borderLayer('legacy-input', 'Legacy Input', 2),
      runtime: {
        semanticId: 'legacy-input',
        role: 'input',
        componentKind: 'text-input',
        bindingSlots: { value: 'search.query' },
      },
    } as Layer & { runtime: unknown };
    const legacy = addLayer(doc, layer);

    const migrated = deserializeDocument(JSON.stringify(legacy));
    const region = Object.values(migrated.pages[0]?.regions ?? {}).find((candidate) => candidate.semanticId === 'legacy-input');
    const migratedLayer = migrated.pages[0]?.layers['legacy-input'] as Layer & { runtime?: unknown };

    expect(region).toMatchObject({
      semanticId: 'legacy-input',
      componentKind: 'text-input',
      bindings: [{ slot: 'value', path: 'search.query' }],
    });
    expect(migratedLayer.runtime).toBeUndefined();
  });

  it('infers screen annotations and exports a valid design package', () => {
    let doc = createEmptyDocument('Starter Circuit');
    doc = addLayer(doc, borderLayer('summary-panel', 'Summary Panel', 2, 7));
    doc = addLayer(doc, borderLayer('search-shell', 'Search Input', 11, 3));

    const inferred = inferRuntimeSemantics(doc).document;
    const designPackage = buildDesignPackage(inferred, { includeRenderOracle: true });
    const diagnostics = validateRuntimeSemantics(inferred);

    expect(designPackage.schemaVersion).toBe('readme-design-package-v1');
    expect(designPackage.manifest.defaultScreen).toBe('page-1');
    expect(designPackage.components.some((component) => component.kind === 'text-input')).toBe(true);
    expect(designPackage.screens[0]?.nodes.some((node) => node.id === 'search-input')).toBe(true);
    expect(designPackage.renderOracle?.['page-1']?.chars.length).toBeGreaterThan(0);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
  });

  it('reports invalid navigation routes', () => {
    let doc = createEmptyDocument('Bad Route');
    doc = addLayer(doc, borderLayer('reader-button', 'Reader Button', 2, 3));
    const inferred = inferRuntimeSemantics(doc).document;
    const page = inferred.pages[0]!;
    const region = Object.values(page.regions ?? {})[0]!;

    const withBadRoute: FigMeDocument = {
      ...inferred,
      pages: [{
        ...page,
        regions: {
          ...page.regions,
          [region.id]: {
            ...region,
            interactions: [{ id: 'openMissing', action: { kind: 'navigate', route: 'missing' } }],
          },
        },
      }],
    };

    expect(validateRuntimeSemantics(withBadRoute)).toContainEqual(expect.objectContaining({
      code: 'INVALID_NAVIGATION_ROUTE',
    }));
  });

  it('gathers custom color tokens only from selected pages and avoids duplicate diagnostics', () => {
    const base = createEmptyDocument('Scoped Tokens');
    const second = createEmptyDocument('Second');
    const page1 = {
      ...base.pages[0]!,
      id: 'page-1',
      runtime: { ...base.pages[0]!.runtime, screenId: 'screen-1' },
      layers: {
        ...base.pages[0]!.layers,
        'p1-box': { ...borderLayer('p1-box', 'P1', 1), customColors: { color: '#11aa22', bg: '#000000' } },
      },
      layerOrder: [...base.pages[0]!.layerOrder, 'p1-box'],
      regions: {
        'r-toggle': {
          id: 'r-toggle',
          semanticId: 'dark-toggle',
          componentKind: 'toggle' as const,
          shape: { rect: { col: 1, row: 1, width: 8, height: 1 } },
          bindings: [{ slot: 'checked', path: 'ui.dark' }],
        },
        'r-input': {
          id: 'r-input',
          semanticId: 'bad-input',
          componentKind: 'text-input' as const,
          shape: { rect: { col: 1, row: 3, width: 12, height: 3 } },
          bindings: [],
        },
      },
      regionOrder: ['r-toggle', 'r-input'],
    };
    const page2 = {
      ...second.pages[0]!,
      id: 'page-2',
      runtime: { ...second.pages[0]!.runtime, screenId: 'screen-2' },
      layers: {
        ...second.pages[0]!.layers,
        'p2-box': { ...borderLayer('p2-box', 'P2', 1), customColors: { color: '#ff00ee', bg: '#123456' } },
      },
      layerOrder: [...second.pages[0]!.layerOrder, 'p2-box'],
    };
    const doc: FigMeDocument = {
      ...base,
      pages: [page1, page2],
      activePageId: 'page-1',
    };

    const result = buildDesignPackageExport(doc, { selectedPageIds: ['page-1'] });
    const tokenValues = Object.values(result.package.tokens);

    // Page 1 custom color included, Page 2 custom color excluded
    expect(tokenValues.some((t) => t.color === '#11aa22')).toBe(true);
    expect(tokenValues.some((t) => t.color === '#ff00ee')).toBe(false);

    // No duplicate RESERVED_COMPONENT_KIND or TEXT_INPUT_MISSING_VALUE_BINDING diagnostics
    const reservedWarnings = result.diagnostics.filter((d) => d.code === 'RESERVED_COMPONENT_KIND');
    expect(reservedWarnings).toHaveLength(1);
    const inputBindingErrors = result.diagnostics.filter(
      (d) => d.code === 'INPUT_WITHOUT_VALUE_BINDING' || d.code === 'TEXT_INPUT_MISSING_VALUE_BINDING',
    );
    expect(inputBindingErrors).toHaveLength(1);
    expect(inputBindingErrors[0]?.code).toBe('INPUT_WITHOUT_VALUE_BINDING');
  });

});
