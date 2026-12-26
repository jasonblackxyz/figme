import type { StyleKey } from '@primitives/style-system/types.ts';
import type { TextFlowConfig, TextFlowResult, FlowLine, FlowSegment } from './types.ts';
import { parseInlineMarkdown } from './parser.ts';
import type { InlineSegment } from './parser.ts';

export interface ComputeTextFlowStyleOptions {
  defaultStyleKey?: StyleKey;
  headingStyleKey?: StyleKey;
  boldStyleKey?: StyleKey;
}

/**
 * A word token with its style info, used during word-wrap processing.
 */
interface StyledWord {
  text: string;
  styleKey: StyleKey;
}

function clampKerning(kerning: number): 0 | 1 | 2 {
  if (!Number.isFinite(kerning)) return 0;
  const floored = Math.floor(kerning);
  if (floored <= 0) return 0;
  if (floored >= 2) return 2;
  return 1;
}

/**
 * Compute how text flows within a bounded grid region.
 * Handles word-wrapping, kerning, line-spacing, alignment, and overflow detection.
 *
 * - Parses inline markdown (# headings, **bold**)
 * - Word-wraps text within boundingRect minus padding
 * - Applies kerning (0=normal, 1=single space between chars, 2=double space between chars)
 * - Applies lineSpacing (0=single, 1=double)
 * - Applies alignment (left/center/right within available width)
 * - Returns FlowLine[] with each line's segments positioned at correct col
 * - Detects overflow (lines exceeding available height)
 */
export function computeTextFlow(config: TextFlowConfig & ComputeTextFlowStyleOptions): TextFlowResult {
  const { content, boundingRect, padding, lineSpacing, alignment } = config;
  const kerning = clampKerning(config.kerning);

  // Compute integer available dimensions after padding
  const rawAvailWidth = boundingRect.width - padding.left - padding.right;
  const rawAvailHeight = boundingRect.height - padding.top - padding.bottom;
  const availWidth = Number.isFinite(rawAvailWidth) ? Math.floor(rawAvailWidth) : 0;
  const availHeight = Number.isFinite(rawAvailHeight) ? Math.floor(rawAvailHeight) : 0;

  if (availWidth < 1 || availHeight < 1 || content.length === 0) {
    return { lines: [], totalRows: 0, overflow: false, overflowLineCount: 0 };
  }

  // Parse markdown using caller-provided or default style keys
  const defaultStyleKey: StyleKey = config.defaultStyleKey ?? 'text';
  const headingStyleKey: StyleKey = config.headingStyleKey ?? 'modalHeading';
  const boldStyleKey: StyleKey = config.boldStyleKey ?? 'textBold';

  // Split content by newlines first to handle hard line breaks
  const contentLines = content.split('\n');

  // Process each line through markdown parsing and word-wrapping
  const allWrappedLines: StyledWord[][] = [];

  for (const line of contentLines) {
    const segments = parseInlineMarkdown(line, defaultStyleKey, headingStyleKey, boldStyleKey);

    if (segments.length === 0) {
      // Empty line
      allWrappedLines.push([]);
      continue;
    }

    // Break segments into words while preserving style
    const words = segmentsToWords(segments);

    // Word-wrap
    const wrapped = wordWrap(words, availWidth, kerning);
    for (const wl of wrapped) {
      allWrappedLines.push(wl);
    }
  }

  // Apply line spacing
  const rowIncrement = lineSpacing === 1 ? 2 : 1;

  // Build FlowLine results
  const flowLines: FlowLine[] = [];
  let currentRow = padding.top;

  for (const wrappedLine of allWrappedLines) {
    if (currentRow >= padding.top + availHeight) {
      break;
    }

    const lineSegments = layoutLine(
      wrappedLine,
      padding.left,
      availWidth,
      alignment,
      kerning,
    );

    flowLines.push({
      row: currentRow,
      segments: lineSegments,
    });

    currentRow += rowIncrement;
  }

  // Compute overflow
  const totalLogicalLines = allWrappedLines.length;
  const totalRowsNeeded = totalLogicalLines > 0
    ? (totalLogicalLines - 1) * rowIncrement + 1
    : 0;
  const fitsLines = Math.floor((availHeight - 1) / rowIncrement) + 1;
  const overflow = totalLogicalLines > fitsLines;
  const overflowLineCount = overflow ? totalLogicalLines - fitsLines : 0;

  return {
    lines: flowLines,
    totalRows: totalRowsNeeded,
    overflow,
    overflowLineCount,
  };
}

/**
 * Convert InlineSegments into an array of StyledWords.
 * Splits on spaces; each word carries its segment's styleKey.
 */
function segmentsToWords(segments: InlineSegment[]): StyledWord[] {
  const words: StyledWord[] = [];

  for (const seg of segments) {
    const parts = seg.text.split(/( +)/);
    for (const part of parts) {
      if (part.length > 0) {
        words.push({ text: part, styleKey: seg.styleKey });
      }
    }
  }

  return words;
}

/**
 * Compute the display width of a word given a kerning level (codepoint-safe).
 * Kerning 0 = normal (no extra spacing), 1 = one space between chars, 2 = two spaces between chars.
 */
