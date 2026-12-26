import { useState, useCallback, useRef, useEffect } from 'react';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { addPage, removePage, setActivePage } from '@primitives/document-model/operations.ts';
import type { FIGMIIPage } from '@primitives/document-model/types.ts';
import styles from './ArtboardTabs.module.css';

interface ContextMenuState {
  pageId: string;
  x: number;
  y: number;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function clearTransientPageUiState(): void {
  const ui = useUiStore.getState();
  ui.setSelectedLayers([]);
  ui.setSelectedRegion(null);
  ui.setHoveredLayer(null);
  ui.setEditingLayerId(null);
  ui.clearRegionDraft();
  ui.setOpenColorPickerId(null);
  ui.setIsDragging(false);
  ui.setDragStartPos(null);
  ui.setMarqueeRect(null);
  ui.setDrawingPreview(null);
}

function getNextUniquePageName(pages: readonly FIGMIIPage[]): string {
  const existingNames = new Set(pages.map((p) => p.name));
  let pageNum = pages.length + 1;
  while (existingNames.has(`Page ${pageNum}`)) {
    pageNum += 1;
  }
  return `Page ${pageNum}`;
}

export function ArtboardTabs() {
  const doc = useDocumentStore(s => s.document);
  const pushUndo = useDocumentStore(s => s.pushUndo);
  const setDocument = useDocumentStore(s => s.setDocument);

  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLElement | null>(null);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handleClick = () => setContextMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    document.addEventListener('click', handleClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  // Focus input when editing starts
  useEffect(() => {
    if (editingPageId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingPageId]);

  // Detect overflow for scroll arrows
  const updateOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setShowLeftArrow(el.scrollLeft > 0);
    setShowRightArrow(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateOverflow();
    el.addEventListener('scroll', updateOverflow);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateOverflow) : null;
    observer?.observe(el);
    return () => {
      el.removeEventListener('scroll', updateOverflow);
      observer?.disconnect();
    };
  }, [updateOverflow, doc.pages.length]);

  const scrollTabs = useCallback((direction: number) => {
    scrollRef.current?.scrollBy?.({
      left: direction * 120,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  // Keep the active tab in view when the selection changes.
  useEffect(() => {
    activeTabRef.current?.scrollIntoView?.({
      inline: 'nearest',
      block: 'nearest',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [doc.activePageId]);

  const handleTabClick = useCallback(
    (pageId: string) => {
      if (pageId === doc.activePageId) return;
      clearTransientPageUiState();
      setDocument(setActivePage(doc, pageId));
    },
    [doc, setDocument],
  );

  const handleDoubleClick = useCallback(
    (page: FIGMIIPage) => {
      setEditingPageId(page.id);
      setEditingName(page.name);
    },
    [],
  );

  const commitRename = useCallback(() => {
    if (!editingPageId) return;
    const trimmed = editingName.trim();
    if (trimmed && trimmed !== doc.pages.find(p => p.id === editingPageId)?.name) {
      pushUndo();
      setDocument({
        ...doc,
        pages: doc.pages.map(p =>
          p.id === editingPageId ? { ...p, name: trimmed } : p,
        ),
      });
    }
    setEditingPageId(null);
  }, [editingPageId, editingName, doc, pushUndo, setDocument]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitRename();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditingPageId(null);
      }
    },
    [commitRename],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, pageId: string) => {
      e.preventDefault();
      setContextMenu({ pageId, x: e.clientX, y: e.clientY });
    },
    [],
  );

  const handleAddPage = useCallback(() => {
    pushUndo();
    const pageName = getNextUniquePageName(doc.pages);
    const updated = addPage(doc, pageName);
    clearTransientPageUiState();
    // Set the new page as active
    const newPage = updated.pages[updated.pages.length - 1];
    if (newPage) {
      setDocument(setActivePage(updated, newPage.id));
    } else {
      setDocument(updated);
    }
  }, [doc, pushUndo, setDocument]);

  const handleDeletePage = useCallback(
    (pageId: string) => {
      if (doc.pages.length <= 1) return;
      pushUndo();
      clearTransientPageUiState();
      if (editingPageId === pageId) {
        setEditingPageId(null);
      }
      setDocument(removePage(doc, pageId));
      setContextMenu(null);
    },
    [doc, editingPageId, pushUndo, setDocument],
  );

  const setActiveTabNode = useCallback((el: HTMLElement | null) => {
    activeTabRef.current = el;
  }, []);

  return (
    <>
      <div className={styles.tabBarWrapper}>
        {showLeftArrow && (
          <button
            type="button"
            className={`${styles.scrollArrow} ${styles.scrollArrowLeft}`}
            onClick={() => scrollTabs(-1)}
            aria-label="Scroll tabs left"
          >
            {'\u2039'}
          </button>
        )}
        <div ref={scrollRef} className={styles.tabBar} data-component="artboard-tabs" role="tablist" aria-label="Pages">
          {doc.pages.map(page => {
            const isActive = page.id === doc.activePageId;
            const isEditing = page.id === editingPageId;

            if (isEditing) {
              return (
                <div
                  key={page.id}
                  ref={isActive ? setActiveTabNode : undefined}
                  className={`${styles.tab} ${isActive ? styles.tabActive : ''}`}
                  data-page-id={page.id}
                >
                  <input
                    ref={inputRef}
                    className={styles.tabInput}
                    value={editingName}
                    onChange={e => setEditingName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={handleRenameKeyDown}
                    onClick={e => e.stopPropagation()}
                    aria-label="Rename page"
                    data-field="page-name"
                  />
                </div>
              );
            }

            return (
              <button
                key={page.id}
                ref={isActive ? setActiveTabNode : undefined}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`${styles.tab} ${isActive ? styles.tabActive : ''}`}
                onClick={() => handleTabClick(page.id)}
                onDoubleClick={() => handleDoubleClick(page)}
                onContextMenu={e => handleContextMenu(e, page.id)}
                data-page-id={page.id}
              >
                <span className={styles.tabLabel}>{page.name}</span>
              </button>
            );
          })}
        </div>
        {showRightArrow && (
          <button
            type="button"
            className={`${styles.scrollArrow} ${styles.scrollArrowRight}`}
            onClick={() => scrollTabs(1)}
            aria-label="Scroll tabs right"
          >
            {'\u203A'}
          </button>
        )}
        <button
          type="button"
          className={styles.addButton}
          onClick={handleAddPage}
          aria-label="Add page"
          title="Add page"
        >
          +
        </button>
      </div>

      {contextMenu && (
        <div
          className={styles.contextMenu}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          data-component="page-context-menu"
        >
          <button
            type="button"
            className={`${styles.contextMenuItem} ${styles.contextMenuItemDanger}`}
            onClick={() => handleDeletePage(contextMenu.pageId)}
            disabled={doc.pages.length <= 1}
          >
            Delete Page
          </button>
        </div>
      )}
    </>
  );
}
