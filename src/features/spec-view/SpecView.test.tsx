import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import * as designPackageExporter from '@primitives/runtime-semantics/designPackageExporter.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { SpecView } from './SpecView.tsx';

beforeEach(() => {
  useDocumentStore.setState({
    document: createEmptyDocument('Spec Test'),
    undoStack: [],
    redoStack: [],
  });
});

describe('SpecView', () => {
  it('performs zero export computation or store work when closed', () => {
    const exportSpy = vi.spyOn(designPackageExporter, 'buildDesignPackageExport');
    const stringifySpy = vi.spyOn(JSON, 'stringify');

    const { container } = render(<SpecView visible={false} onClose={vi.fn()} />);

    expect(container.firstChild).toBeNull();
    expect(exportSpy).not.toHaveBeenCalled();
    expect(stringifySpy).not.toHaveBeenCalled();

    exportSpy.mockRestore();
    stringifySpy.mockRestore();
  });

  it('includes active page canvas size metadata and shares a single export computation when open', () => {
    const doc = createEmptyDocument('Spec Test');
    const page = doc.pages[0]!;
    const overriddenDoc = {
      ...doc,
      pages: [
        {
          ...page,
          canvasColsOverride: 300,
          canvasRowsOverride: 80,
        },
      ],
    };
    useDocumentStore.setState({ document: overriddenDoc });

    const exportSpy = vi.spyOn(designPackageExporter, 'buildDesignPackageExport');

    const { container } = render(<SpecView visible={true} onClose={vi.fn()} />);

    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-spec="canvas-size"]')?.textContent).toBe('300x80');
    expect(container.querySelector('[data-spec="full-document"]')).toBeNull();

    const dialog = screen.getByRole('dialog', { name: 'Spec View' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    exportSpy.mockRestore();
  });

  it('closes on Escape key', () => {
    const onClose = vi.fn();
    render(<SpecView visible={true} onClose={onClose} />);

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Spec View' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
