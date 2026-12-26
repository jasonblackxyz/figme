import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { useDocumentStore } from '../documentStore.ts'
import { useUiStore } from '../uiStore.ts'
import { addLayer, createEmptyDocument } from '@primitives/document-model/operations.ts'
import type { SemanticRegion } from '@primitives/document-model/types.ts'
import * as persistenceDb from '@features/file-io/persistenceDb.ts'
import { AppErrorBoundary } from '@renderer/AppErrorBoundary.tsx'

describe('documentStore', () => {
  beforeEach(() => {
    // Fully reset store state between tests
    useDocumentStore.setState({
      document: createEmptyDocument(),
      undoStack: [],
      redoStack: [],
      persistenceStatus: 'hydrating',
      isDirty: false,
      mutationVersion: 0,
    })
    useUiStore.setState({
      selectedLayerIds: [],
      selectedRegionId: null,
      selectedRuntimeAnnotationId: null,
      editingLayerId: null,
      hoveredLayerId: null,
      persistenceWarning: null,
    })
  })

  it('initializes with an empty document', () => {
    const { document } = useDocumentStore.getState()
    expect(document.name).toBe('Untitled')
    expect(document.pages).toHaveLength(1)
  })

  it('setDocument replaces the document', () => {
    const { setDocument, document } = useDocumentStore.getState()
    const newDoc = { ...document, name: 'Updated' }
    setDocument(newDoc)
    expect(useDocumentStore.getState().document.name).toBe('Updated')
  })

  it('undo/redo cycle works', () => {
    const store = useDocumentStore.getState()
    const original = store.document

    // Push undo checkpoint, then modify
    store.pushUndo()
    store.setDocument({ ...original, name: 'Version 2' })

    expect(useDocumentStore.getState().document.name).toBe('Version 2')

    // Undo
    useDocumentStore.getState().undo()
    expect(useDocumentStore.getState().document.name).toBe('Untitled')

    // Redo
    useDocumentStore.getState().redo()
    expect(useDocumentStore.getState().document.name).toBe('Version 2')
  })

  it('undo with empty stack does nothing', () => {
    const { document, undo } = useDocumentStore.getState()
    undo()
    expect(useDocumentStore.getState().document.name).toBe(document.name)
  })

  it('redo with empty stack does nothing', () => {
    const { document, redo } = useDocumentStore.getState()
    redo()
    expect(useDocumentStore.getState().document.name).toBe(document.name)
  })

  it('pushUndo clears redo stack', () => {
    const store = useDocumentStore.getState()
    const original = store.document

    // Create a redo entry
    store.pushUndo()
    store.setDocument({ ...original, name: 'V2' })
    store.pushUndo()
    store.setDocument({ ...original, name: 'V3' })
    useDocumentStore.getState().undo()
    expect(useDocumentStore.getState().redoStack).toHaveLength(1)

    // New pushUndo should clear redo
    useDocumentStore.getState().pushUndo()
    expect(useDocumentStore.getState().redoStack).toHaveLength(0)
  })

  it('undo stack limited to 50 entries', () => {
    const store = useDocumentStore.getState()
    for (let i = 0; i < 60; i++) {
      store.pushUndo()
      store.setDocument({ ...store.document, name: `V${i}` })
    }
    expect(useDocumentStore.getState().undoStack.length).toBeLessThanOrEqual(50)
  })

  it('appends imported documents as a single undoable action', () => {
    const store = useDocumentStore.getState()
    const imported = createEmptyDocument('Imported')
    const importedPage = {
      ...imported.pages[0]!,
      id: 'imported-page',
      name: 'Imported Page',
    }

    store.appendImportedDocuments([{
      ...imported,
      pages: [importedPage],
      activePageId: importedPage.id,
    }])

    expect(useDocumentStore.getState().document.pages).toHaveLength(2)
    expect(useDocumentStore.getState().undoStack).toHaveLength(1)

    useDocumentStore.getState().undo()
    expect(useDocumentStore.getState().document.pages).toHaveLength(1)
  })

  it('adds, updates, removes, and redoes regions through the undo stack', () => {
    const region: SemanticRegion = {
      id: 'region-submit',
      componentKind: 'button',
      semanticId: 'submit',
      shape: { rect: { col: 4, row: 5, width: 12, height: 3 } },
      interactions: [{ id: 'submitQuery', action: { kind: 'submitQuery', target: 'search' } }],
    }

    const store = useDocumentStore.getState()
    store.addRegion(region)
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]).toEqual(region)
    expect(useDocumentStore.getState().undoStack).toHaveLength(1)

    useDocumentStore.getState().updateRegion(region.id, { componentKind: 'link', semanticId: 'submit-link' })
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]?.componentKind).toBe('link')
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]?.interactions).toEqual(region.interactions)

    useDocumentStore.getState().updateRegionShape(region.id, {
      rect: { col: 6, row: 7, width: 10, height: 2 },
      exclude: [{ col: 7, row: 7 }],
    })
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]?.shape.exclude).toEqual([{ col: 7, row: 7 }])

    useDocumentStore.getState().removeRegion(region.id)
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]).toBeUndefined()

    useDocumentStore.getState().undo()
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]?.shape.exclude).toEqual([{ col: 7, row: 7 }])

    useDocumentStore.getState().redo()
    expect(useDocumentStore.getState().document.pages[0]!.regions?.[region.id]).toBeUndefined()
  })

  it('updates page and document runtime metadata with undo', () => {
    const store = useDocumentStore.getState()

    store.updateActivePageRuntime({ screenId: 'search', desktopBehavior: 'centered-mobile-canvas' })
    expect(useDocumentStore.getState().document.pages[0]!.runtime).toMatchObject({
      exportAsScreen: false,
      screenId: 'search',
      desktopBehavior: 'centered-mobile-canvas',
    })

    useDocumentStore.getState().updateDocumentRuntime({
      designFamily: 'starter-circuit',
      packageVersion: 'readme-design-package-v1',
    })
    expect(useDocumentStore.getState().document.runtime?.manifest).toMatchObject({
      family: 'starter-circuit',
      version: 'readme-design-package-v1',
    })

    useDocumentStore.getState().undo()
    expect(useDocumentStore.getState().document.runtime?.manifest?.family).toBeUndefined()
    expect(useDocumentStore.getState().document.pages[0]!.runtime?.screenId).toBe('search')
  })

  it('reconciles stale uiStore selection/editing/hovered IDs when document changes', () => {
    const base = createEmptyDocument('Reconcile')
    const pageWithLayer = addLayer(
      base.pages[0]!,
      'text-block',
      'Headline',
      { col: 1, row: 1, width: 10, height: 1 },
      'text',
      { content: 'Hi', fontFamily: 'mono', kerning: 0, lineSpacing: 0, alignment: 'left', styleKey: 'text' },
    )
    const layerId = pageWithLayer.layerOrder[pageWithLayer.layerOrder.length - 1]!
    const docWithLayer = { ...base, pages: [pageWithLayer], activePageId: pageWithLayer.id }

    useDocumentStore.getState().pushUndo()
    useDocumentStore.getState().setDocument(docWithLayer)
    useDocumentStore.getState().addRegion({
      id: 'region-1',
      componentKind: 'frame',
      shape: { rect: { col: 0, row: 0, width: 5, height: 2 } },
    })

    useUiStore.setState({
      selectedLayerIds: [layerId],
      selectedRegionId: 'region-1',
      selectedRuntimeAnnotationId: 'region-1',
      editingLayerId: layerId,
      hoveredLayerId: layerId,
    })

    // Undo removing region clears selectedRegionId
    useDocumentStore.getState().undo()
    expect(useUiStore.getState().selectedRegionId).toBeNull()
    expect(useUiStore.getState().editingLayerId).toBe(layerId)

    // Undo removing layer clears editingLayerId, hoveredLayerId, selectedLayerIds
    useDocumentStore.getState().undo()
    expect(useUiStore.getState().selectedLayerIds).toEqual([])
    expect(useUiStore.getState().editingLayerId).toBeNull()
    expect(useUiStore.getState().hoveredLayerId).toBeNull()
  })

  it('clears bare-canvas cellColorOverrides and regions even when no non-background layers exist', () => {
    useDocumentStore.getState().setPageCellOverride(2, 3, '#ff0000')
    useDocumentStore.getState().addRegion({
      id: 'bare-region',
      componentKind: 'button',
      shape: { rect: { col: 1, row: 1, width: 6, height: 2 } },
    })
    useUiStore.getState().setSelectedRegion('bare-region')

    useDocumentStore.getState().clearActivePage()

    const page = useDocumentStore.getState().document.pages[0]!
    expect(page.cellColorOverrides).toBeUndefined()
    expect(page.regions).toEqual({})
    expect(page.regionOrder).toEqual([])
    expect(useUiStore.getState().selectedRegionId).toBeNull()
  })

  it('aborts hydration overwrite if user mutated document before persistence load resolves', async () => {
    let resolveLoad!: (doc: ReturnType<typeof createEmptyDocument> | null) => void
    const deferredLoad = new Promise<ReturnType<typeof createEmptyDocument> | null>((resolve) => {
      resolveLoad = resolve
    })
    const loadSpy = vi.spyOn(persistenceDb, 'loadPersistedDocument').mockImplementation(
      () => deferredLoad,
    )

    const hydrationPromise = useDocumentStore.getState().initializeFromPersistence('race-tab')
    await Promise.resolve()

    // User edits before IndexedDB finishes loading
    const userDoc = createEmptyDocument('User Fresh Edit')
    useDocumentStore.getState().setDocument(userDoc)

    // Delayed persistence load finishes with an older saved document
    resolveLoad(createEmptyDocument('Stale Persisted Doc'))
    await hydrationPromise

    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(useDocumentStore.getState().document.name).toBe('User Fresh Edit')
    expect(useDocumentStore.getState().persistenceStatus).toBe('ready')
    expect(useDocumentStore.getState().isDirty).toBe(true)

    loadSpy.mockRestore()
  })
})

