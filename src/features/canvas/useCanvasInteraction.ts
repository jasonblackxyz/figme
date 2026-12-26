import { useCallback, useRef, useEffect } from 'react';
import type { GridConfig, GridPosition } from '@primitives/grid-engine/types.ts';
import { pixelToGrid } from '@primitives/grid-engine/coordinates.ts';
import { useViewportStore } from '@stores/viewportStore.ts';
import { useToolStore } from '@stores/toolStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { getToolHandler } from '@features/tools/toolRegistry.ts';
import { handTool, cancelHandTool } from '@features/tools/handTool.ts';
import { cancelSelectTool } from '@features/tools/selectTool.ts';
import { cancelDrawTool } from '@features/tools/drawTool.ts';
import { cancelDividerTool } from '@features/tools/dividerTool.ts';
import { cancelTextBlockTool } from '@features/tools/textBlockTool.ts';
import { cancelFigletTextTool } from '@features/tools/figletTextTool.ts';
import { cancelRegionPaintTool } from '@features/tools/regionPaintTool.ts';

const INTERACTIVE_SPACE_SELECTOR = [
  'input',
  'textarea',
  'select',
  'button',
  'a',
  'summary',
  '[role="button"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="dialog"]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
].join(',');

function shouldIgnoreGlobalSpace(target: EventTarget | null): boolean {
  const ui = useUiStore.getState();
  if (
    ui.importDialogOpen ||
    ui.exportDialogOpen ||
    ui.clearCanvasDialogOpen ||
    ui.specViewOpen ||
    ui.labelPicker.open ||
    ui.editingLayerId !== null
  ) {
    return true;
  }

  const checkElement = (el: EventTarget | null): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable) return true;
    return Boolean(el.closest(INTERACTIVE_SPACE_SELECTOR));
  };

  return checkElement(target) || checkElement(document.activeElement);
}

function cancelAllActiveTools(): void {
  cancelHandTool();
  cancelSelectTool();
  cancelDrawTool();
  cancelDividerTool();
  cancelTextBlockTool();
  cancelFigletTextTool();
  cancelRegionPaintTool();
  const ui = useUiStore.getState();
  if (ui.isDragging) ui.setIsDragging(false);
  if (ui.dragStartPos !== null) ui.setDragStartPos(null);
  if (ui.marqueeRect !== null) ui.setMarqueeRect(null);
  if (ui.drawingPreview !== null) ui.setDrawingPreview(null);
}

export function clientToGrid(
  clientX: number,
  clientY: number,
  canvasRect: DOMRect,
  panX: number,
  panY: number,
  gridConfig: GridConfig,
): GridPosition {
  const x = clientX - canvasRect.left - panX;
  const y = clientY - canvasRect.top - panY;
  return pixelToGrid({ x, y }, gridConfig);
}

