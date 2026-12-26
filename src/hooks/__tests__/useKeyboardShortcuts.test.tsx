import { render, fireEvent } from '@testing-library/react';
import { useKeyboardShortcuts } from '@hooks/useKeyboardShortcuts.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useToolStore } from '@stores/toolStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';

function KeyboardShortcutsHarness() {
  useKeyboardShortcuts();
  return <button type="button">Keyboard host</button>;
}

describe('useKeyboardShortcuts', () => {
  beforeEach(() => {
    const base = createEmptyDocument('Shortcut Test');
    const page = base.pages[0]!;
    const doc: FIGMIIDocument = {
      ...base,
      pages: [{
        ...page,
        layers: {
          layer1: {
            id: 'layer1',
            kind: 'divider',
            name: 'Divider',
            rect: { col: 0, row: 0, width: 4, height: 1 },
            visible: true,
            locked: false,
            opacity: 1,
            styleKey: 'border',
            properties: {},
          },
        },
        layerOrder: ['layer1'],
      }],
      activePageId: page.id,
    };

    useDocumentStore.setState({
      document: doc,
      undoStack: [],
      redoStack: [],
    });
    useToolStore.setState({ activeTool: 'select' });
    useUiStore.setState({
      interfaceMode: 'ai',
      selectedLayerIds: ['layer1'],
      importDialogOpen: false,
      exportDialogOpen: false,
      specViewOpen: false,
      editingLayerId: null,
    });
  });

  it('keeps AI-mode-only blocked shortcuts on select', () => {
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'p' });

    expect(useToolStore.getState().activeTool).toBe('select');
  });

  it('allows the draw shortcut after switching to Human mode', () => {
    useUiStore.setState({ interfaceMode: 'human' });
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'p' });

    expect(useToolStore.getState().activeTool).toBe('draw');
  });

  it('toggles interface mode with Ctrl+Shift+M', () => {
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'M', ctrlKey: true, shiftKey: true });

    expect(useUiStore.getState().interfaceMode).toBe('human');
  });

  it('suppresses editor shortcuts while the export dialog is open', () => {
    useUiStore.setState({ exportDialogOpen: true });
    const { getByText } = render(<KeyboardShortcutsHarness />);
    getByText('Keyboard host').focus();

    fireEvent.keyDown(window, { key: 'b' });
    fireEvent.keyDown(window, { key: 'Delete' });

    expect(useToolStore.getState().activeTool).toBe('select');
    expect(useDocumentStore.getState().document.pages[0]!.layers.layer1).toBeDefined();
  });

  it('still lets Ctrl+Shift+E close the export dialog', () => {
    useUiStore.setState({ exportDialogOpen: true });
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'E', ctrlKey: true, shiftKey: true });

    expect(useUiStore.getState().exportDialogOpen).toBe(false);
  });

  it('toggles the import dialog with Ctrl+O and lets Ctrl+O close it again', () => {
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    expect(useUiStore.getState().importDialogOpen).toBe(true);

    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    expect(useUiStore.getState().importDialogOpen).toBe(false);
  });

  it('Escape on an open LabelPicker closes it AND clears the in-flight draft', () => {
    useUiStore.setState({
      labelPicker: {
        open: true,
        rect: { col: 0, row: 0, width: 2, height: 2 },
        exclude: [],
        editingRegionId: null,
      },
      regionDraftCells: new Set(['0,0', '0,1']),
      regionDraftTargetId: null,
    });
    render(<KeyboardShortcutsHarness />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useUiStore.getState().labelPicker.open).toBe(false);
    expect(useUiStore.getState().regionDraftCells.size).toBe(0);
    expect(useUiStore.getState().regionDraftTargetId).toBeNull();
  });

  it('supports uppercase Z for Cmd/Ctrl+Shift+Z redo and macOS Alt+BracketRight z-order via e.code', () => {
    const initialDoc = useDocumentStore.getState().document;
    const page = initialDoc.pages[0]!;
    const layer2 = {
      ...page.layers.layer1!,
      id: 'layer2',
      name: 'Divider 2',
    };
    const twoLayerDoc: FIGMIIDocument = {
      ...initialDoc,
      pages: [{
        ...page,
        layers: { ...page.layers, layer2 },
        layerOrder: ['layer1', 'layer2'],
      }],
    };
    useDocumentStore.setState({
      document: twoLayerDoc,
      undoStack: [initialDoc],
      redoStack: [],
    });
    useUiStore.setState({ selectedLayerIds: ['layer1'] });

    render(<KeyboardShortcutsHarness />);

    // Undo with CapsLock uppercase Z
    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true });
    expect(useDocumentStore.getState().document.pages[0]!.layerOrder).toEqual(['layer1']);

    // Redo with Ctrl+Shift+Z (uppercase Z)
    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(useDocumentStore.getState().document.pages[0]!.layerOrder).toEqual(['layer1', 'layer2']);

    // macOS Option+] emits non-bracket e.key with code='BracketRight'
    fireEvent.keyDown(window, { key: '‘', code: 'BracketRight', metaKey: true, altKey: true });
    expect(useDocumentStore.getState().document.pages[0]!.layerOrder).toEqual(['layer2', 'layer1']);
  });

  it('ignores single-key tool shortcuts with Shift/Alt, blocks when clearCanvas/specView/contentEditable active, and protects locked layers on Delete', () => {
    useUiStore.setState({ interfaceMode: 'human' });
    render(<KeyboardShortcutsHarness />);

    // Shift+P and Alt+P must not switch tool
    fireEvent.keyDown(window, { key: 'P', shiftKey: true });
    fireEvent.keyDown(window, { key: 'p', altKey: true });
    expect(useToolStore.getState().activeTool).toBe('select');

    // ClearCanvas modal blocks canvas shortcuts
    useUiStore.setState({ clearCanvasDialogOpen: true });
    fireEvent.keyDown(window, { key: 'p' });
    expect(useToolStore.getState().activeTool).toBe('select');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().clearCanvasDialogOpen).toBe(false);

    // SpecView modal blocks canvas shortcuts
    useUiStore.setState({ specViewOpen: true });
    fireEvent.keyDown(window, { key: 'p' });
    expect(useToolStore.getState().activeTool).toBe('select');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().specViewOpen).toBe(false);

    // Locked layer cannot be deleted via Delete
    const doc = useDocumentStore.getState().document;
    const page = doc.pages[0]!;
    useDocumentStore.setState({
      document: {
        ...doc,
        pages: [{
          ...page,
          layers: {
            ...page.layers,
            layer1: { ...page.layers.layer1!, locked: true },
          },
        }],
      },
      undoStack: [],
    });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(useDocumentStore.getState().document.pages[0]!.layers.layer1).toBeDefined();
    expect(useDocumentStore.getState().undoStack).toHaveLength(0);
  });
});
