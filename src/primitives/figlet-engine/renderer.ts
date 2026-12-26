import type { FigletFont, FigletRenderResult } from './types.ts';

/**
 * Render a text string using a FIGlet font.
 *
 * Simple concatenation (no smushing for v1):
 * - For each input char, look up character definition
 * - Concatenate side by side (each char occupies its width for each height line)
 * - Strip trailing spaces from each line, compute max width
 * - Return FigletRenderResult with lines, width, height
 */
export function renderFiglet(
  text: string,
  font: FigletFont,
): FigletRenderResult {
  if (text.length === 0) {
    return { lines: [], width: 0, height: 0 };
  }

  const fontHeight = Math.max(1, font.height);
  const inputLines = text.replace(/\r\n?/g, '\n').split('\n');
  const allOutputLines: string[] = [];
  let maxWidth = 0;

  for (const inputLine of inputLines) {
    // Initialize output lines for this input line
    const outputLines: string[] = [];
    for (let h = 0; h < fontHeight; h++) {
      outputLines.push('');
    }

    // For each input character (codepoint-safe), look up its FIGlet representation and append.
    const chars = Array.from(inputLine);
    for (const ch of chars) {
      const charCode = ch.codePointAt(0);
      const charDef = charCode !== undefined && Object.hasOwn(font.characters, charCode)
        ? font.characters[charCode]
        : undefined;

      if (charDef && charDef[0]) {
        const charLines = charDef[0];
        // Find the max width across all lines of this character
        let charWidth = 0;
        for (let h = 0; h < fontHeight; h++) {
          const len = Array.from(charLines[h] ?? '').length;
          if (len > charWidth) charWidth = len;
        }
        // Append each line, padded to charWidth
        for (let h = 0; h < fontHeight; h++) {
          const line = charLines[h] ?? '';
          const padNeeded = Math.max(0, charWidth - Array.from(line).length);
          outputLines[h] += line + ' '.repeat(padNeeded);
        }
      } else {
        // Fallback: render the literal character for missing definitions
        for (let h = 0; h < fontHeight; h++) {
          if (h === 0) {
            outputLines[h] += ch;
          } else {
            outputLines[h] += ' ';
          }
        }
      }
    }

    // Strip trailing spaces from each line and compute max width
    for (let h = 0; h < fontHeight; h++) {
      const stripped = trimRight(outputLines[h] ?? '');
      allOutputLines.push(stripped);
      const width = Array.from(stripped).length;
      if (width > maxWidth) {
        maxWidth = width;
      }
    }
  }

  return {
    lines: allOutputLines,
    width: maxWidth,
    height: allOutputLines.length,
  };
}

/**
 * Trim trailing spaces from a string.
 */
function trimRight(str: string): string {
  let end = str.length;
  while (end > 0 && str[end - 1] === ' ') {
    end--;
  }
  return str.slice(0, end);
}
