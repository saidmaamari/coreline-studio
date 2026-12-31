// Domain types for Coreline Studio. Everything lives in the user's browser.

import type { Blast } from './blast';
import type { PitPlan as PitDesign } from './pitDesign';

export type CellValue = number | string | null;

/** Drill holes that belong together, under a name the user gives them. */
export interface HoleSet { id: string; name: string }
/** A layer the user makes and names. It holds datasets of any kind (see arrange.ts for how they are written). */
export interface Layer { id: string; name: string; items: string[] }

export interface Collar {
  /** Dataset these holes belong to (see HoleSet). */
  set?: string;
  /** Only in projects and demo data from before datasets had names. */
  team?: 'exp' | 'gc';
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
  /** Readings every few centimetres, drawn as a line on the log. */
  curve?: boolean;
}
/** A picture of the core between two depths. `data` is a JPEG. */
export interface CorePhoto { id: string; holeId: string; from: number; to: number; name: string; w: number; h: number; data: Uint8Array }

export interface ProjectStyle {
  categoryColors: Record<string, Record<string, string>>; // column -> value -> #hex
  numericRanges: Record<string, NumericStyle>;
  /** Structure type -> colour picked by the user. */
  structureColors?: Record<string, string>;
  /** Colour of the ground estimated from collars. Missing = the app's own. */
  ground?: string;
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
  /** Material names for the classes (same order as colors), used by Query and Layout. */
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

/** An outline with a top and a bottom (project coordinates). Dig blocks are areas with `dig`; areas without it come from earlier versions and are kept. */
export interface Area {
  id: string;
  name: string;
  outline: [number, number][];
  /** Bottom and top elevation. Missing = not limited, so it follows the picked level or the whole model. */
  lo?: number;
  hi?: number;
  /** Switched off in the layer list. */
  hidden?: boolean;
  /** A dig block, and where it is sent. */
  dig?: 'ore' | 'waste';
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
  /** The blast pattern it was made for. */
  blast?: string;
}

/** General project settings. */
export interface ProjectSettings {
  /** Put in front of dig block numbers, e.g. RAK. */
  digPrefix?: string;
  /** What dig blocks are counted on: a block model, its column, and the grade that ore starts at. */
  digModel?: string;
  digField?: string;
  digFrom?: number;
  preparedBy?: string;
  company?: string;
  holePrefix?: string;
  holeDepth?: number;
  holeType?: string;
  /** Tonnes per cubic metre used where a block model has no density of its own. */
  density?: number;
  /** Degrees added to every azimuth of the drill holes, such as the magnetic declination. */
  magnetic?: number;
  /** How the orebody lies, for the true width of intercepts. */
  oreDip?: number;
  oreDipDir?: number;
}
/** Points known both in the mine grid (x, y) and in a map system (e, n). `base` is that system. */
export interface MineGrid { base: string; points: { name: string; x: number; y: number; e: number; n: number }[] }

/** A vertical section: a line on the map from A to A', and how far on both sides holes are taken along. */
export interface SectionDef {
  cx: number;
  cy: number;
  /** Direction of the line from A to A', degrees. */
  azimuth: number;
  halfLength: number;
  halfWidth: number;
  /** The saved section this is, if it was saved. */
  id?: string;
}
export interface SavedSection extends SectionDef { id: string; name: string; /** Sections made together at a fixed spacing have the same one. */ series?: string }

/** One thing on a layout page. Position and size in millimetres from the top left of the paper. */
interface OnPage { id: string; x: number; y: number; w: number; h: number }
export type MapPart = 'blocks' | 'grid' | 'coords' | 'design' | 'areas' | 'labels' | 'holes' | 'holeNames' | 'planned';
export interface LayoutMap extends OnPage {
  type: 'map';
  /** Block model drawn, or '' for none. */
  model: string;
  /** Which of the model's columns is drawn; missing = the one on screen. */
  attr?: string;
  /** Follow the page's area at the best standard scale; otherwise cx, cy and scale are the user's. */
  fit: boolean;
  cx: number; cy: number;
  /** 1 : scale */
  scale: number;
  show: Record<MapPart, boolean>;
}
export type SectionPart = 'blocks' | 'grid' | 'coords' | 'ground' | 'design' | 'holes' | 'holeNames' | 'planned' | 'intercepts';
/** A saved section drawn at a true scale. cx is metres along the line from its middle, cy the elevation in the middle of the frame. */
export interface LayoutSection extends OnPage { type: 'section'; section: string; model: string; attr?: string; fit: boolean; cx: number; cy: number; scale: number; show: Record<SectionPart, boolean> }
export interface LayoutText extends OnPage { type: 'text'; text: string; /** Letter height, mm. */ size: number; bold: boolean; align: 'left' | 'center' | 'right'; frame: boolean }
export interface LayoutLegend extends OnPage { type: 'legend'; title: string; /** Map it explains; '' = the first map. */ map: string; /** The user's own wording, by class number or rock code. */ names: Record<string, string>; ranges: boolean; frame: boolean }
export interface LayoutScale extends OnPage { type: 'scale'; map: string; style: 'bar' | 'text' | 'both'; /** Metres shown; 0 = chosen to fit. */ length: number }
export interface LayoutNorth extends OnPage { type: 'north'; style: 'arrow' | 'compass' | 'simple' }
export interface LayoutTable extends OnPage { type: 'table'; /** Only for earlier versions of the app. */ models: 'a'; /** The model it counts; missing = the first one. */ model?: string; /** Column counted; missing = the same as the first map. */ attr?: string; tonnes: boolean; frame: boolean }
export interface LayoutPicture extends OnPage { type: 'picture'; src: string; frame: boolean }
export interface LayoutFrame extends OnPage { type: 'frame'; line: number }
export type LayoutItem = LayoutMap | LayoutSection | LayoutText | LayoutLegend | LayoutScale | LayoutNorth | LayoutTable | LayoutPicture | LayoutFrame;
export type PaperSize = 'A4' | 'A3' | 'A2' | 'A1';
export interface Layout {
  id: string; name: string; paper: PaperSize; portrait: boolean;
  /** Ground the maps and the table cover: an area id, 'all', or '*' for the default: what the model window showed. */
  area: string;
  /** Model window when the page was made: min x, min y, max x, max y. */
  view?: [number, number, number, number] | null;
  /** Level kept for this page; null follows the level bar. */
  level: { lo: number; hi: number } | null;
  items: LayoutItem[];
}

export type ToolKey = 'plan' | 'model' | 'query' | 'averages' | 'checks' | 'forecast' | 'surveys' | 'draw' | 'events' | 'dig' | 'surface' | 'contours' | 'cut' | 'cutsurface' | 'pitdesign' | 'blast' | 'pit' | 'schedule';

/** What the user chose for the averages by level. Everything missing is worked out from the data. */
export interface AveragesView {
  /** holes, set:<id> or model:<id>; missing = what is on screen. */
  from?: string;
  /** Whole benches instead of flitches. */
  bench?: boolean;
  /** Blocks count by volume although the model has a density. */
  volume?: boolean;
  /** Columns the user ticked or unticked, by field. */
  columns?: Record<string, boolean>;
  /** Written for earlier versions, which open the panel by themselves without it. */
  open?: boolean;
}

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
  /** One colour all over instead of colours by height. */
  plain?: boolean;
  /** The one colour. Kept while colours by height are shown. */
  color?: string;
  /** Colour set by height. Missing = natural greens and tans. */
  ramp?: RampName;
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
  /** The pit design these lines and faces were made from. */
  pit?: PitDesign;
  /** Its lines are lines of equal height, with their level written on the map. */
  heights?: boolean;
}

