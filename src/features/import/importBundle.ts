import JSZip from 'jszip';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';
import { deserializeDocument } from '@primitives/document-model/serialization.ts';

export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 200;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_DIRECTORY_DEPTH = 10;

export async function importFigmeZipFile(file: File): Promise<FIGMIIDocument[]> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error(`Zip archive "${file.name}" exceeds the 25 MB size limit.`);
  }

  const zip = await JSZip.loadAsync(file);
  const allEntries = Object.values(zip.files);
  if (allEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Zip archive exceeds the maximum of ${MAX_ZIP_ENTRIES} entries.`);
  }

  for (const entry of allEntries) {
    assertSafeArchivePath(entry.name);
  }

  const entries = allEntries
    .filter((entry) => !entry.dir && !isMacOsMetadataPath(entry.name) && isFigmiiFilename(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (entries.length === 0) {
    throw new Error('No .figmii or .figme files were found in the selected zip archive.');
  }

  const documents: FIGMIIDocument[] = [];
  const decoder = new TextDecoder();
  let totalUncompressedBytes = 0;

  for (const entry of entries) {
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
      throw new Error(`Archive entry "${entry.name}" exceeds the 25 MB size limit.`);
    }
    totalUncompressedBytes += bytes.byteLength;
    if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Zip archive exceeds the 50 MB uncompressed size limit.');
    }
    const text = decoder.decode(bytes);
    documents.push(parseFigmeText(text, entry.name));
  }

  return documents;
}

export async function importFigmeDirectoryFiles(files: File[]): Promise<FIGMIIDocument[]> {
  const figmeFiles = files
    .filter((file) => {
      const relativePath = getRelativeFilePath(file);
      if (isMacOsMetadataPath(relativePath) || isMacOsMetadataPath(file.name)) {
        return false;
      }
      assertSafeArchivePath(relativePath);
      return isFigmiiFilename(file.name);
    })
    .sort((a, b) => getRelativeFilePath(a).localeCompare(getRelativeFilePath(b)));

  if (figmeFiles.length === 0) {
    throw new Error('No .figmii or .figme files were found in the selected folder.');
  }
  if (figmeFiles.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Selected folder exceeds the maximum of ${MAX_ZIP_ENTRIES} import files.`);
  }

  const documents: FIGMIIDocument[] = [];
  let totalBytes = 0;

  for (const file of figmeFiles) {
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      throw new Error(`File "${getRelativeFilePath(file)}" exceeds the 25 MB size limit.`);
    }
    totalBytes += file.size;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Selected folder exceeds the 50 MB total import limit.');
    }
    const text = await readBlobText(file);
    documents.push(parseFigmeText(text, getRelativeFilePath(file)));
  }

  return documents;
}

export async function pickZipImportFile(): Promise<File | null> {
  if ('showOpenFilePicker' in window) {
    let pickedHandles: FileSystemFileHandle[] | null = null;
    try {
      pickedHandles = await (window as unknown as FileSystemAccessWindow).showOpenFilePicker({
        types: [{
          description: 'Zip archives',
          accept: { 'application/zip': ['.zip'] },
        }],
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return null;
      pickedHandles = null;
    }

    if (pickedHandles !== null) {
      const handle = pickedHandles[0];
      return handle ? handle.getFile() : null;
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      resolve(file);
    };

    input.onchange = () => finish(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}

export async function pickDirectoryImportFiles(): Promise<File[]> {
  if ('showDirectoryPicker' in window) {
    let handle: FileSystemDirectoryHandle | null = null;
    try {
      handle = await (window as unknown as FileSystemAccessWindow).showDirectoryPicker();
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return [];
      handle = null;
    }

    if (handle !== null) {
      const files = await collectFigmeFilesFromDirectory(handle);
      return files.sort((a, b) => getRelativeFilePath(a).localeCompare(getRelativeFilePath(b)));
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.figmii,.figme';
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      resolve(files);
    };

    input.onchange = () => finish(Array.from(input.files ?? []));
    input.addEventListener('cancel', () => finish([]));
    input.click();
  });
}

function isMacOsMetadataPath(path: string): boolean {
  const segments = path.split(/[\\/]/).filter(Boolean);
  if (segments.some((segment) => segment === '__MACOSX')) {
    return true;
  }
  const basename = segments[segments.length - 1] ?? '';
  return basename.startsWith('._');
}

function assertSafeArchivePath(path: string): void {
  if (path.includes('\0') || path.startsWith('/') || path.startsWith('\\')) {
    throw new Error(`Unsafe path in import archive: "${path}".`);
  }
  const segments = path.split(/[\\/]/);
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`Unsafe path traversal in import archive: "${path}".`);
  }
}

function isFigmiiFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith('.figmii') || lower.endsWith('.figme');
}

function parseFigmeText(text: string, sourceName: string): FIGMIIDocument {
  try {
    return deserializeDocument(text);
  } catch {
    throw new Error(`Unable to import "${sourceName}".`);
  }
}

function getRelativeFilePath(file: File): string {
  if ('webkitRelativePath' in file && typeof file.webkitRelativePath === 'string' && file.webkitRelativePath) {
    return file.webkitRelativePath;
  }
  return file.name;
}

async function collectFigmeFilesFromDirectory(
  handle: FileSystemDirectoryHandle,
  prefix = '',
  depth = 0,
): Promise<File[]> {
  if (depth > MAX_DIRECTORY_DEPTH) {
    throw new Error(`Selected folder exceeds maximum nesting depth of ${MAX_DIRECTORY_DEPTH}.`);
  }

  const files: File[] = [];

  for await (const entry of handle.values()) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (isMacOsMetadataPath(path)) continue;
    assertSafeArchivePath(path);

    if (entry.kind === 'directory') {
      files.push(...await collectFigmeFilesFromDirectory(entry, path, depth + 1));
      continue;
    }

    if (!isFigmiiFilename(entry.name)) continue;
    const file = await entry.getFile();
    annotateRelativePath(file, path);
    files.push(file);
  }

  return files;
}

function annotateRelativePath(file: File, path: string): void {
  const currentPath = 'webkitRelativePath' in file ? file.webkitRelativePath : '';
  if (currentPath) return;

  Object.defineProperty(file, 'webkitRelativePath', {
    configurable: true,
    enumerable: false,
    value: path,
  });
}

interface FileSystemAccessWindow {
  showOpenFilePicker(options: {
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker(): Promise<FileSystemDirectoryHandle>;
}

interface FileSystemFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

interface FileSystemDirectoryHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileSystemDirectoryEntry>;
}

type FileSystemDirectoryEntry = FileSystemFileHandle | FileSystemDirectoryHandle;

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read import file.'));
    reader.readAsText(blob);
  });
}
