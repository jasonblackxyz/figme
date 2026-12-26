import type { StampBuffer } from './types.ts';
import type { TextBlockProperties } from '@primitives/document-model/types.ts';
import type { GridRect } from '@primitives/grid-engine/types.ts';
import type { StyleKey } from '@primitives/style-system/types.ts';
import { createBuffer } from './buffer.ts';
import { computeTextFlow } from '@primitives/text-flow/compute.ts';

/**
 * Stamp a text block into a StampBuffer.
 *
 * Takes text block properties and a grid rect, computes text flow
 * (with word-wrap, alignment, kerning, line-spacing, and markdown parsing),
 * then writes each character into the buffer at the correct position.
 *
 * @param props - Text block properties (content, alignment, kerning, etc.)
 * @param rect - The grid rectangle defining the text block's position and size
 * @param layerStyleKey - Optional layer-level style key override
 * @returns A StampBuffer with the rendered text
 */
export function stampTextBlock(
  props: TextBlockProperties,
  rect: GridRect,
  layerStyleKey?: StyleKey,
): StampBuffer {
  const buffer = createBuffer(rect.width, rect.height);
  const effectiveStyleKey: StyleKey = layerStyleKey ?? props.styleKey ?? 'text';

  if (buffer.width <= 0 || buffer.height <= 0 || props.content.length === 0) {
    return buffer;
  }

  if (props.renderMode === 'literal') {
    return stampLiteralTextBlock(props, rect, effectiveStyleKey);
  }

  // Compute text flow with default padding (0 all around unless we add padding support)
  const flowResult = computeTextFlow({
    content: props.content,
    boundingRect: { col: 0, row: 0, width: buffer.width, height: buffer.height },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    kerning: props.kerning,
    lineSpacing: props.lineSpacing,
    alignment: props.alignment,
    defaultStyleKey: effectiveStyleKey,
    headingStyleKey: props.headingStyleKey,
    boldStyleKey: props.boldStyleKey,
  });

  // Write each flow line's segments into the buffer (codepoint-safe)
  for (const line of flowResult.lines) {
    if (line.row < 0 || line.row >= buffer.height) continue;

    for (const segment of line.segments) {
      const chars = Array.from(segment.text);
      for (let i = 0; i < chars.length; i++) {
        const col = segment.col + i;
        if (col >= 0 && col < buffer.width) {
          const ch = chars[i];
          if (ch !== undefined) {
            buffer.chars[line.row]![col] = ch;
            buffer.styles[line.row]![col] = segment.styleKey;
          }
        }
      }
    }
  }

  return buffer;
}

function stampLiteralTextBlock(
  props: TextBlockProperties,
  rect: GridRect,
  styleKey: StyleKey,
): StampBuffer {
  const buffer = createBuffer(rect.width, rect.height);
  const lines = props.content.split('\n');

  for (let row = 0; row < Math.min(lines.length, buffer.height); row++) {
    const chars = Array.from(lines[row] ?? '');
    for (let col = 0; col < Math.min(chars.length, buffer.width); col++) {
      const ch = chars[col];
      if (ch === undefined) continue;
      buffer.chars[row]![col] = ch;
      buffer.styles[row]![col] = styleKey;
    }
  }

  return buffer;
}
