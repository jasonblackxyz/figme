import type { GridRect } from '@primitives/grid-engine/types.ts';
import type {
  DesignBinding,
  DesignComponentDef,
  DesignDiagnostic,
  DesignInteraction as DesignPackageInteraction,
  DesignManifest,
  DesignPadding,
  DesignProvenance,
  DesignScreenSpec,
  DesignStyleDef,
  FrameChars,
  RuntimeDesktopBehavior,
} from './designPackageTypes.ts';

export { DESIGN_PACKAGE_SCHEMA_VERSION } from './designPackageTypes.ts';
export type {
  DesignBinding,
  DesignBreakpoint,
  DesignComponentDef,
  DesignDiagnostic,
  DesignManifest,
  DesignPackage,
  DesignPackageSchemaVersion,
  DesignPadding,
  DesignProvenance,
  DesignScreenNode,
  DesignScreenSpec,
  DesignStyleDef,
  FrameChars,
  RenderOracle,
  RuntimeDesktopBehavior,
  RuntimeDiagnosticSeverity,
} from './designPackageTypes.ts';

export type RuntimeComponentKind = 'frame' | 'text-input' | 'custom-module';
export type RuntimeNodeRole = 'input' | 'button' | 'link' | 'decoration' | 'container' | 'content' | 'custom';
export type RuntimeProvenanceSource = DesignProvenance['source'];
export type RuntimeProvenance = DesignProvenance;

export interface RuntimeDiagnostic extends DesignDiagnostic {
  layerIds?: string[];
}

export interface RuntimeManifestMetadata {
  id?: string;
  family?: string;
  version?: string;
  sourceRefs?: string[];
  defaultScreen?: string;
  desktopDefault?: RuntimeDesktopBehavior;
  backgroundToken?: string;
  provenance?: RuntimeProvenance;
}

export interface PageRuntimeMetadata {
  screenId?: string;
  screenName?: string;
  route?: string;
  exportAsScreen?: boolean;
  desktopBehavior?: RuntimeDesktopBehavior;
  breakpointId?: string;
  provenance?: RuntimeProvenance;
}

export interface LayerRuntimeMetadata {
  semanticId?: string;
  role?: RuntimeNodeRole;
  componentId?: string;
  componentKind?: RuntimeComponentKind;
  bindingSlots?: Record<string, string>;
  interactionIds?: string[];
  sticky?: 'top' | 'bottom' | 'none';
  scrollContainerId?: string;
  constraints?: ResponsiveConstraints;
  customModuleKind?: string;
  tags?: string[];
  provenance?: RuntimeProvenance;
}

export interface ResponsiveConstraints {
  anchor?: 'top-left' | 'top' | 'top-right' | 'center' | 'bottom';
  widthMode?: 'fixed' | 'fill' | 'hug';
  heightMode?: 'fixed' | 'fill' | 'hug';
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  breakpointRects?: Record<string, GridRect>;
}

export interface RuntimeAnnotation {
  id: string;
  pageId: string;
  semanticId: string;
  name?: string;
  rect: GridRect;
  z?: number;
  export: boolean;
  sourceLayerIds?: string[];
  role?: RuntimeNodeRole;
  componentId?: string;
  componentKind?: RuntimeComponentKind;
  props?: Record<string, unknown>;
  bindingSlots?: Record<string, string>;
  interactionIds?: string[];
  sticky?: 'top' | 'bottom' | 'none';
  scrollContainerId?: string;
  constraints?: ResponsiveConstraints;
  customModuleKind?: string;
  inputShape?: string;
  breakpointBehavior?: string;
  tags?: string[];
  provenance?: RuntimeProvenance;
}

interface BaseComponentDef {
  id: string;
  name?: string;
  minWidth?: number;
  minHeight?: number;
  provenance?: RuntimeProvenance;
}

export interface FrameComponentDef extends BaseComponentDef {
  kind: 'frame';
  chars: FrameChars;
  tokens: {
    border: string;
    fill: string;
    title?: string;
    text?: string;
  };
  padding?: DesignPadding;
}

export interface TextInputComponentDef extends BaseComponentDef {
  kind: 'text-input';
  chars: FrameChars;
  tokens: {
    border: string;
    fill: string;
    text: string;
    placeholder: string;
    cursor?: string;
  };
  padding?: DesignPadding;
  multiline?: boolean;
}

export interface CustomModuleComponentDef extends BaseComponentDef {
  kind: 'custom-module';
  moduleKind: string;
  inputShape?: string;
  breakpointBehavior?: string;
}

export type RuntimeComponentDef = FrameComponentDef | TextInputComponentDef | CustomModuleComponentDef;

export type DesignActionKind = 'focusInput' | 'submitQuery' | 'openSection' | 'openRead' | 'navigate' | 'custom';

export interface DesignAction {
  kind: DesignActionKind;
  target?: string;
  route?: string;
  payload?: Record<string, unknown>;
}

export interface DesignInteraction {
  id: string;
  action: DesignAction;
  provenance?: RuntimeProvenance;
}

export interface FigMeRuntimeMetadata {
  manifest?: RuntimeManifestMetadata;
  tokens?: Record<string, DesignStyleDef>;
  designFamily?: string;
  packageVersion?: string;
  sourceRefs?: string[];
}

export interface LegacyFigMeRuntimeMetadata extends FigMeRuntimeMetadata {
  /** @deprecated Migration input only. Runtime authoring now lives on page.regions. */
  components?: Record<string, RuntimeComponentDef>;
  /** @deprecated Migration input only. Runtime authoring now lives on page.regions. */
  bindings?: Record<string, DesignBinding>;
  /** @deprecated Migration input only. Runtime authoring now lives on page.regions. */
  interactions?: Record<string, DesignInteraction>;
  /** @deprecated Migration input only. Runtime authoring now lives on page.regions. */
  annotations?: Record<string, RuntimeAnnotation>;
}

export interface RuntimeSemanticsExport {
  manifest: DesignManifest;
  tokens: Record<string, DesignStyleDef>;
  components: DesignComponentDef[];
  screens: DesignScreenSpec[];
  bindings: Record<string, DesignBinding>;
  interactions: Record<string, DesignPackageInteraction>;
}

export interface RuntimeInferenceOptions {
  pageIds?: string[];
  strategy?: 'aggressive';
}

export interface RuntimeExportOptions {
  includeRenderOracle?: boolean;
}

export interface RuntimeValidationOptions {
  requireRenderOracle?: boolean;
}
