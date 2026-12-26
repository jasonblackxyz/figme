import { useRef } from 'react';
import { GridRenderer } from '@renderer/GridRenderer.tsx';
import { useViewportStore } from '@stores/viewportStore.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useToolStore } from '@stores/toolStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { useComposedBuffer } from '@hooks/useComposedBuffer.ts';
import { useCanvasInteraction } from './useCanvasInteraction.ts';
import { useAutoFit } from '@hooks/useAutoFit.ts';
import { SelectionOverlay } from './SelectionOverlay.tsx';
import { DrawingPreview } from './DrawingPreview.tsx';
import { ArtboardFrame } from './ArtboardFrame.tsx';
import { TextEditor } from '@features/text-editor/TextEditor.tsx';
import { SmartGuides } from '@features/smart-guides/SmartGuides.tsx';
import { RuntimeAnnotationOverlay } from '@features/export-prep/RuntimeAnnotationOverlay.tsx';
import { RegionOverlay } from '@features/region-labeling/RegionOverlay.tsx';
import { CanvasChrome } from '@features/region-labeling/CanvasChrome.tsx';
import { getToolHandler } from '@features/tools/toolRegistry.ts';
import type { FIGMIIPage } from '@primitives/document-model/types.ts';
import type { Palette } from '@primitives/style-system/types.ts';
import styles from './CanvasViewport.module.css';

export function CanvasViewport() {
  const doc = useDocumentStore((s) => s.document);
  const activePage = doc.pages.find((p) => p.id === doc.activePageId) ?? doc.pages[0];

  if (!activePage) {
    return <div className={styles.viewport} data-testid="canvas-viewport" />;
  }

  return <CanvasViewportContent activePage={activePage} palette={doc.palette} />;
}

interface CanvasViewportContentProps {
  activePage: FIGMIIPage;
  palette: Palette;
}

function CanvasViewportContent({ activePage, palette }: CanvasViewportContentProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onDoubleClick,
  } = useCanvasInteraction(canvasRef);
  useAutoFit(canvasRef);

  const panX = useViewportStore((s) => s.panX);
  const panY = useViewportStore((s) => s.panY);
  const gridConfig = useViewportStore((s) => s.getEffectiveGridConfig());
  const zoom = useViewportStore((s) => s.zoom);

  const selectedLayerIds = useUiStore((s) => s.selectedLayerIds);

  const activeTool = useToolStore((s) => s.activeTool);
  const toolHandler = getToolHandler(activeTool);

  const { buffer, colorOverrides } = useComposedBuffer(activePage, gridConfig);

  return (
    <div
      ref={canvasRef}
      className={styles.viewport}
      style={{ cursor: toolHandler.cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={onDoubleClick}
      data-testid="canvas-viewport"
    >
      <div
        className={styles.canvasInner}
        style={{ transform: `translate(${panX}px, ${panY}px)` }}
      >
        <ArtboardFrame
          page={activePage}
          gridConfig={gridConfig}
        />
        <GridRenderer
          buffer={buffer}
          palette={palette}
          gridConfig={gridConfig}
          selectedLayerIds={selectedLayerIds}
          zoom={zoom}
          scrollCol={Math.round(panX / gridConfig.cellWidth)}
          scrollRow={Math.round(panY / gridConfig.cellHeight)}
          colorOverrides={colorOverrides}
        />
      </div>
      <div className={styles.overlay}>
        <SelectionOverlay gridConfig={gridConfig} panX={panX} panY={panY} />
        <RuntimeAnnotationOverlay gridConfig={gridConfig} panX={panX} panY={panY} />
        <RegionOverlay gridConfig={gridConfig} panX={panX} panY={panY} />
        <DrawingPreview />
        <TextEditor />
        <SmartGuides />
      </div>
      <CanvasChrome />
    </div>
  );
}
