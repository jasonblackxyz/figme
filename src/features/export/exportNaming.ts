// eslint-disable-next-line no-control-regex -- Filename sanitization intentionally strips ASCII control chars.
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const EDGE_DOTS_AND_SPACES = /^[.\s]+|[.\s]+$/g;
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MAX_SEGMENT_LENGTH = 80;
const MAX_FILENAME_LENGTH = 120;

export function formatExportDate(date: Date = new Date()): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}-${month}-${year}`;
}

export function sanitizeFilenameSegment(value: string, fallback = 'untitled'): string {
  let sanitized = value
    .trim()
    .replace(INVALID_FILENAME_CHARS, '-')
    .replace(/\s+/g, ' ')
    .replace(EDGE_DOTS_AND_SPACES, '')
    .slice(0, MAX_SEGMENT_LENGTH)
    .replace(/[.\s]+$/g, '');

  if (!sanitized) {
    return fallback;
  }

  if (WINDOWS_RESERVED_NAME.test(sanitized)) {
    sanitized = `_${sanitized}`;
  }

  return sanitized;
}

/**
 * Sanitize a complete download filename while preserving its extension(s).
 */
export function sanitizeDownloadFilename(filename: string, fallback = 'untitled'): string {
  let sanitized = filename
    .trim()
    .replace(INVALID_FILENAME_CHARS, '-')
    .replace(/\s+/g, ' ')
    .replace(EDGE_DOTS_AND_SPACES, '');

  if (!sanitized) {
    return fallback;
  }

  if (WINDOWS_RESERVED_NAME.test(sanitized)) {
    sanitized = `_${sanitized}`;
  }

  if (sanitized.length > MAX_FILENAME_LENGTH) {
    const firstDot = sanitized.indexOf('.');
    const hasExtension = firstDot > 0 && sanitized.length - firstDot <= 24;
    if (hasExtension) {
      const ext = sanitized.slice(firstDot);
      const maxStem = Math.max(1, MAX_FILENAME_LENGTH - ext.length);
      const stem = sanitized.slice(0, maxStem).replace(/[.\s]+$/g, '') || fallback;
      sanitized = `${stem}${ext}`;
    } else {
      sanitized = sanitized.slice(0, MAX_FILENAME_LENGTH).replace(/[.\s]+$/g, '') || fallback;
    }
  }

  return sanitized;
}

export function buildPageExportBaseName(
  designName: string,
  pageName: string,
  date: Date = new Date(),
): string {
  const safeDesignName = sanitizeFilenameSegment(designName, 'untitled');
  const safePageName = sanitizeFilenameSegment(pageName, 'page');
  return `${safeDesignName}_${safePageName}_${formatExportDate(date)}`;
}

export function buildZipExportName(designName: string, date: Date = new Date()): string {
  const safeDesignName = sanitizeFilenameSegment(designName, 'untitled');
  return `${safeDesignName}_export_${formatExportDate(date)}.zip`;
}