describe('AppErrorBoundary recovery UI', () => {
  it('supports Undo Last Action and Reset Canvas & Clear Tab Save recovery', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const clearDbSpy = vi.spyOn(persistenceDb, 'clearTabFromDB').mockResolvedValue()
    const clearLsSpy = vi.spyOn(persistenceDb, 'clearTabFromLocalStorage').mockImplementation(() => {})

    const goodDoc = createEmptyDocument('Good')
    const badDoc = createEmptyDocument('Crash Trigger')
    useDocumentStore.setState({
      document: badDoc,
      undoStack: [goodDoc],
      redoStack: [],
      persistenceStatus: 'ready',
      isDirty: true,
      mutationVersion: 1,
    })

    function CrashWhenBad() {
      const name = useDocumentStore((s) => s.document.name)
      if (name === 'Crash Trigger') {
        throw new Error('Synthetic render crash')
      }
      return createElement('div', { 'data-testid': 'recovered' }, name)
    }

    render(createElement(AppErrorBoundary, null, createElement(CrashWhenBad)))

    expect(screen.getByText('[FIGMII] Render Error')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo Last Action' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download Document JSON Backup' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset Canvas & Clear Tab Save' })).toBeInTheDocument()

    // Clicking Undo Last Action restores goodDoc and recovers cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Action' }))
    expect(screen.getByTestId('recovered')).toHaveTextContent('Good')

    // Trigger crash again and test Reset Canvas & Clear Tab Save
    useDocumentStore.setState({ document: badDoc, undoStack: [] })
    await waitFor(() => {
      expect(screen.getByText('[FIGMII] Render Error')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Undo Last Action' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reset Canvas & Clear Tab Save' }))
    await waitFor(() => {
      expect(screen.getByTestId('recovered')).toHaveTextContent('Untitled')
    })
    expect(clearLsSpy).toHaveBeenCalled()
    expect(clearDbSpy).toHaveBeenCalled()

    clearLsSpy.mockRestore()
    clearDbSpy.mockRestore()
    logSpy.mockRestore()
    errSpy.mockRestore()
  })
})
