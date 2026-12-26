import type { FIGMIIPage, Layer } from '@primitives/document-model/types.ts';
import { flattenLayerOrder, isEffectivelyHidden } from '@primitives/document-model/hierarchy.ts';
import type {
  BorderBoxProperties,
  TextBlockProperties,
  FigletTextProperties,
  EdgePathProperties,
  CanvasProperties,
} from '@primitives/document-model/types.ts';
import type { GridConfig } from '@primitives/grid-engine/types.ts';
import type { StampBuffer } from './types.ts';
import { createBuffer, blitBufferInPlace } from './buffer.ts';
import { getPageCanvasSizeInfo } from '@primitives/document-model/canvasSize.ts';
import {
  stampNodeBox,
  stampModalBox,
  stampSectionFrame,
  stampCustomBorder,
  stampDivider,
  stampHorizontalDivider,
  stampVerticalDivider,
} from './stamps.ts';
import { stampTextBlock } from './stampText.ts';
import { stampFigletText } from './stampFiglet.ts';
import { stampEdge } from './stampEdge.ts';
import { stampCanvas } from './stampCanvas.ts';
import { getFigletFont } from '@primitives/figlet-engine/fonts/index.ts';
import { BUILT_IN_PATTERNS } from '@primitives/pattern-fill/tiles.ts';
import { stampPatternFill } from '@primitives/pattern-fill/stamper.ts';

/**
 * Compose all visible layers on a page into a single StampBuffer.
 * Pure function — no React, no store access.
 */
export function composePageBuffer(page: FIGMIIPage, gridConfig: GridConfig, skipLayerId?: string | null): StampBuffer {
  const { effectiveCols, effectiveRows } = getPageCanvasSizeInfo(page, gridConfig);
  const buffer = createBuffer(effectiveCols, effectiveRows);

  for (const layerId of flattenLayerOrder(page)) {
    const layer: Layer | undefined = page.layers[layerId];
    if (!layer || layer.kind === 'group') continue;
    if (isEffectivelyHidden(page, layerId)) continue;
    if (skipLayerId && layer.id === skipLayerId) continue;

    let layerBuffer: StampBuffer | null = null;

    switch (layer.kind) {
      case 'border-box': {
        const props = layer.properties as BorderBoxProperties;
        const borderStyle = layer.styleKey;
        const bgStyle = props.bgStyleKey ?? 'nodeBg';
        switch (props.borderStyle) {
          case 'rounded':
            layerBuffer = stampNodeBox(layer.rect, borderStyle, bgStyle);
            break;
          case 'double':
            layerBuffer = stampModalBox(layer.rect, borderStyle, bgStyle);
            break;
          case 'section':
            layerBuffer = stampSectionFrame(layer.rect, borderStyle, bgStyle, props.title, props.titleStyleKey);
            break;
          case 'custom':
            layerBuffer = props.borderChars
              ? stampCustomBorder(layer.rect, props.borderChars, borderStyle, bgStyle)
              : stampNodeBox(layer.rect, borderStyle, bgStyle);
            break;
          default:
            layerBuffer = stampNodeBox(layer.rect, borderStyle, bgStyle);
        }

        if (props.fillPattern && layerBuffer.width > 2 && layerBuffer.height > 2) {
          const tile = BUILT_IN_PATTERNS.find((pattern) => pattern.id === props.fillPattern);
          if (tile) {
            const patternBuffer = stampPatternFill(
              {
                tileId: tile.id,
                region: {
                  col: 1,
                  row: 1,
                  width: layerBuffer.width - 2,
                  height: layerBuffer.height - 2,
                },
                offsetCol: 0,
                offsetRow: 0,
              },
              tile,
            );
            if (patternBuffer) {
              blitBufferInPlace(layerBuffer, patternBuffer, 1, 1);
            }
          }
        }
        break;
      }
      case 'divider':
        if (layer.rect.height > layer.rect.width) {
          layerBuffer = stampVerticalDivider(layer.rect.height, layer.styleKey);
        } else if (layer.rect.width >= 2) {
          layerBuffer = stampHorizontalDivider(layer.rect.width, layer.styleKey);
        } else {
          layerBuffer = stampDivider(layer.rect.width, layer.styleKey);
        }
        break;
      case 'text-block': {
        const props = layer.properties as TextBlockProperties;
        layerBuffer = stampTextBlock(props, layer.rect, layer.styleKey);
        break;
      }
      case 'figlet-text': {
        const props = layer.properties as FigletTextProperties;
        const font = getFigletFont(props.fontName);
        if (font) {
          layerBuffer = stampFigletText(props, layer.rect, font);
        }
        break;
      }
      case 'edge-path': {
        const props = layer.properties as EdgePathProperties;
        const sourceLyr = page.layers[props.sourceLayerId];
        const targetLyr = page.layers[props.targetLayerId];
        if (sourceLyr && targetLyr && sourceLyr.rect.width > 0 && sourceLyr.rect.height > 0 && targetLyr.rect.width > 0 && targetLyr.rect.height > 0) {
          layerBuffer = stampEdge(
            sourceLyr.rect,
            targetLyr.rect,
            props.styleKey,
            effectiveCols,
            effectiveRows,
          );
        }
        break;
      }
      case 'canvas': {
        const props = layer.properties as CanvasProperties;
        layerBuffer = stampCanvas(props, layer.rect);
        break;
      }
      case 'image':
        // Image rendering is async — handled separately via cached results
        break;
    }

    if (layerBuffer) {
      // For edge-path, the buffer is already canvas-sized with absolute positions
      if (layer.kind === 'edge-path') {
        blitBufferInPlace(buffer, layerBuffer, 0, 0);
      } else {
        blitBufferInPlace(buffer, layerBuffer, layer.rect.col, layer.rect.row);
      }
    }
  }

  return buffer;
}