export function useCanvasInteraction(canvasRef: React.RefObject<HTMLDivElement | null>) {
  const spaceHeldRef = useRef(false);
  const isSpaceDraggingRef = useRef(false);
  const activeTool = useToolStore((s) => s.activeTool);

  const cancelInteraction = useCallback(() => {
    isSpaceDraggingRef.current = false;
    cancelAllActiveTools();
  }, []);

  // Reset in-flight drag/pan state whenever the active tool changes
  useEffect(() => {
    cancelInteraction();
  }, [activeTool, cancelInteraction]);

  // Attach native non-passive wheel listener so Ctrl/Cmd+Wheel zooms canvas instead of browser page
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.closest('[data-editing-layer]'))
      ) {
        return;
      }

      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const viewportState = useViewportStore.getState();

      if (event.ctrlKey || event.metaKey) {
        const delta = -event.deltaY * 0.01;
        viewportState.zoomAtPoint(delta, event.clientX, event.clientY, rect);
      } else {
        const newPanX = viewportState.panX - event.deltaX;
        const newPanY = viewportState.panY - event.deltaY;
        viewportState.setPan(newPanX, newPanY);
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [canvasRef]);

  // Track space key for temporary hand tool + reset on window blur
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        if (shouldIgnoreGlobalSpace(e.target)) return;
        e.preventDefault();
        spaceHeldRef.current = true;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
        if (isSpaceDraggingRef.current) {
          isSpaceDraggingRef.current = false;
          cancelHandTool();
        }
      }
    };
    const handleBlur = () => {
      spaceHeldRef.current = false;
      cancelInteraction();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [cancelInteraction]);

  const onPointerDown = useCallback(
    (event: React.PointerEvent) => {
      const el = canvasRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const viewportState = useViewportStore.getState();
      const gridConfig = viewportState.getEffectiveGridConfig();
      const gridPos = clientToGrid(event.clientX, event.clientY, rect, viewportState.panX, viewportState.panY, gridConfig);

      // Space+drag or middle button -> hand tool
      if (spaceHeldRef.current || event.button === 1) {
        isSpaceDraggingRef.current = true;
        handTool.onPointerDown(gridPos, event.nativeEvent);
        try {
          el.setPointerCapture?.(event.pointerId);
        } catch {
          // Synthetic pointer events may not have an active pointerId
        }
        return;
      }

      const tool = useToolStore.getState().activeTool;
      const handler = getToolHandler(tool);
      handler.onPointerDown(gridPos, event.nativeEvent);

      try {
        el.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic pointer events may not have an active pointerId
      }
    },
    [canvasRef],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const el = canvasRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const viewportState = useViewportStore.getState();
      const gridConfig = viewportState.getEffectiveGridConfig();
      const gridPos = clientToGrid(event.clientX, event.clientY, rect, viewportState.panX, viewportState.panY, gridConfig);

      // Update cursor position in viewport store (deduplicated by store)
      viewportState.setCursorGridPos(gridPos);

      if (isSpaceDraggingRef.current) {
        handTool.onPointerMove(gridPos, event.nativeEvent);
        return;
      }

      const tool = useToolStore.getState().activeTool;
      const handler = getToolHandler(tool);
      handler.onPointerMove(gridPos, event.nativeEvent);
    },
    [canvasRef],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent) => {
      const el = canvasRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const viewportState = useViewportStore.getState();
      const gridConfig = viewportState.getEffectiveGridConfig();
      const gridPos = clientToGrid(event.clientX, event.clientY, rect, viewportState.panX, viewportState.panY, gridConfig);

      if (isSpaceDraggingRef.current) {
        isSpaceDraggingRef.current = false;
        handTool.onPointerUp(gridPos, event.nativeEvent);
      } else {
        const tool = useToolStore.getState().activeTool;
        const handler = getToolHandler(tool);
        handler.onPointerUp(gridPos, event.nativeEvent);
      }

      if (el.hasPointerCapture?.(event.pointerId)) {
        el.releasePointerCapture(event.pointerId);
      }
    },
    [canvasRef],
  );

  const onPointerCancel = useCallback(
    (event: React.PointerEvent) => {
      const el = canvasRef.current;
      cancelInteraction();
      if (el?.hasPointerCapture?.(event.pointerId)) {
        el.releasePointerCapture(event.pointerId);
      }
    },
    [canvasRef, cancelInteraction],
  );

  const onLostPointerCapture = useCallback(() => {
    cancelInteraction();
  }, [cancelInteraction]);

  const onDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      const el = canvasRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const viewportState = useViewportStore.getState();
      const gridConfig = viewportState.getEffectiveGridConfig();
      const gridPos = clientToGrid(event.clientX, event.clientY, rect, viewportState.panX, viewportState.panY, gridConfig);

      const tool = useToolStore.getState().activeTool;
      const handler = getToolHandler(tool);
      handler.onDoubleClick?.(gridPos, event.nativeEvent);
    },
    [canvasRef],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onDoubleClick,
  };
}
