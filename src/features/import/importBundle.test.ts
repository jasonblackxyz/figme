import JSZip from 'jszip';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';
import {
  importFigmeDirectoryFiles,
  importFigmeZipFile,
  MAX_IMPORT_FILE_BYTES,
  MAX_ZIP_ENTRIES,
  pickDirectoryImportFiles,
  pickZipImportFile,
} from './importBundle.ts';
import { parseImportFile } from './importFile.ts';
import { importMarkdown } from './importMarkdown.ts';
import { exportAsMarkdown } from '@features/export/exporters.ts';

function makeDoc(name: string, pageName: string): FIGMIIDocument {
  const doc = createEmptyDocument(name);
  const page = doc.pages[0]!;

  return {
    ...doc,
    pages: [{ ...page, id: `${name}-page`, name: pageName }],
    activePageId: `${name}-page`,
  };
}

function makeFigmiiFile(filename: string, doc: FIGMIIDocument, relativePath?: string): File {
  const file = new File([JSON.stringify(doc)], filename, { type: 'application/json' });
  if (relativePath) {
    Object.defineProperty(file, 'webkitRelativePath', {
      configurable: true,
      value: relativePath,
    });
  }
  return file;
}

describe('importBundle helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'showOpenFilePicker');
    Reflect.deleteProperty(window, 'showDirectoryPicker');
  });

  it('imports .figmii files from nested zip folders in file order', async () => {
    const zip = new JSZip();
    zip.file('bundle/circuit/page-a.figmii', JSON.stringify(makeDoc('First', 'Page A')));
    zip.file('bundle/circuit/page-b.figmii', JSON.stringify(makeDoc('Second', 'Page B')));
    zip.file('bundle/circuit/readme.txt', 'ignore me');

    const blob = await zip.generateAsync({ type: 'arraybuffer' });
    const file = new File([blob], 'bundle.zip', { type: 'application/zip' });
    const docs = await importFigmeZipFile(file);

    expect(docs).toHaveLength(2);
    expect(docs[0]!.pages[0]!.name).toBe('Page A');
    expect(docs[1]!.pages[0]!.name).toBe('Page B');
  });

  it('imports multiple .figmii files from a folder selection in path order', async () => {
    const docs = await importFigmeDirectoryFiles([
      makeFigmiiFile('beta.figmii', makeDoc('Second', 'Beta'), 'bundle/beta.figmii'),
      makeFigmiiFile('alpha.figmii', makeDoc('First', 'Alpha'), 'bundle/alpha.figmii'),
      new File(['ignored'], 'notes.txt', { type: 'text/plain' }),
    ]);

    expect(docs).toHaveLength(2);
    expect(docs[0]!.pages[0]!.name).toBe('Alpha');
    expect(docs[1]!.pages[0]!.name).toBe('Beta');
  });

  it('still imports legacy .figme files', async () => {
    const zip = new JSZip();
    zip.file('bundle/legacy/page-a.figme', JSON.stringify(makeDoc('First', 'Legacy Page')));
    const blob = await zip.generateAsync({ type: 'arraybuffer' });
    const file = new File([blob], 'bundle.zip', { type: 'application/zip' });

    const docs = await importFigmeZipFile(file);

    expect(docs).toHaveLength(1);
    expect(docs[0]!.pages[0]!.name).toBe('Legacy Page');
  });

  it('fails when a zip archive has no .figme files', async () => {
    const zip = new JSZip();
    zip.file('bundle/readme.txt', 'no documents here');
    const blob = await zip.generateAsync({ type: 'arraybuffer' });
    const file = new File([blob], 'bundle.zip', { type: 'application/zip' });

    await expect(importFigmeZipFile(file)).rejects.toThrow(
      'No .figmii or .figme files were found in the selected zip archive.',
    );
  });

  it('skips __MACOSX and ._ AppleDouble files and rejects path traversal / oversized archives', async () => {
    const zip = new JSZip();
    zip.file('__MACOSX/._page-a.figmii', 'binary appledouble garbage');
    zip.file('bundle/._shadow.figmii', 'binary appledouble garbage');
    zip.file('bundle/page-a.figmii', JSON.stringify(makeDoc('Good', 'Real Page')));
    const blob = await zip.generateAsync({ type: 'arraybuffer' });
    const docs = await importFigmeZipFile(new File([blob], 'clean.zip', { type: 'application/zip' }));
    expect(docs).toHaveLength(1);
    expect(docs[0]!.pages[0]!.name).toBe('Real Page');

    // Path traversal rejected
    const evilZip = new JSZip();
    evilZip.file('../escape.figmii', JSON.stringify(makeDoc('Evil', 'Escape')));
    const evilBlob = await evilZip.generateAsync({ type: 'arraybuffer' });
    await expect(
      importFigmeZipFile(new File([evilBlob], 'evil.zip', { type: 'application/zip' })),
    ).rejects.toThrow(/Unsafe path/i);

    // Entry count limit enforced
    const manyZip = new JSZip();
    for (let i = 0; i < MAX_ZIP_ENTRIES + 2; i++) {
      manyZip.file(`entry-${i}.txt`, 'x');
    }
    const manyBlob = await manyZip.generateAsync({ type: 'arraybuffer' });
    await expect(
      importFigmeZipFile(new File([manyBlob], 'many.zip', { type: 'application/zip' })),
    ).rejects.toThrow(/maximum of 200/i);

    // Max file size enforced before reading
    const hugeFile = new File(['x'], 'huge.figmii', { type: 'application/json' });
    Object.defineProperty(hugeFile, 'size', { value: MAX_IMPORT_FILE_BYTES + 1 });
    await expect(parseImportFile(hugeFile)).rejects.toThrow(/25 MB/i);
  });

  it('resolves fallback pickers cleanly on cancel event', async () => {
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === 'input') {
        vi.spyOn(el as HTMLInputElement, 'click').mockImplementation(() => {
          el.dispatchEvent(new Event('cancel'));
        });
      }
      return el;
    }) as typeof document.createElement);

    expect(await pickZipImportFile()).toBeNull();
    expect(await pickDirectoryImportFiles()).toEqual([]);
  });

  it('round-trips markdown with Default Grid and enforces safe grid bounds', () => {
    const doc = createEmptyDocument('Spec Round Trip', {
      fontFamily: "'IBM Plex Mono', monospace",
      fontSize: 14,
      lineHeight: 1.35,
      cellWidth: 8.4,
      cellHeight: 18.9,
      canvasCols: 160,
      canvasRows: 42,
    });
    const md = exportAsMarkdown(doc);
    expect(md).toContain('**Default Grid:** 160 x 42');

    const imported = importMarkdown(md);
    expect(imported.gridConfig.canvasCols).toBe(160);
    expect(imported.gridConfig.canvasRows).toBe(42);

    // Also still accepts legacy **Grid:** format
    const legacy = importMarkdown('# Legacy\n\n- **Grid:** 120 x 30 cells\n\n## Page 1\n');
    expect(legacy.gridConfig.canvasCols).toBe(120);
    expect(legacy.gridConfig.canvasRows).toBe(30);

    // Rejects unbounded markdown grid
    expect(() => importMarkdown('# Huge\n\n- **Default Grid:** 2000 x 100 cells\n')).toThrow(/maximum/i);
  });
});
