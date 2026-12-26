import type { Layer, LayerKind } from '@primitives/document-model/types.ts';
import { useDocumentStore } from '@stores/documentStore.ts';
import { updateLayer } from '@primitives/document-model/operations.ts';
import { STYLE_KEYS } from '@primitives/style-system/palette.ts';
import { ColorSwatchField } from '@features/color-picker/ColorSwatchField.tsx';
import styles from './PropertiesPanel.module.css';

interface Props {
  layer: Layer;
}

function applyUpdate(layerId: string, updates: Partial<Layer>) {
  const docStore = useDocumentStore.getState();
  const doc = docStore.document;
  const page = doc.pages.find(p => p.id === doc.activePageId);
  if (!page) return;
  docStore.pushUndo();
  const updatedPage = updateLayer(page, layerId, updates);
  docStore.setDocument({
    ...doc,
    pages: doc.pages.map(p => p.id === page.id ? updatedPage : p),
  });
}

function colorLabel(kind: LayerKind): string {
  switch (kind) {
    case 'border-box': return 'Border';
    case 'text-block': return 'Text';
    case 'figlet-text': return 'Text';
    case 'divider': return 'Stroke';
    case 'edge-path': return 'Line';
    default: return 'Color';
  }
}

function applyLayerColorPatch(
  layerId: string,
  patch: { color?: string; bg?: string },
  options?: { skipUndo?: boolean },
) {
  const docStore = useDocumentStore.getState();
  const doc = docStore.document;
  const page = doc.pages.find(p => p.id === doc.activePageId);
  if (!page) return;
  const existing = page.layers[layerId];
  if (!existing) return;
  const nextColors = { ...existing.customColors, ...patch };
  if (options?.skipUndo) {
    const updatedPage = updateLayer(page, layerId, { customColors: nextColors });
    docStore.setDocument({
      ...doc,
      pages: doc.pages.map(p => p.id === page.id ? updatedPage : p),
    });
    return;
  }
  docStore.updateLayerColors(layerId, nextColors);
}

export function CommonProperties({ layer }: Props) {
  const doc = useDocumentStore(s => s.document);
  const updateLayerColors = useDocumentStore(s => s.updateLayerColors);

  const styleDef = doc.palette[layer.styleKey];
  const fgColor = layer.customColors?.color ?? styleDef?.color ?? '#ffffff';
  const bgColor = layer.customColors?.bg ?? styleDef?.bg ?? '#000000';

  return (
    <div className={styles.section}>
      <h3 className={styles.sectionTitle}>Common</h3>
      <div className={styles.fieldGroup}>
        <div className={styles.field}>
          <label className={styles.fieldLabel}>Name</label>
          <input
            className={styles.fieldInput}
            name="name"
            data-property="name"
            value={layer.name}
            onChange={(e) => applyUpdate(layer.id, { name: e.target.value })}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.fieldLabel}>Position</label>
          <div className={styles.inlineGroup}>
            <input
              className={styles.smallInput}
              name="col"
              data-property="col"
              type="number"
              value={layer.rect.col}
              onChange={(e) => applyUpdate(layer.id, { rect: { ...layer.rect, col: parseInt(e.target.value) || 0 } })}
            />
            <input
              className={styles.smallInput}
              name="row"
              data-property="row"
              type="number"
              value={layer.rect.row}
              onChange={(e) => applyUpdate(layer.id, { rect: { ...layer.rect, row: parseInt(e.target.value) || 0 } })}
            />
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.fieldLabel}>Size</label>
          <div className={styles.inlineGroup}>
            <input
              className={styles.smallInput}
              name="width"
              data-property="width"
              type="number"
              value={layer.rect.width}
              onChange={(e) => applyUpdate(layer.id, { rect: { ...layer.rect, width: Math.max(1, parseInt(e.target.value) || 1) } })}
            />
            <input
              className={styles.smallInput}
              name="height"
              data-property="height"
              type="number"
              value={layer.rect.height}
              onChange={(e) => applyUpdate(layer.id, { rect: { ...layer.rect, height: Math.max(1, parseInt(e.target.value) || 1) } })}
            />
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.fieldLabel}>Style</label>
          <select
            className={styles.fieldSelect}
            name="styleKey"
            data-property="styleKey"
            value={layer.styleKey}
            onChange={(e) => applyUpdate(layer.id, { styleKey: e.target.value as typeof layer.styleKey })}
          >
            {STYLE_KEYS.map(key => (
              <option key={key} value={key}>{key}</option>
            ))}
          </select>
        </div>

        <ColorSwatchField
          label={colorLabel(layer.kind)}
          color={fgColor}
          pickerId={`fg-${layer.id}`}
          onChange={(hex: string, options?: { skipUndo?: boolean }) =>
            applyLayerColorPatch(layer.id, { color: hex }, options)
          }
          onReset={() => {
            const cc = layer.customColors;
            updateLayerColors(layer.id, cc?.bg ? { bg: cc.bg } : undefined);
          }}
          isOverride={!!layer.customColors?.color}
        />
        <ColorSwatchField
          label="Background"
          color={bgColor}
          pickerId={`bg-${layer.id}`}
          onChange={(hex: string, options?: { skipUndo?: boolean }) =>
            applyLayerColorPatch(layer.id, { bg: hex }, options)
          }
          onReset={() => {
            const cc = layer.customColors;
            updateLayerColors(layer.id, cc?.color ? { color: cc.color } : undefined);
          }}
          isOverride={!!layer.customColors?.bg}
        />

        {layer.cellColorOverrides && Object.keys(layer.cellColorOverrides).length > 0 && (
          <div className={styles.field}>
            <label className={styles.fieldLabel}>Cell Overrides</label>
            <span style={{ flex: 1, fontSize: '11px' }}>{Object.keys(layer.cellColorOverrides).length} cells</span>
            <button
              style={{ fontSize: '10px', padding: '1px 6px', cursor: 'pointer' }}
              onClick={() => applyUpdate(layer.id, { cellColorOverrides: undefined })}
            >
              Clear All
            </button>
          </div>
        )}

        <div className={styles.field}>
          <label className={styles.fieldLabel}>Opacity</label>
          <input
            className={styles.opacitySlider}
            name="opacity"
            data-property="opacity"
            type="range"
            min="0"
            max="1"
            step="0.1"
            value={layer.opacity}
            onChange={(e) => applyUpdate(layer.id, { opacity: parseFloat(e.target.value) })}
          />
        </div>
      </div>
    </div>
  );
}
