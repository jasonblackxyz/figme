import { useEffect, useRef } from 'react';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { saveToDB, saveToLocalStorage } from './persistenceDb.ts';
import { getTabId } from './tabSession.ts';
import { writeHeartbeat } from './staleCleanup.ts';

export function useAutoSave(intervalMs = 10000): void {
  const lastSavedDocRef = useRef<FIGMIIDocument | null>(null);
  const lastLocalSavedDocRef = useRef<FIGMIIDocument | null>(null);

  useEffect(() => {
    // Write initial heartbeat immediately
    writeHeartbeat(getTabId());

    const persistNow = (syncOnly: boolean): void => {
      const state = useDocumentStore.getState();
      // Never persist while hydrating (or after hydration error), and never overwrite persisted work with an untouched startup doc
      if (state.persistenceStatus !== 'ready' || !state.isDirty) {
        return;
      }

      const doc = state.document;
      const tabId = getTabId();
      const savedAt = Date.now();

      if (syncOnly) {
        if (doc === lastLocalSavedDocRef.current) return;
        const lsResult = saveToLocalStorage(doc, tabId, savedAt);
        if (lsResult.ok) {
          lastLocalSavedDocRef.current = doc;
        } else {
          useUiStore.getState().setPersistenceWarning(
            `Autosave failed: ${lsResult.error ?? 'browser storage unavailable'}`,
          );
        }
        return;
      }

      if (doc === lastSavedDocRef.current) {
        return;
      }

      const lsResult = saveToLocalStorage(doc, tabId, savedAt);
      if (lsResult.ok) {
        lastLocalSavedDocRef.current = doc;
      }

      void saveToDB(doc, tabId, savedAt).then((dbResult) => {
        if (!lsResult.ok && !dbResult.ok) {
          useUiStore.getState().setPersistenceWarning(
            `Autosave failed: ${dbResult.error ?? lsResult.error ?? 'browser storage unavailable'}`,
          );
          return;
        }

        lastSavedDocRef.current = doc;
        if (!lsResult.ok) {
          useUiStore.getState().setPersistenceWarning(
            `Local backup failed (${lsResult.error ?? 'storage full'}); saved to IndexedDB`,
          );
        } else if (!dbResult.ok) {
          useUiStore.getState().setPersistenceWarning(
            `IndexedDB save failed (${dbResult.error ?? 'storage error'}); saved to localStorage`,
          );
        } else if (useUiStore.getState().persistenceWarning !== null) {
          useUiStore.getState().setPersistenceWarning(null);
        }
      });
    };

    const timer = setInterval(() => {
      persistNow(false);
      // Always update heartbeat for stale-tab detection
      writeHeartbeat(getTabId());
    }, intervalMs);

    // Flush to localStorage on tab close / navigation — synchronous so it completes before unload
    const handleUnload = () => {
      persistNow(true);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistNow(false);
        writeHeartbeat(getTabId());
      }
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [intervalMs]);
}