function charCount(text: string): number {
  return Array.from(text).length;
}

function wordDisplayWidth(text: string, kerning: 0 | 1 | 2): number {
  const len = charCount(text);
  if (len === 0) return 0;
  if (kerning === 0) return len;
  // kerning N: each char is 1 wide, plus N spaces between each pair
  return len + (len - 1) * kerning;
}

function maxCharsThatFit(availWidth: number, kerning: 0 | 1 | 2): number {
  const width = Math.floor(availWidth);
  if (width <= 0) return 0;
  if (kerning === 0) return width;
  // Inverse of: width = chars + (chars - 1) * kerning = chars * (1 + kerning) - kerning
  return Math.floor((width + kerning) / (1 + kerning));
}

function trimTrailingSpaceWords(words: StyledWord[]): StyledWord[] {
  let end = words.length;
  while (end > 0 && words[end - 1]!.text.trim().length === 0) {
    end--;
  }
  return end === words.length ? words : words.slice(0, end);
}

/**
 * Word-wrap an array of styled words to fit within availWidth.
 * Returns an array of lines, where each line is an array of StyledWords.
 */
function wordWrap(
  words: StyledWord[],
  availWidth: number,
  kerning: 0 | 1 | 2,
): StyledWord[][] {
  if (words.length === 0) {
    return [[]];
  }

  const safeWidth = Math.max(1, Math.floor(availWidth));
  const lines: StyledWord[][] = [];
  let currentLine: StyledWord[] = [];
  let currentWidth = 0;

  for (const word of words) {
    const isSpace = word.text.trim().length === 0;

    if (isSpace) {
      const wWidth = wordDisplayWidth(word.text, kerning);
      // Spaces: add if they fit, otherwise skip at line start
      if (currentLine.length > 0 && currentWidth + wWidth <= safeWidth) {
        currentLine.push(word);
        currentWidth += wWidth;
      }
      continue;
    }

    let remainingChars = Array.from(word.text);
    while (remainingChars.length > 0) {
      const remainingText = remainingChars.join('');
      const remainingWidth = wordDisplayWidth(remainingText, kerning);
      const availableWidth = currentLine.length === 0 ? safeWidth : safeWidth - currentWidth;

      if (remainingWidth <= availableWidth) {
        currentLine.push({ text: remainingText, styleKey: word.styleKey });
        currentWidth += remainingWidth;
        break;
      }

      if (currentLine.length > 0 && remainingWidth <= safeWidth) {
        lines.push(trimTrailingSpaceWords(currentLine));
        currentLine = [];
        currentWidth = 0;
        continue;
      }

      const rawCharsThatFit = maxCharsThatFit(availableWidth, kerning);
      if (rawCharsThatFit <= 0 && currentLine.length > 0) {
        lines.push(trimTrailingSpaceWords(currentLine));
        currentLine = [];
        currentWidth = 0;
        continue;
      }

      const charsThatFit = Math.max(1, rawCharsThatFit);
      const chunkText = remainingChars.slice(0, charsThatFit).join('');
      currentLine.push({ text: chunkText, styleKey: word.styleKey });
      currentWidth += wordDisplayWidth(chunkText, kerning);
      remainingChars = remainingChars.slice(charsThatFit);

      if (remainingChars.length > 0) {
        lines.push(trimTrailingSpaceWords(currentLine));
        currentLine = [];
        currentWidth = 0;
      }
    }
  }

  // Flush last line
  if (currentLine.length > 0) {
    lines.push(trimTrailingSpaceWords(currentLine));
  } else if (lines.length === 0) {
    lines.push([]);
  }

  return lines;
}

/**
 * Layout a single wrapped line into positioned FlowSegments.
 * Applies alignment within the available width.
 */
function layoutLine(
  rawWords: StyledWord[],
  leftPadding: number,
  availWidth: number,
  alignment: 'left' | 'center' | 'right',
  kerning: 0 | 1 | 2,
): FlowSegment[] {
  const words = trimTrailingSpaceWords(rawWords);
  if (words.length === 0) return [];

  // Build the full text of the line from words, compute total width
  const segments: FlowSegment[] = [];
  let totalWidth = 0;

  // Measure total line width
  for (const word of words) {
    totalWidth += wordDisplayWidth(word.text, kerning);
  }

  // Compute alignment offset
  let startCol = leftPadding;
  if (alignment === 'center') {
    startCol += Math.max(0, Math.floor((availWidth - totalWidth) / 2));
  } else if (alignment === 'right') {
    startCol += Math.max(0, availWidth - totalWidth);
  }

  // Place each word as a segment (codepoint-safe)
  let col = startCol;
  for (const word of words) {
    if (kerning > 0) {
      const spacer = ' '.repeat(kerning);
      const spacedText = Array.from(word.text).join(spacer);
      segments.push({
        text: spacedText,
        styleKey: word.styleKey,
        col,
      });
      col += wordDisplayWidth(word.text, kerning);
    } else {
      segments.push({
        text: word.text,
        styleKey: word.styleKey,
        col,
      });
      col += charCount(word.text);
    }
  }

  return segments;
}
