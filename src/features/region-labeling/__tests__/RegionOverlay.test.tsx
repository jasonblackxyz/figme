import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { RegionOverlay } from '@features/region-labeling/RegionOverlay.tsx';
import { regionColorForKind } from '@features/region-labeling/regionColors.ts';
import { RUNTIME_COMPONENT_KINDS } from '@primitives/document-model/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { useToolStore } from '@stores/toolStore.ts';
import { createEmptyDocument, addRegion } from '@primitives/document-model/operations.ts';

const gridConfig = { cellWidth: 10, cellHeight: 18 } as const;

function setupDocWithRegions() {
  const doc = createEmptyDocument('Test');
  const pageId = doc.activePageId;
  let page = doc.pages.find((p) => p.id === pageId)!;
  page = addRegion(page, {
    id: 'r1',
    componentKind: 'frame',
    semanticId: 'header',
    role: 'header',
    shape: { rect: { col: 0, row: 0, width: 10, height: 3 } },
  });
  page = addRegion(page, {
    id: 'r2',
    componentKind: 'button',
    semanticId: 'submit',
    shape: { rect: { col: 5, row: 1, width: 3, height: 1 } },
    z: 2,
  });
  const updatedDoc = {
    ...doc,
    pages: doc.pages.map((p) => (p.id === pageId ? page : p)),
  };
  useDocumentStore.setState({ document: updatedDoc });
  return updatedDoc;
}

beforeEach(() => {
  useDocumentStore.setState({
    document: createEmptyDocument('Test'),
    undoStack: [],
    redoStack: [],
  });
  useUiStore.setState({
    selectedLayerIds: [],
    selectedRegionId: null,
    canvasSelectionMode: 'layers',
    regionOverlayVisible: true,
    regionOverlayFilters: { componentKinds: [], roles: [] },
    regionDraftCells: new Set(),
    regionDraftTargetId: null,
  });
  useToolStore.setState({ activeTool: 'select' });
});

describe('RegionOverlay', () => {
  it('renders a button per region with kind + semanticId label', () => {
    setupDocWithRegions();
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    expect(screen.getByLabelText(/Region header · frame/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Region submit · button/)).toBeInTheDocument();
  });

  it('filters visible regions by component kind', () => {
    setupDocWithRegions();
    useUiStore.setState({ regionOverlayFilters: { componentKinds: ['button'], roles: [] } });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    expect(screen.queryByLabelText(/Region header · frame/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Region submit · button/)).toBeInTheDocument();
  });

  it('filters visible regions by explicit role', () => {
    setupDocWithRegions();
    useUiStore.setState({ regionOverlayFilters: { componentKinds: [], roles: ['header'] } });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    expect(screen.getByLabelText(/Region header · frame/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Region submit · button/)).not.toBeInTheDocument();
  });

  it('filters visible regions by default role inferred from component kind', () => {
    setupDocWithRegions();
    useUiStore.setState({ regionOverlayFilters: { componentKinds: [], roles: ['button'] } });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    expect(screen.queryByLabelText(/Region header · frame/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Region submit · button/)).toBeInTheDocument();
  });

  it('regions are not clickable when not in regions mode and not in paint tool', () => {
    setupDocWithRegions();
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    const button = screen.getByLabelText(/Region header · frame/);
    fireEvent.click(button);
    expect(useUiStore.getState().selectedRegionId).toBeNull();
  });

  it('clicking a region selects it in regions mode', () => {
    setupDocWithRegions();
    useUiStore.setState({ canvasSelectionMode: 'regions' });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    fireEvent.click(screen.getByLabelText(/Region submit · button/));
    expect(useUiStore.getState().selectedRegionId).toBe('r2');
  });

  it('renders draft cells when paint tool is active', () => {
    useToolStore.setState({ activeTool: 'region-paint' });
    useUiStore.setState({
      regionDraftCells: new Set(['2,2', '2,3']),
      regionDraftTargetId: null,
    });
    const { container } = render(
      <RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />,
    );
    const drafts = container.querySelectorAll('[data-region-draft-cell="true"]');
    expect(drafts).toHaveLength(2);
  });

  it('hides regions when overlay toggle is off and paint tool inactive', () => {
    setupDocWithRegions();
    useUiStore.setState({ regionOverlayVisible: false });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    expect(screen.queryByLabelText(/Region header/)).not.toBeInTheDocument();
  });

  it('disables pointer events on existing regions during region-paint mode', () => {
    setupDocWithRegions();
    useToolStore.setState({ activeTool: 'region-paint' });
    useUiStore.setState({ canvasSelectionMode: 'regions' });
    render(<RegionOverlay gridConfig={gridConfig as never} panX={0} panY={0} />);
    const button = screen.getByLabelText(/Region header · frame/) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.style.pointerEvents).toBe('none');
  });

  it('uses >= 4.5:1 WCAG contrast against white text for every region color badge', () => {
    const channelLuminance = (hexByte: number) => {
      const s = hexByte / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const contrastWithWhite = (hex: string) => {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const lum = 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
      return 1.05 / (lum + 0.05);
    };

    for (const kind of RUNTIME_COMPONENT_KINDS) {
      const color = regionColorForKind(kind);
      expect(contrastWithWhite(color), `${kind} (${color})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
