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
  columns: { name: string; kind: ColumnKind; unit?: string; /** Calculated field: formula over other columns of this table. */ formula?: string }[];
  rows: IntervalRow[];
}

export interface ProjectStyle {
  categoryColors: Record<string, Record<string, string>>; // column -> value -> #hex
  numericRanges: Record<string, NumericStyle>;
  /** Structure type -> colour picked by the user. */
  structureColors?: Record<string, string>;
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
  /** Material names for the classes (same order as colors), used by Compare and Layout. */
  names?: string[];
}

/** Bench layout: base is any bench floor; every bench is split into equal flitches. */
export interface Benching {
  height: number;
  flitches: number;
  base: number;
  /** How flitches are called: by floor elevation (485, 480) or upper and lower (480-U, 480-L; two flitches only). */
  naming?: 'rl' | 'ul';
}

/** Outline drawn on the map (project coordinates). Also used as a dig block. */
export interface Area {
  id: string;
  name: string;
  outline: [number, number][];
}

/** A hole planned on the map; not drilled yet, so it is kept apart from the drill data. */
export interface PlannedHole {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  depth: number;
  azimuth: number;
  dip: number; // negative = down
  type: string;
  color: string;
}

/** General project settings. */
export interface ProjectSettings {
  /** Put in front of dig block numbers, e.g. RAK. */
  digPrefix?: string;
  preparedBy?: string;
  company?: string;
  holePrefix?: string;
  holeDepth?: number;
  holeType?: string;
}

export type ToolKey = 'plan' | 'model' | 'compare' | 'layout';
export interface CompareSetup { a: string | null; b: string | null; area: string; tonnes: boolean }

export type RampName = 'geo' | 'turbo' | 'viridis' | 'heat' | 'grey';

/** What drill holes show while a model is on screen: nothing, the model's own field, or other data only. */
export type HolesWithModel = 'off' | 'model' | 'other';

/** One structural measurement: alpha/beta from oriented core, or a true dip/dip direction. */
export interface StructureRow {
  holeId: string;
  depth: number;
  alpha: number | null;
  beta: number | null;
  dip: number | null;
  dipDir: number | null;
  type: string;
}

export interface StructureData {
  source: string;
  rows: StructureRow[];
}

interface MapLayerBase {
  id: string;
  name: string;
  /** Original file name. */
  source: string;
  visible: boolean;
  opacity: number;
  /** Shown under the layer name (e.g. "reprojected from EPSG:4326"). */
  note?: string;
}

/** Elevation grid in project coordinates. Row 0 is the SOUTH edge; z[iy * nx + ix] is the cell centre at (ox + ix*dx, oy + iy*dy). NaN = no data. */
export interface DemLayer extends MapLayerBase {
  kind: 'dem';
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  z: Float32Array;
  zmin: number;
  zmax: number;
}

/** Georeferenced picture (orthophoto), axis-aligned in project coordinates. */
export interface ImageLayer extends MapLayerBase {
  kind: 'image';
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  dataUrl: string;
}

/**
 * CAD lines from a DXF. Vertices of line k are xyz[3*starts[k] .. 3*starts[k+1]).
 * kinds[k]: 0 = open polyline, 1 = closed polyline, 2 = face (triangle/quad from 3DFACE).
 * draped = the file had no elevations (all z = 0), so lines sit on the topography. A NaN z drapes just that vertex.
 */
export interface LinesLayer extends MapLayerBase {
  kind: 'lines';
  xyz: Float64Array;
  starts: Uint32Array;
  kinds: Uint8Array;
  group: Uint16Array;
  groupNames: string[];
  groupColors: string[];
  /** Indexes of DXF layers switched off. */
  hiddenGroups?: number[];
  draped: boolean;
  bbox: [number, number, number, number, number, number];
}

export type MapLayer = DemLayer | ImageLayer | LinesLayer;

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
  /** Oriented-core structural measurements (veins, faults, bedding...). */
  structures?: StructureData;
  /** Map layers the user added: drone DEM, orthophoto, DXF lines. */
  mapLayers?: MapLayer[];
  benching?: Benching;
  settings?: ProjectSettings;
  areas?: Area[];
  planned?: PlannedHole[];
  /** Last view settings, restored when the project opens. */
  ui?: { mode?: 'explore' | 'models'; activeModelId?: string | null; displayField?: string | null; secondary?: string | null; showHolesWithModel?: boolean; holesWithModel?: HolesWithModel; tool?: ToolKey | null; slice?: { lo: number; hi: number } | null; hiddenClasses?: string[]; compare?: CompareSetup; showHoles?: boolean; showStructures?: boolean; hiddenStructures?: string[] };
  /** Only on the demo project. */
  demoVersion?: number;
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
