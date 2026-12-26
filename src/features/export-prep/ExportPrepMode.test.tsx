import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createEmptyDocument, addLayer } from '@primitives/document-model/operations.ts';
import type { BorderBoxProperties } from '@primitives/document-model/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import * as downloadFileMod from '@features/export/downloadFile.ts';
import * as renderToCanvasMod from '@features/export/renderToCanvas.ts';
import { ExportPrepMode } from './ExportPrepMode.tsx';

function setupDocument() {
  const doc = createEmptyDocument('Runtime UI');
  const page = doc.pages[0]!;
  const props: BorderBoxProperties = {
    borderStyle: 'rounded',
    padding: { top: 1, right: 1, bottom: 1, left: 1 },
  };
  const updatedPage = addLayer(page, 'border-box', 'Search Input', { col: 2, row: 3, width: 24, height: 3 }, 'border', props);
  const layerId = updatedPage.layerOrder[updatedPage.layerOrder.length - 1]!;
  const updatedDoc = {
    ...doc,
    pages: doc.pages.map((candidate) => candidate.id === page.id ? updatedPage : candidate),
  };
  useDocumentStore.setState({ document: updatedDoc, undoStack: [], redoStack: [] });
  useUiStore.setState({
    selectedLayerIds: [layerId],
    selectedRegionId: null,
    selectedRuntimeAnnotationId: null,
    exportDialogOpen: true,
  });
}

beforeEach(() => {
  setupDocument();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ExportPrepMode', () => {
  it('runs inference and creates editable regions', () => {
    render(<ExportPrepMode visible onClose={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: /Infer/i }));

    const page = useDocumentStore.getState().document.pages[0]!;
    const regions = Object.values(page.regions ?? {});
    expect(regions.some((region) => region.semanticId === 'search-input')).toBe(true);
    expect(screen.getByText('search-input')).toBeInTheDocument();
  });

  it('creates and deletes a region from the selected layer', () => {
    render(<ExportPrepMode visible onClose={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: /Region/i }));
    expect(Object.keys(useDocumentStore.getState().document.pages[0]?.regions ?? {})).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Delete/i }));
    expect(Object.keys(useDocumentStore.getState().document.pages[0]?.regions ?? {})).toHaveLength(0);
  });

  it('preserves existing interaction actions by id on blur instead of overwriting with custom', () => {
    const doc = useDocumentStore.getState().document;
    const page = doc.pages[0]!;
    useDocumentStore.setState({
      document: {
        ...doc,
        pages: [{
          ...page,
          regions: {
            'search-region': {
              id: 'search-region',
              semanticId: 'search',
              componentKind: 'text-input',
              shape: { rect: { col: 2, row: 2, width: 20, height: 3 } },
              bindings: [{ slot: 'value', path: 'search.query' }],
              interactions: [
                { id: 'submitSearch', action: { kind: 'submitQuery', target: 'search' } },
              ],
            },
          },
          regionOrder: ['search-region'],
        }],
      },
    });
    useUiStore.setState({ selectedRegionId: 'search-region' });

    render(<ExportPrepMode visible onClose={() => undefined} />);

    const input = screen.getByLabelText('Interactions') as HTMLInputElement;
    expect(input.value).toBe('submitSearch');
    fireEvent.change(input, { target: { value: 'submitSearch, extraAction' } });
    fireEvent.blur(input);

    const updated = useDocumentStore.getState().document.pages[0]?.regions?.['search-region'];
    expect(updated?.interactions).toEqual([
      { id: 'submitSearch', action: { kind: 'submitQuery', target: 'search' } },
      { id: 'extraAction', action: { kind: 'custom', target: 'extraAction' } },
    ]);
  });

  it('supports custom desktop behavior, downloads .figmii with sanitized name, and surfaces PNG errors', async () => {
    const doc = useDocumentStore.getState().document;
    useDocumentStore.setState({
      document: { ...doc, name: 'CON/BadName' },
    });
    const dlSpy = vi.spyOn(downloadFileMod, 'downloadFile').mockImplementation(() => {});
    vi.spyOn(renderToCanvasMod, 'renderBufferToCanvas').mockRejectedValue(new Error('Canvas failed'));

    render(<ExportPrepMode visible onClose={() => undefined} />);

    // 'custom' desktop option is present
    expect(screen.getAllByRole('option', { name: 'custom' }).length).toBeGreaterThanOrEqual(1);

    // FIGMII download uses .figmii extension and sanitized filename
    fireEvent.click(screen.getByRole('button', { name: /FIGMII/i }));
    expect(dlSpy).toHaveBeenCalledWith(expect.any(String), 'CON-BadName.figmii', 'application/json');

    // PNG error shows alert
    fireEvent.click(screen.getByRole('button', { name: /PNG/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Canvas failed');
    });
  });
});
