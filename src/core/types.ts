// Domain types for Coreline Studio. Everything lives in the user's browser.

export type CellValue = number | string | null;

export interface Collar {
  holeId: string;
  x: number; // Easting
  y: number; // Northing
  z: number; // Elevation / RL
  depth: number; // Total depth (EOH)
  azimuth: number | null; // Used when no survey exists
  dip: number | null; // Negative = downward
  extra: Record<string, CellValue>;
}

export interface SurveyStation {
  holeId: string;
  depth: number;
  azimuth: number;
  dip: number; // Negative = downward (normalised on import)
}

export type ColumnKind = 'numeric' | 'categorical';

export interface IntervalRow {
  holeId: string;
  from: number;
  to: number;
  values: Record<string, CellValue>;
}

export interface IntervalTable {
  id: string;
  name: string; // e.g. "Assays", "Lithology"
  role: 'assay' | 'lithology' | 'other';
  columns: { name: string; kind: ColumnKind; unit?: string }[];
  rows: IntervalRow[];
}

export interface ProjectStyle {
  categoryColors: Record<string, Record<string, string>>; // column -> value -> #hex
  numericRanges: Record<string, NumericStyle>;
}

export interface NumericStyle {
  min: number;
  max: number;
  log: boolean;
  ramp: RampName;
  /** 'ramp' = smooth colour ramp; 'classes' = user cut-offs with a colour per bin */
  mode?: 'ramp' | 'classes';
  /** ascending cut-offs */
  breaks?: number[];
  /** breaks.length + 1 colours: [below first cut-off, ≥ breaks[0], ≥ breaks[1], …] */
  colors?: string[];
}

export type RampName = 'geo' | 'turbo' | 'viridis' | 'heat' | 'grey';

/** What drill holes show while a model is on screen: nothing, the model's own field, or other data only. */
export type HolesWithModel = 'off' | 'model' | 'other';

export interface Project {
  id: string;
  name: string;
  crs: string | null; // proj4 definition or EPSG code key (null = local grid)
  collars: Collar[];
  surveys: SurveyStation[];
  tables: IntervalTable[];
  style: ProjectStyle;
  /** Saved models (see ModelEntry in state.ts) — restored when the project opens. */
  models?: unknown[];
  /** QA/QC: imported control samples + CRM certificates. */
  qc?: QcData;
  /** Last view settings, restored when the project opens. */
  ui?: { mode?: 'explore' | 'models'; activeModelId?: string | null; displayField?: string | null; secondary?: string | null; showHolesWithModel?: boolean; holesWithModel?: HolesWithModel };
  created: number;
  updated: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Desurveyed hole: stations along the path (measured depth + 3D position). */
export interface HolePath {
  holeId: string;
  md: Float64Array;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  depth: number;
}

/** Reference to a column in a table: "<tableId>::<column>". */
export type FieldRef = string;

export function fieldRef(tableId: string, column: string): FieldRef {
  return `${tableId}::${column}`;
}

export function parseFieldRef(ref: FieldRef): { tableId: string; column: string } | null {
  const i = ref.indexOf('::');
  if (i < 0) return null;
  return { tableId: ref.slice(0, i), column: ref.slice(i + 2) };
}

export interface Sample3D {
  holeId: string;
  from: number;
  to: number;
  x: number;
  y: number;
  z: number;
  value: CellValue;
}

export interface Intercept {
  holeId: string;
  from: number;
  to: number;
  length: number;
  grade: number;
  gramMetres: number;
  includes: Intercept[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  table: string;
  holeId: string | null;
  message: string;
}

export type QcType = 'crm' | 'blank' | 'field-dup' | 'coarse-dup' | 'pulp-dup' | 'other';

export interface QcSample {
  sampleId: string;
  batch: string | null;
  holeId: string | null;
  type: QcType;
  crm: string | null; // CRM name for crm rows
  original: string | null; // original sample id for duplicates
  values: Record<string, number | null>; // element -> value
}

export interface CrmCert {
  name: string;
  element: string;
  value: number;
  sd: number;
}

export interface QcData {
  source: string;
  elements: string[];
  samples: QcSample[];
  /** Values of original samples by sample id (from the QC file or the assay tables) */
  originals: Record<string, Record<string, number | null>>;
  certs: CrmCert[];
  blankLimit: Record<string, number>;
}
