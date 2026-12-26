import { Component } from 'react';
import type { ReactNode, ErrorInfo } from 'react';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { downloadFile } from '@features/export/downloadFile.ts';
import { sanitizeFilenameSegment } from '@features/export/exportNaming.ts';
import { clearTabFromDB, clearTabFromLocalStorage } from '@features/file-io/persistenceDb.ts';
import { getTabId } from '@features/file-io/tabSession.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  resetting: boolean;
}

/**
 * Top-level error boundary that catches render errors and shows a recovery UI
 * instead of unmounting the entire application. Provides one-click undo,
 * JSON backup download, and canvas + tab-save reset to break crash loops.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null, resetting: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[FIGMII] Render error \u2014 to recover, use the recovery actions or run undo in console:', error, info);
    // Log the exact recovery commands as a structured entry agents can detect and act on
    console.log('FIGMII_RECOVERY', {
      action: 'render_error',
      timestamp: Date.now(),
      message: error.message,
      recoverCommands: [
        'FIGMII.stores.document.getState().undo()',
        'document.querySelector("[data-error-boundary] button[data-action=\\"dismiss\\"]").click()',
      ],
      note: 'Call the first command, then click Dismiss (or click Undo Last Action / Reset Canvas in the UI).',
    });
  }

  handleUndoLastAction = (): void => {
    const store = useDocumentStore.getState();
    if (store.undoStack.length > 0) {
      store.undo();
    }
    this.setState({ hasError: false, error: null, resetting: false });
  };

  handleDownloadBackup = (): void => {
    const doc = useDocumentStore.getState().document;
    let json: string;
    try {
      json = JSON.stringify(doc, null, 2);
    } catch {
      json = JSON.stringify({ error: 'Document could not be serialized cleanly' }, null, 2);
    }
    const safeName = sanitizeFilenameSegment(doc?.name || 'figmii-backup', 'figmii-backup');
    downloadFile(json, `${safeName}-recovery.figmii`, 'application/json');
  };

  handleResetCanvas = async (): Promise<void> => {
    this.setState({ resetting: true });
    try {
      const tabId = getTabId();
      clearTabFromLocalStorage(tabId);
      await clearTabFromDB(tabId).catch(() => {});
    } catch {
      // Ignore storage errors while resetting to a clean document
    }

    useDocumentStore.setState({
      document: createEmptyDocument(),
      undoStack: [],
      redoStack: [],
      persistenceStatus: 'ready',
      isDirty: false,
      mutationVersion: useDocumentStore.getState().mutationVersion + 1,
    });
    useUiStore.setState({
      selectedLayerIds: [],
      selectedRegionId: null,
      selectedRuntimeAnnotationId: null,
      editingLayerId: null,
      hoveredLayerId: null,
      persistenceWarning: null,
    });
    this.setState({ hasError: false, error: null, resetting: false });
  };

  handleDismiss = (): void => {
    this.setState({ hasError: false, error: null, resetting: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      const canUndo = useDocumentStore.getState().undoStack.length > 0;
      return (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#1a1a1a',
            color: '#faf6ef',
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: 14,
            gap: 16,
            padding: 32,
          }}
          data-error-boundary="true"
        >
          <div style={{ color: '#ef4444', fontSize: 16, fontWeight: 700 }}>
            [FIGMII] Render Error
          </div>
          <div
            style={{
              background: '#2a2a2a',
              border: '1px solid #ef4444',
              borderRadius: 4,
              padding: '12px 16px',
              maxWidth: 640,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: '#fca5a5',
            }}
          >
            {this.state.error?.message ?? 'Unknown error'}
          </div>
          <div style={{ color: '#999', fontSize: 12, textAlign: 'center', maxWidth: 640 }}>
            Recover by undoing the last action, downloading a JSON backup of your current document,
            or resetting this tab&apos;s saved canvas.
            A <code style={{ color: '#fbbf24' }}>FIGMII_RECOVERY</code> console entry also lists console commands.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
            {canUndo ? (
              <button
                type="button"
                data-action="undo-last-action"
                onClick={this.handleUndoLastAction}
                disabled={this.state.resetting}
                style={{
                  padding: '8px 16px',
                  background: '#2563eb',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 4,
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                Undo Last Action
              </button>
            ) : null}
            <button
              type="button"
              data-action="download-backup"
              onClick={this.handleDownloadBackup}
              disabled={this.state.resetting}
              style={{
                padding: '8px 16px',
                background: '#374151',
                color: '#faf6ef',
                border: '1px solid #6b7280',
                borderRadius: 4,
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              Download Document JSON Backup
            </button>
            <button
              type="button"
              data-action="reset-canvas"
              onClick={() => { void this.handleResetCanvas(); }}
              disabled={this.state.resetting}
              style={{
                padding: '8px 16px',
                background: '#991b1b',
                color: '#fff',
                border: '1px solid #ef4444',
                borderRadius: 4,
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {this.state.resetting ? 'Resetting...' : 'Reset Canvas & Clear Tab Save'}
            </button>
            <button
              type="button"
              data-action="dismiss"
              onClick={this.handleDismiss}
              disabled={this.state.resetting}
              style={{
                padding: '8px 16px',
                background: 'transparent',
                color: '#d1d5db',
                border: '1px solid #4b5563',
                borderRadius: 4,
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