export interface SurfaceSample { name: string; x: number; y: number; /** null: it lies on the ground. */ z: number | null; values: Record<string, CellValue> }
/** Samples taken at the surface, such as soil, rock chips or a trench. Style refs use the layer's id as the table. */
export interface PointsLayer extends MapLayerBase {
  kind: 'points';
  columns: IntervalTable['columns'];
  rows: SurfaceSample[];
  /** Column that colours them; missing = one plain colour. */
  field?: string;
  /** Drawn larger or smaller than usual; missing = 1. */
  size?: number;
  names?: boolean;
}

export type MapLayer = DemLayer | ImageLayer | LinesLayer | PointsLayer;

/** What the best pit limit is worked out with. */
export interface PitPlan {
  /** Block model, by id. Missing = the one on screen. */
  model?: string;
  products: { /** Column of the model. */ field: string; /** Unit of the grades, when the column has none. */ unit?: string; price: number; per: string; /** Per the same unit as the price. */ selling: number; /** Percent. */ recovery: number }[];
  mining: number; deeper: number; plant: number;
  /** Percent. */
  loss: number; dilution: number;
  /** Wall angles, degrees: north, east, south, west. */
  walls: [number, number, number, number];
  /** Each wall has its own angle. */
  sides?: boolean;
  /** 'blocks' = top of the model, 'holes' = through the collars, or the id of a surface. Missing = the app picks. */
  ground?: string;
  /** How many blocks are joined, as '2x2x1'. Missing = the app picks. */
  join?: string;
  /** Prices and costs are still the examples of the app. */
  example?: boolean;
  /** Part of the price of the pit that was chosen. Missing = the best one. */
  share?: number;
  /** Surface that shows the chosen pit. */
  layer?: string;
}
export interface SchedulePlan {
  /** Surface of a designed pit, by id. Missing = the best pit limit. */
  pit?: string;
  unit: 'month' | 'quarter' | 'year';
  /** First month, as 2027-01. */
  start: string;
  /** Tonnes in a period; missing = the app's suggestion. 0 for ore = no limit. */
  ore?: number; total?: number;
  /** Other limits for single periods, by number from 0. */
  own?: Record<string, { ore?: number; total?: number }>;
  stages: number;
  /** Side where each bench starts, azimuth. */
  from: number;
  /** Discount rate, percent a year. */
  rate: number;
  /** Lowest ore grade, for a designed pit. */
  cutoff?: number;
  /** Surface that shows the pit at the end of a period. */
  layer?: string;
}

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
  photos?: CorePhoto[];
  /** Map layers the user added: drone DEM, orthophoto, DXF lines. */
  mapLayers?: MapLayer[];
  /** Only in a stored project: its surface samples, which join the map layers when it opens. */
  sampleLayers?: PointsLayer[];
  /** The user's own layers, in order. Missing = saved before there were any. */
  layers?: Layer[];
  holeSets?: HoleSet[];
  /** The user's names for planned holes and structures. */
  names?: { planned?: string; structures?: string };
  benching?: Benching;
  settings?: ProjectSettings;
  /** Where `crs` comes from when it is a mine grid. */
  grid?: MineGrid;
  areas?: Area[];
  planned?: PlannedHole[];
  /** Blast patterns; their holes are in `planned`. */
  blasts?: Blast[];
  layouts?: Layout[];
  /** Reserve model, grade control and plant, month by month. */
  months?: import('./months').Months;
  /** Sections the user saved, by name. */
  sections?: SavedSection[];
  /** Views the user saved, by name. */
  views?: import('./savedView').SavedView[];
  pit?: PitPlan;
  schedule?: SchedulePlan;
  /** Last view settings, restored when the project opens. */
  ui?: { mode?: 'explore' | 'models'; activeModelId?: string | null; displayField?: string | null; secondary?: string | null; showHolesWithModel?: boolean; holesWithModel?: HolesWithModel; tool?: ToolKey | null; slice?: { lo: number; hi: number } | null; /** Working plane, when it is on. */ workZ?: number; hiddenClasses?: string[]; tonnes?: boolean; averages?: AveragesView; /** Only in projects from when two models could be compared. */ compare?: { a?: string | null; b?: string | null; tonnes?: boolean }; inArea?: string | null; showHoles?: boolean; showGcHoles?: boolean; hiddenSets?: string[]; values?: { on: boolean; fields: FieldRef[] | null; depths: boolean }; showStructures?: boolean; hiddenStructures?: string[]; /** Lines of the saved sections on the map. */ sectionLines?: boolean };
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
  /** What sort of problem: the heading it is listed under. */
  kind: string;
  /** Depth in the hole. */
  at?: number;
  /** The drawing it is about, and what its coordinates must be multiplied by to fit the rest. */
  layer?: string;
  scale?: number;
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
