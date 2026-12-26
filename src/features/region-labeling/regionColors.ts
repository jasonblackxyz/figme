import type { RuntimeComponentKind } from '@primitives/document-model/types.ts';

const ROLE_GROUPS: Partial<Record<RuntimeComponentKind, string>> = {
  // Containers — blue (5.17:1 on white)
  frame: '#2563eb',
  card: '#2563eb',
  modal: '#2563eb',
  'scroll-panel': '#2563eb',

  // Inputs — purple (5.70:1 on white)
  'text-input': '#7c3aed',
  textarea: '#7c3aed',
  toggle: '#7c3aed',
  select: '#7c3aed',
  'radio-group': '#7c3aed',
  checkbox: '#7c3aed',
  slider: '#7c3aed',

  // Actions — burnt orange (5.18:1 on white)
  button: '#c2410c',
  link: '#c2410c',
  chip: '#c2410c',

  // Text / content — deep teal (5.47:1 on white)
  'text-block': '#0f766e',
  'list-item': '#0f766e',

  // Lists / nav — dark green / olive (5.01:1 / 4.99:1 on white)
  list: '#15803d',
  tree: '#15803d',
  'tab-bar': '#15803d',
  dock: '#15803d',
  breadcrumb: '#4d7c0f',

  // Status — red (4.83:1 on white)
  badge: '#dc2626',
  spinner: '#dc2626',
  toast: '#dc2626',
  'progress-bar': '#dc2626',

  // Decoration / divider — dark slate/gray (4.83:1 / 7.56:1 on white)
  icon: '#6b7280',
  divider: '#6b7280',
  spacer: '#4b5563',
  tooltip: '#4b5563',

  // Media — deep pink (6.26:1 on white)
  avatar: '#be185d',
  image: '#be185d',

  // Tabular — dark amber (5.02:1 on white)
  table: '#b45309',
  accordion: '#b45309',

  // Custom — magenta (6.32:1 on white)
  'custom-module': '#a21caf',
};

const FALLBACK_COLOR = '#475569';

export function regionColorForKind(kind: RuntimeComponentKind): string {
  return ROLE_GROUPS[kind] ?? FALLBACK_COLOR;
}
