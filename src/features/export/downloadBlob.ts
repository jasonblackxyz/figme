import { sanitizeDownloadFilename } from './exportNaming.ts';

const REVOKE_DELAY_MS = 1000;

/**
 * Trigger a browser download of the given Blob as a file.
 * Sanitizes the filename and defers revoking the object URL so the browser
 * has time to initiate the download cleanly.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeDownloadFilename(filename);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}
