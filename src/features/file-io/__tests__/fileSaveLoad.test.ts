import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import * as downloadMod from '@features/export/downloadFile.ts';
import { loadDocument, saveDocument } from '../fileSaveLoad.ts';

describe('fileSaveLoad', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'showOpenFilePicker');
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });

  it('does not reopen a second file picker when selected file fails to parse', async () => {
    const createElSpy = vi.spyOn(document, 'createElement');
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true,
      value: vi.fn().mockResolvedValue([
        {
          getFile: async () => new File(['{ invalid json'], 'broken.figmii', { type: 'application/json' }),
        },
      ]),
    });

    const result = await loadDocument();
    expect(result).toBeNull();
    expect(createElSpy).not.toHaveBeenCalledWith('input');
  });

  it('resolves null on fallback input cancel event without hanging', async () => {
    let createdInput: HTMLInputElement | null = null;
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === 'input') {
        createdInput = el as HTMLInputElement;
        vi.spyOn(createdInput, 'click').mockImplementation(() => {
          createdInput!.dispatchEvent(new Event('cancel'));
        });
      }
      return el;
    }) as typeof document.createElement);

    const result = await loadDocument();
    expect(result).toBeNull();
  });

  it('sanitizes filenames when saving a document', async () => {
    const dlSpy = vi.spyOn(downloadMod, 'downloadFile').mockImplementation(() => {});
    const doc = createEmptyDocument('CON');

    await saveDocument(doc);
    expect(dlSpy).toHaveBeenCalledWith(expect.any(String), '_CON.figmii', 'application/json');
  });
});
