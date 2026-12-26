import { createElement } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import * as persistenceDb from '../persistenceDb.ts';
import * as tabSession from '../tabSession.ts';
import * as staleCleanup from '../staleCleanup.ts';
import { useAutoSave } from '../autoSave.ts';

function AutoSaveHarness({ intervalMs = 1000 }: { intervalMs?: number }) {
  useAutoSave(intervalMs);
  return null;
}

describe('useAutoSave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(tabSession, 'getTabId').mockReturnValue('tab-test');
    vi.spyOn(staleCleanup, 'writeHeartbeat').mockImplementation(() => {});
    useDocumentStore.setState({
      document: createEmptyDocument('Initial'),
      undoStack: [],
      redoStack: [],
      persistenceStatus: 'hydrating',
      isDirty: false,
      mutationVersion: 0,
    });
    useUiStore.setState({ persistenceWarning: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not overwrite persisted data while hydrating or before document is dirty', () => {
    const lsSpy = vi.spyOn(persistenceDb, 'saveToLocalStorage').mockReturnValue({ ok: true });
    const dbSpy = vi.spyOn(persistenceDb, 'saveToDB').mockResolvedValue({ ok: true });

    render(createElement(AutoSaveHarness, { intervalMs: 1000 }));

    // While hydrating
    act(() => {
      vi.advanceTimersByTime(3000);
      window.dispatchEvent(new Event('beforeunload'));
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(lsSpy).not.toHaveBeenCalled();
    expect(dbSpy).not.toHaveBeenCalled();

    // Ready, but untouched startup document (isDirty: false)
    act(() => {
      useDocumentStore.setState({ persistenceStatus: 'ready', isDirty: false });
      vi.advanceTimersByTime(2000);
    });
    expect(lsSpy).not.toHaveBeenCalled();
    expect(dbSpy).not.toHaveBeenCalled();
  });

  it('saves once per document revision when ready & dirty, and skips idle re-serialization', async () => {
    const lsSpy = vi.spyOn(persistenceDb, 'saveToLocalStorage').mockReturnValue({ ok: true });
    const dbSpy = vi.spyOn(persistenceDb, 'saveToDB').mockResolvedValue({ ok: true });

    render(createElement(AutoSaveHarness, { intervalMs: 1000 }));

    act(() => {
      useDocumentStore.setState({ persistenceStatus: 'ready' });
      useDocumentStore.getState().setDocument(createEmptyDocument('Edited'));
    });

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(lsSpy).toHaveBeenCalledTimes(1);
    expect(dbSpy).toHaveBeenCalledTimes(1);

    // Next interval with unchanged document should NOT re-serialize
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });
    expect(lsSpy).toHaveBeenCalledTimes(1);
    expect(dbSpy).toHaveBeenCalledTimes(1);
  });

  it('surfaces save failures to uiStore.persistenceWarning and clears on recovery', async () => {
    const lsSpy = vi.spyOn(persistenceDb, 'saveToLocalStorage')
      .mockReturnValueOnce({ ok: false, error: 'QuotaExceededError' })
      .mockReturnValueOnce({ ok: true });
    const dbSpy = vi.spyOn(persistenceDb, 'saveToDB')
      .mockResolvedValueOnce({ ok: false, error: 'IDB blocked' })
      .mockResolvedValueOnce({ ok: true });

    render(createElement(AutoSaveHarness, { intervalMs: 1000 }));

    act(() => {
      useDocumentStore.setState({ persistenceStatus: 'ready' });
      useDocumentStore.getState().setDocument(createEmptyDocument('Fail Save'));
    });

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(useUiStore.getState().persistenceWarning).toContain('Autosave failed');

    // Retry succeeds and clears warning
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(lsSpy).toHaveBeenCalledTimes(2);
    expect(dbSpy).toHaveBeenCalledTimes(2);
    expect(useUiStore.getState().persistenceWarning).toBeNull();
  });
});
