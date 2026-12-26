import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useDocumentStore } from '@stores/documentStore.ts';
import { flattenLayerOrder } from '@primitives/document-model/hierarchy.ts';
import { getPageCanvasSizeInfo } from '@primitives/document-model/canvasSize.ts';
import { buildDesignPackageExport } from '@primitives/runtime-semantics/designPackageExporter.ts';
import styles from './SpecView.module.css';

interface SpecViewProps {
  visible: boolean;
  onClose: () => void;
}

export function SpecView({ visible, onClose }: SpecViewProps) {
  if (!visible) return null;
  return <SpecViewContent onClose={onClose} />;
}

interface SpecViewContentProps {
  onClose: () => void;
}

function SpecViewContent({ onClose }: SpecViewContentProps) {
  const doc = useDocumentStore((s) => s.document);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown);

    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      previousFocus?.focus();
    };
  }, [onClose]);

  const activePage = useMemo(
    () => doc.pages.find((p) => p.id === doc.activePageId),
    [doc],
  );
  const activePageCanvas = useMemo(
    () => (activePage ? getPageCanvasSizeInfo(activePage, doc.gridConfig) : null),
    [activePage, doc.gridConfig],
  );
  const orderedLayerIds = useMemo(
    () => (activePage ? flattenLayerOrder(activePage) : []),
    [activePage],
  );
  const totalLayers = useMemo(
    () => doc.pages.reduce((sum, p) => sum + Object.keys(p.layers).length, 0),
    [doc.pages],
  );
  const jsonString = useMemo(() => JSON.stringify(doc, null, 2), [doc]);
  const designPackageExport = useMemo(() => buildDesignPackageExport(doc), [doc]);
  const runtimeScreensCount = designPackageExport.package.screens.length;
  const runtimeComponentsCount = designPackageExport.package.components.length;
  const runtimeDiagnosticsCount = designPackageExport.diagnostics.length;

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(jsonString).then(() => {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }).catch(() => {
      // clipboard unavailable
    });
  }, [jsonString]);

  const handleKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    if (e.key !== 'Tab') return;

    const dialog = dialogRef.current;
    if (!dialog) return;

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );

    if (focusable.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;

    if (e.shiftKey && (active === first || !dialog.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }, [onClose]);

  return (
    <>
      <div className={styles.overlay} onClick={onClose} />
      <div
        ref={dialogRef}
        className={styles.panel}
        data-spec="spec-view"
        role="dialog"
        aria-modal="true"
        aria-label="Spec View"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>Spec View</h2>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close spec view"
          >
            x
          </button>
        </div>

        <div className={styles.content}>
          {/* Document Summary */}
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Document Summary</h3>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="doc-name">{doc.name}</div>
                <div className={styles.summaryLabel}>Name</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="page-count">{doc.pages.length}</div>
                <div className={styles.summaryLabel}>Pages</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="layer-count">{totalLayers}</div>
                <div className={styles.summaryLabel}>Layers</div>
              </div>
              {activePageCanvas && (
                <div className={styles.summaryItem}>
                  <div className={styles.summaryValue} data-spec="canvas-size">
                    {activePageCanvas.effectiveCols}x{activePageCanvas.effectiveRows}
                  </div>
                  <div className={styles.summaryLabel}>
                    Canvas{activePageCanvas.isOverridden ? ' (custom)' : ''}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Active Page Layer Table */}
          {activePage && (
            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>
                Active Page: {activePage.name}
              </h3>
              <table className={styles.layerTable} data-spec="layer-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Kind</th>
                    <th>Position</th>
                    <th>Size</th>
                    <th>Style</th>
                    <th>Visible</th>
                  </tr>
                </thead>
                <tbody>
                  {orderedLayerIds.map((layerId) => {
                    const layer = activePage.layers[layerId];
                    if (!layer) return null;
                    return (
                      <tr key={layer.id} data-layer-id={layer.id}>
                        <td>{layer.name}</td>
                        <td>{layer.kind}</td>
                        <td>{layer.rect.col},{layer.rect.row}</td>
                        <td>{layer.rect.width}x{layer.rect.height}</td>
                        <td>{layer.styleKey}</td>
                        <td className={layer.visible ? undefined : styles.hidden}>
                          {layer.visible ? 'Yes' : 'No'}
                        </td>
                      </tr>
                    );
                  })}
                  {orderedLayerIds.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', opacity: 0.5 }}>
                        No layers
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Runtime Semantics</h3>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="runtime-screens">{runtimeScreensCount}</div>
                <div className={styles.summaryLabel}>Screens</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="runtime-components">{runtimeComponentsCount}</div>
                <div className={styles.summaryLabel}>Components</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue} data-spec="runtime-diagnostics">{runtimeDiagnosticsCount}</div>
                <div className={styles.summaryLabel}>Diagnostics</div>
              </div>
            </div>
          </div>

          {/* Full JSON Dump */}
          <div className={styles.section}>
            <details className={styles.jsonSection}>
              <summary>Full Spec JSON</summary>
              <code className={styles.jsonCode} data-spec="spec-view-json">
                {jsonString}
              </code>
              <button type="button" className={styles.copyButton} onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy JSON'}
              </button>
            </details>
          </div>
        </div>
      </div>
    </>
  );
}
