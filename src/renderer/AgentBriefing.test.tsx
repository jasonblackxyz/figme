import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { useUiStore } from '@stores/uiStore.ts';
import { AgentBriefing } from './AgentBriefing.tsx';

function readBriefing() {
  const el = document.getElementById('figmii-agent-briefing');
  expect(el).toBeTruthy();
  return JSON.parse(el!.textContent ?? '{}') as {
    mode: 'full' | 'raw';
    interfaceMode: 'ai' | 'human';
    document: { name: string };
    api: { convenience: string[] };
    canvasSize: { default: { cols: number; rows: number } };
  };
}

describe('AgentBriefing', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    useDocumentStore.setState({
      document: createEmptyDocument('Store Doc'),
      undoStack: [],
      redoStack: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the AI-safe raw briefing in AI mode', () => {
    useUiStore.setState({ interfaceMode: 'ai' });
    render(<AgentBriefing document={createEmptyDocument('Briefing Test')} />);

    const briefing = readBriefing();
    expect(briefing.mode).toBe('raw');
    expect(briefing.interfaceMode).toBe('ai');
    expect(briefing.api.convenience.some(item => item.includes('addFiglet'))).toBe(true);
    expect(briefing.api.convenience.some(item => item.includes('addLayer'))).toBe(false);
    expect(briefing.api.convenience.some(item => item.includes('setPageCanvasSize'))).toBe(true);
    expect(briefing.canvasSize.default).toEqual({ cols: 228, rows: 57 });
  });

  it('renders the full briefing in Human mode', () => {
    useUiStore.setState({ interfaceMode: 'human' });
    render(<AgentBriefing document={createEmptyDocument('Briefing Test')} />);

    const briefing = readBriefing();
    expect(briefing.mode).toBe('full');
    expect(briefing.interfaceMode).toBe('human');
    expect(briefing.api.convenience.some(item => item.includes('addLayer'))).toBe(true);
    expect(briefing.api.convenience.some(item => item.includes('getPageCanvasSize'))).toBe(true);
    expect(briefing.canvasSize.default).toEqual({ cols: 228, rows: 57 });
  });

  it('includes regionLabeling section in both modes', () => {
    for (const mode of ['ai', 'human'] as const) {
      document.body.innerHTML = '';
      useUiStore.setState({ interfaceMode: mode });
      render(<AgentBriefing document={createEmptyDocument('Briefing Test')} />);
      const el = document.getElementById('figmii-agent-briefing');
      const briefing = JSON.parse(el!.textContent ?? '{}') as {
        regionLabeling?: {
          api?: { crud?: string[]; mark?: string[]; bulk?: string[]; validation?: string[] };
        };
      };
      expect(briefing.regionLabeling).toBeDefined();
      expect(briefing.regionLabeling?.api?.crud?.some((s) => s.includes('defineRegion'))).toBe(true);
      expect(briefing.regionLabeling?.api?.mark?.some((s) => s.includes('markInput'))).toBe(true);
      expect(briefing.regionLabeling?.api?.bulk?.some((s) => s.includes('labelByLayerBounds'))).toBe(true);
      expect(briefing.regionLabeling?.api?.validation?.some((s) => s.includes('validateRegions'))).toBe(true);
    }
  });

  it('escapes script breakout characters (<, >, U+2028, U+2029) in both JSON script tags', () => {
    useUiStore.setState({ interfaceMode: 'human' });
    const payload = '</script><img src=x onerror=alert(1)>\u2028\u2029';
    render(<AgentBriefing document={createEmptyDocument(payload)} />);

    const briefingEl = document.getElementById('figmii-agent-briefing');
    const docEl = document.querySelector('[data-spec="full-document"]');

    expect(briefingEl?.textContent).not.toContain('</script>');
    expect(briefingEl?.textContent).not.toContain('<');
    expect(briefingEl?.textContent).not.toContain('>');
    expect(briefingEl?.textContent).not.toContain('\u2028');
    expect(briefingEl?.textContent).not.toContain('\u2029');

    expect(docEl?.textContent).not.toContain('</script>');
    expect(docEl?.textContent).not.toContain('<');
    expect(docEl?.textContent).not.toContain('>');
    expect(docEl?.textContent).not.toContain('\u2028');
    expect(docEl?.textContent).not.toContain('\u2029');

    expect(readBriefing().document.name).toBe(payload);
    expect((JSON.parse(docEl!.textContent ?? '{}') as { name: string }).name).toBe(payload);
  });

  it('subscribes directly to useDocumentStore when document prop is omitted', () => {
    useUiStore.setState({ interfaceMode: 'ai' });
    render(<AgentBriefing />);

    expect(readBriefing().document.name).toBe('Store Doc');

    act(() => {
      useDocumentStore.getState().setDocument(createEmptyDocument('Updated In Store'));
    });

    expect(readBriefing().document.name).toBe('Updated In Store');
    const docEl = document.querySelector('[data-spec="full-document"]');
    expect((JSON.parse(docEl!.textContent ?? '{}') as { name: string }).name).toBe('Updated In Store');
  });

  it('supports debouncing JSON serialization when debounceMs > 0', () => {
    vi.useFakeTimers();
    useUiStore.setState({ interfaceMode: 'ai' });
    render(<AgentBriefing debounceMs={100} />);

    expect(readBriefing().document.name).toBe('Store Doc');

    act(() => {
      useDocumentStore.getState().setDocument(createEmptyDocument('Draft 1'));
      useDocumentStore.getState().setDocument(createEmptyDocument('Draft 2'));
    });

    // Still showing initial snapshot before debounce fires
    expect(readBriefing().document.name).toBe('Store Doc');

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(readBriefing().document.name).toBe('Draft 2');
  });
});
