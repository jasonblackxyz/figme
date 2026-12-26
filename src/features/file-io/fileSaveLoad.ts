import type { FIGMIIDocument } from '@primitives/document-model/types.ts';
import { deserializeDocument, serializeDocument } from '@primitives/document-model/serialization.ts';
import { downloadFile } from '@features/export/downloadFile.ts';
import { sanitizeFilenameSegment } from '@features/export/exportNaming.ts';

export const MAX_DOCUMENT_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Save a FIGMII document to disk.
 * Uses File System Access API when available, falls back to download.
 */
export async function saveDocument(doc: FIGMIIDocument): Promise<void> {
  const json = serializeDocument(doc);
  const safeFilename = `${sanitizeFilenameSegment(doc.name || 'untitled', 'untitled')}.figmii`;

  // Try File System Access API first
  if ('showSaveFilePicker' in window) {
    try {
      const handle = await (window as unknown as FileSystemAccessWindow).showSaveFilePicker({
        suggestedName: safeFilename,
        types: [{
          description: 'FIGMII Document',
          accept: { 'application/json': ['.figmii', '.figme'] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      return;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
    }
  }

  // Fallback: download
  downloadFile(json, safeFilename, 'application/json');
}

/**
 * Load a FIGMII document from disk.
 * Uses File System Access API when available, falls back to file input.
 * Returns null if the user cancels or the file is invalid.
 */
export async function loadDocument(): Promise<FIGMIIDocument | null> {
  // Try File System Access API first
  if ('showOpenFilePicker' in window) {
    let pickedHandles: FileSystemFileHandle[] | null = null;
    try {
      pickedHandles = await (window as unknown as FileSystemAccessWindow).showOpenFilePicker({
        types: [{
          description: 'FIGMII Document',
          accept: { 'application/json': ['.figmii', '.figme'] },
        }],
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return null;
      // Only fall back to <input type="file"> when the picker API itself threw (e.g. SecurityError)
      pickedHandles = null;
    }

    if (pickedHandles !== null) {
      const handle = pickedHandles[0];
      if (!handle) return null;
      try {
        const file = await handle.getFile();
        if (file.size > MAX_DOCUMENT_FILE_BYTES) return null;
        const text = await file.text();
        return deserializeDocument(text);
      } catch {
        // Parse/read failure must return null without reopening a second picker
        return null;
      }
    }
  }

  // Fallback: file input
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.figmii,.figme,.json';
    let settled = false;
    const finish = (doc: FIGMIIDocument | null) => {
      if (settled) return;
      settled = true;
      resolve(doc);
    };

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || file.size > MAX_DOCUMENT_FILE_BYTES) {
        finish(null);
        return;
      }
      try {
        const text = await file.text();
        finish(deserializeDocument(text));
      } catch {
        finish(null);
      }
    };
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}

/**
 * Minimal type shim for the File System Access API.
 * These APIs are not yet in all TS lib definitions.
 */
interface FileSystemAccessWindow {
  showSaveFilePicker(options: {
    suggestedName: string;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileSystemFileHandle>;

  showOpenFilePicker(options: {
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileSystemFileHandle[]>;
}

interface FileSystemFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableFileStream>;
}

interface FileSystemWritableFileStream {
  write(content: string): Promise<void>;
  close(): Promise<void>;
}
