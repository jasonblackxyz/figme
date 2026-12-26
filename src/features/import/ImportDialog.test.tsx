// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { serializeDocument } from '@primitives/document-model/serialization.ts';
import { exportAsMarkdown } from '@features/export/exporters.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { ImportDialog } from './ImportDialog.tsx';
import { pickImportFile } from './importFile.ts';
import { importMarkdown } from './importMarkdown.ts';
import * as importIndex from './index.ts';

describe('ImportDialog & import reliability', () => {
  beforeEach(() => {
    useDocumentStore.setState({
      document: createEmptyDocument('Before Import'),
      undoStack: [],
      redoStack: [],
      persistenceStatus: 'ready',
      isDirty: false,
      mutationVersion: 0,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('pushes undo on single-file import so the prior document can be restored', async () => {
    const incoming = createEmptyDocument('Imported Design');
    const file = new File([serializeDocument(incoming)], 'imported.figmii', {
      type: 'application/json',
    });
    vi.spyOn(importIndex, 'pickImportFile').mockResolvedValue(file);
    const onClose = vi.fn();

    render(<ImportDialog visible onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /import single file/i }));

    await waitFor(() => {
      expect(useDocumentStore.getState().document.name).toBe('Imported Design');
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useDocumentStore.getState().undoStack).toHaveLength(1);

    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().document.name).toBe('Before Import');
  });

  it('resolves null when fallback file input emits cancel instead of hanging', async () => {
    const originalCreate = document.createElement.bind(document);
    let capturedInput: HTMLInputElement | null = null;

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = originalCreate(tagName);
      if (tagName === 'input') {
        capturedInput = el as HTMLInputElement;
        vi.spyOn(capturedInput, 'click').mockImplementation(() => {
          capturedInput?.dispatchEvent(new Event('cancel'));
        });
      }
      return el;
    }) as typeof document.createElement);

    const picked = await pickImportFile();
    expect(picked).toBeNull();
    expect(capturedInput).not.toBeNull();
  });

  it('round-trips Default Grid dimensions from exportAsMarkdown into importMarkdown', () => {
    const doc = createEmptyDocument('MD Roundtrip');
    doc.gridConfig = { ...doc.gridConfig, canvasCols: 96, canvasRows: 32 };
    const md = exportAsMarkdown(doc);

    expect(md).toContain('**Default Grid:** 96 x 32 cells');
    const parsed = importMarkdown(md);
    expect(parsed.gridConfig.canvasCols).toBe(96);
    expect(parsed.gridConfig.canvasRows).toBe(32);
  });
});
