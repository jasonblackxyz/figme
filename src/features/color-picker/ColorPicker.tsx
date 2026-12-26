import { useState, useCallback, useEffect, useRef } from 'react';
import { hexToHsv, hsvToHex, hexToRgb, rgbToHex } from '@primitives/color-utils/conversions.ts';
import type { HSV } from '@primitives/color-utils/types.ts';
import { HsvGradient } from './HsvGradient.tsx';
import { HueSlider } from './HueSlider.tsx';
import { ColorInputs } from './ColorInputs.tsx';
import { SwatchPanel } from './SwatchPanel.tsx';
import styles from './ColorPicker.module.css';

interface ColorChangeOptions {
  skipUndo?: boolean;
}

interface Props {
  currentColor: string;
  onColorChange: (hex: string, options?: ColorChangeOptions) => void;
  onClose: () => void;
}

export function ColorPicker({ currentColor, onColorChange, onClose }: Props) {
  const [hsv, setHsv] = useState<HSV>(() => hexToHsv(currentColor));
  const [syncedColor, setSyncedColor] = useState(currentColor);
  const dragActiveRef = useRef(false);
  const dragPushedUndoRef = useRef(false);

  // Sync HSV when external color changes (e.g., undo, swatch click)
  if (syncedColor !== currentColor) {
    setSyncedColor(currentColor);
    const nextHsv = hexToHsv(currentColor);
    if (hsvToHex(hsv) !== hsvToHex(nextHsv)) {
      setHsv(nextHsv);
    }
  }

  const handleDragStart = useCallback(() => {
    dragActiveRef.current = true;
    dragPushedUndoRef.current = false;
  }, []);

  const handleDragEnd = useCallback(() => {
    dragActiveRef.current = false;
    dragPushedUndoRef.current = false;
  }, []);

  // Ensure drag state resets even if pointer is released outside HueSlider/HsvGradient
  // and close ColorPicker on Escape.
  useEffect(() => {
    const handlePointerUp = () => {
      dragActiveRef.current = false;
      dragPushedUndoRef.current = false;
    };
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [onClose]);

  const emitColor = useCallback(
    (newHsv: HSV) => {
      const skipUndo = dragActiveRef.current && dragPushedUndoRef.current;
      if (dragActiveRef.current && !dragPushedUndoRef.current) {
        dragPushedUndoRef.current = true;
      }
      setHsv(newHsv);
      onColorChange(hsvToHex(newHsv), skipUndo ? { skipUndo: true } : undefined);
    },
    [onColorChange],
  );

  const handleSvChange = useCallback(
    (s: number, v: number) => emitColor({ ...hsv, s, v }),
    [hsv, emitColor],
  );

  const handleHueChange = useCallback(
    (h: number) => emitColor({ ...hsv, h }),
    [hsv, emitColor],
  );

  const handleHexChange = useCallback(
    (hex: string) => {
      const nextHsv = hexToHsv(hex);
      const safeHex = hsvToHex(nextHsv);
      setHsv(nextHsv);
      onColorChange(safeHex);
    },
    [onColorChange],
  );

  const handleRgbChange = useCallback(
    (rgb: { r: number; g: number; b: number }) => {
      const hex = rgbToHex(rgb);
      setHsv(hexToHsv(hex));
      onColorChange(hex);
    },
    [onColorChange],
  );

  const hex = hsvToHex(hsv);
  const rgb = hexToRgb(hex);

  return (
    <div
      className={styles.picker}
      data-component="color-picker"
      role="dialog"
      aria-label="Color picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className={styles.header}>
        <h3 className={styles.title}>Color</h3>
        <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close">
          &times;
        </button>
      </div>
      <div className={styles.body}>
        <HsvGradient
          hsv={hsv}
          onChange={handleSvChange}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        />
        <div
          onPointerDown={handleDragStart}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
        >
          <HueSlider hue={hsv.h} onChange={handleHueChange} />
        </div>
        <ColorInputs
          hex={hex}
          rgb={rgb}
          onHexChange={handleHexChange}
          onRgbChange={handleRgbChange}
        />
        <SwatchPanel currentColor={hex} onSelect={handleHexChange} />
      </div>
    </div>
  );
}
