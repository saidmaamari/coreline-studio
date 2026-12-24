# Coreline Studio

Local-first drillhole data management, mapping and 3D geology modelling, in the browser.
**No login. No upload. Works offline once open.** Your files are read and processed on your own computer.

## Open it

Use it online at the hosted link, or run `npm run build` and double-click `dist/index.html` (Chrome, Edge, Safari or Firefox). The whole app is one file: no install, no server, no internet needed.

Then either click **Explore the demo project** or **Add my data** (or drag files onto the window).

## What it does

| Area | Features |
|---|---|
| **Import** | CSV / TXT / TSV / XLSX. Collars, surveys, assays, lithology/logging (any interval table). Auto-detects table type and column names (`HoleID/BHID`, `East/X`, `RL/Elev`, `From/To`…), delimiters, below-detection values (`<0.01` → half DL), over-range values (`>10` → 10), decimal commas, positive-down dips. |
| **Data management** | Projects stored in this browser (IndexedDB). Save/open `.coreline.json` project files to back up or move between computers. Validation report (overlaps, beyond-EOH, missing collars, bad surveys). Statistics. CSV export, including desurveyed XYZ. |
| **Map** | Plan view of collars and hole traces coloured by any field; draw a section line; optional section: press **Draw section** (View) and drag across the map, then drag the handles to change width and ends; optional online basemaps (satellite / OSM, off by default; only map pictures are fetched; their provider can see the area you look at, not your holes or grades). |
| **Map layers** | Add your own **drone DEM** and **orthophoto** (GeoTIFF, including COGs; lat/lon or another UTM zone is reprojected) and **DXF** lines (lines, polylines, arcs, 3D faces such as pit shells). The DEM becomes the topography everywhere: shaded relief on the map, real terrain in 3D, the ground line on sections, and the surface that clips models. Orthophotos drape over the terrain; DXF lines show on the map, in 3D, and where they cut sections and level plans. Big files are downsampled in the browser and nothing is uploaded. Try `example-data/demo_ortho.tif` and `demo_pit_shell.dxf` on the demo project. |
| **3D** | Hole traces as coloured tubes, collar labels, topography from collar RLs or your DEM, coordinate box, view cube, vertical exaggeration, cut to a bench or flitch with extra metres above and below, section-corridor clipping, click-to-inspect intervals, PNG export. |
| **Sections & level plans** | Cross-section with ± corridor width, step forward/back, rotate; level plan at any RL. Two columns per hole (e.g. Cu + Lith), intercept annotations, model slice behind. |
| **Downhole log** | Strip log of every categorical and numeric field, collar info, intercepts, "section through this hole". |
| **Intercepts** | Significant-intercept calculator (cut-off, min length, max internal dilution, "including" higher grade) → `12m @ 1.24 % from 48m, incl. …`. CSV export. |
| **One window** | Tools as icons under seven tabs on top (Project, General, View, Solids, Geology, Mine, Layout), each with a tooltip. Everything in the project as a layer list on the left, with ticks, colours and the settings of the selected layer. The open tool on the right. |
| **Level bar** | At the bottom: X, Y, Z and the block grade under the pointer, the bench list, its flitches once a bench is picked, arrows (or Page Up / Page Down) to step by the metres you set, and the 3D cut. |
| **Pointer** | Left: click to select, or drag a box (left to right takes what is fully inside, right to left takes what it touches; Shift adds). Right: slide the view. Wheel: press and drag to move the map or turn the 3D view, scroll to zoom. On a trackpad, Cmd (Ctrl on Windows) and drag does the same as the wheel. |
| **Way out of any mode** | Everything switched on (tool, block model, level, 3D cut, hidden layers) shows as a chip beside the view tabs; click it to leave, or use **Reset view**. Esc steps out of drawing, selection and the open tool. |
| **Delete and undo** | Delete or Backspace removes whatever is selected: section line, area, planned hole, layer or model. Drill holes ask first. Ctrl/Cmd+Z, or the Undo button, brings it back. |
| **Copy, cut, move** | Copy, cut, paste, duplicate, move and turn areas, planned holes, solids and CAD files, from the **General** tab or with Ctrl/Cmd+C, X, V and D. Block models can be copied, but keep their place. Drill holes are measured data, so they cannot be copied or moved. |
| **Query** | Volume, tonnes and grade of an area, a solid or a whole model, per material class. Density comes from the block model, or is one value you write. Ground without blocks is shown apart. CSV export. **Distance** measures length, direction and rise on the map. |
| **Solids** | Make solids in the app: raise an outline between two levels, link areas drawn on different levels, or wrap the blocks above a cut-off or of one rock type. Turn them into blocks, or save them as DXF faces. |
| **Project settings** | Coordinate system, bench height, flitches and their names, planned hole and dig block names, company and author for map sheets, theme. |
| **Place holes** | Click the map to place holes, drag to move them, or fill an area with a pattern. Export collar and survey CSV with either dip sign. |
| **Start empty** | Open the app without importing anything. The Layers panel starts empty: add your own layers, name them anything, and put any number of datasets of any supported type in each. Rename, move (drag, or **In layer**) or leave datasets outside every layer. |
| **Block models and solids** | Blocks from **CSV** with all their columns, or closed solids from **DXF** or **OBJ**, turned into blocks with their volumes checked. Leapfrog, Datamine, Surpac and similar can all export one of these; their own project files are closed formats and cannot be read. |
| **Adding holes** | Holes go into a new dataset you name, or into one you have. Samples join the matching table, units are converted, and new lab columns are added. If a hole name is already used in another dataset, you choose to update it or keep both. |
| **Volumes of one model** | Data > **Block model** lists volume and average grade of every material, rock type and other column of one model together, for a bench, a flitch, an area or the whole model, with grade inside each rock type and one row per bench. Tonnes when the model has density. Saves as CSV. |
| **Compare** | Optional. Pick any two models and any column of each, and say which is the reserve model and which the grade control model, or write your own words. If the two hold different things (such as lithology against Cu) you get a note, never a stop. |
| **Block models** | A model holds several columns on the same blocks: grades, rock types, weathering, anything in the file. Build one from your holes, or import it. Pick the column to show in the layer list. Rotated models are read when they are turned about the vertical (azimuth or bearing): the angle comes from the block positions, so files need real-world block centres. Models tilted by dip, plunge or pitch are not read. |
| **Compare** | Two models on data both of them hold, as maps or in 3D, side by side or one at a time from the same point of view. Exact volumes and grade per material class, or volumes per rock type, inside any area, by flitch or bench. Only ground that both models have is counted unless you choose otherwise. Tonnes only when a model has density. The 3D comparison can go on a layout. |
| **Areas** | An outline with a top and a bottom, shown on the map, in 3D and on sections. Hole log and Data can show only what is inside one. |
| **Layout** | Tabs at the bottom switch between **Model** and your layouts, as in CAD. Start from two models with a table, one map, or a blank page; it opens on the ground and level of the model window. Add, move and resize maps, titles, legends, scales, north arrows, tables, pictures and frames; each map has its own model, scale and layers, and the legend can use your own names. A4 to A1, portrait or landscape, saved as PDF or image. A dig plan DXF for survey comes from Compare or Mine. |
| **Models** | Tick the data to model in one list; everything shares the same blocks. Holes take the colours of the data shown. **Grades**: ordinary kriging with automatic variogram fit, or IDW. The direction of the ore is found by predicting each hole from its neighbours, no hole can decide a block alone, and blocks stop where the drilling stops. In 3D each material is its own solid, so waste has a hole where the ore is. **Geology model**: implicit modelling by default: every logged contact becomes a zero point of a signed-distance field per unit, fitted with a smooth radial basis function (compact Wendland kernel, equivalent to dual kriging) and solved with conjugate gradients, so contacts come out smooth like Leapfrog; a contact smoothness slider lets surfaces relax over noisy logging. The classic indicator (probability) model is still available. **Auto-fit orientation**: learns trend/plunge/shape of the mineralisation from your data (PCA of declustered high values). Topography masking, max-reach limit, top-cut, compositing, smooth surfaces, block display, indicative grade–tonnage, block model CSV + solids OBJ export. Runs in a background thread; ~1–3 s for 200k blocks. |
| **Structures** | Load oriented-core measurements (hole, depth, alpha, beta, type, or dip and dip direction). Alpha/beta are converted to true dip and dip direction using your surveys (bottom-of-hole reference, beta clockwise looking down-hole). Lower-hemisphere equal-area stereonet of poles, mean orientation and consistency per set, discs on the holes in 3D, apparent-dip ticks on sections and strike ticks on level plans, CSV export. |
| **Calculated fields** | Copper equivalent (from your prices and recoveries), ratios, or any formula over a table's columns (`+ - * / ^`, `log10`, `sqrt`, `min`, `max`…). New fields work everywhere: colouring, models, intercepts, analysis, and are recalculated after edits. |
| **Secondary data** | Tick to draw a second field as a thinner strip beside each hole (3D) or on its left (sections), with its own colours / cut-offs. |
| **Data & analysis** | **Original data**: read-only tables, for everything or only what is inside one area, with an Edit toggle (confirm → edit cells / delete rows → Save or Discard). **Analysis**: grade split by rock type (or any logged field) with box plots, histogram, share of metal, and automatic findings. **Intercepts**: explained, CSV export. **QA/QC**: load a QC file → CRM control charts (±2/3 SD from your certificates), blanks vs limit, field/coarse/pulp duplicate scatter, failed batches and the holes they affect. |
| **Saving** | Everything (data, colours, models, QC) autosaves in this browser, see "✓ Saved" at the top. **Save to file** writes one file with all of it; open it on any computer from the project name, top left. |
| **Styling** | Pick colours per lithology code, ramps/min/max/log for grades; every view updates instantly. Light / dark / auto theme (button top-right, remembered). |

> Models are **visual, indicative interpretations**, not Mineral Resource estimates.

## Data format (minimum)

Only collars are needed to see drill holes. The import window lists what each file needs and says what you will see before anything is added.

| File | Needs | Can also have | What you see |
|---|---|---|---|
| **Collars** | HoleID, Easting, Northing | Elevation, Depth, Azimuth, Dip, any other columns | Where holes start, and a straight line for their length. No azimuth or dip: vertical. No depth: the deepest sample or survey is used. No elevation: 0 m |
| **Survey** | HoleID, Depth, Dip | Azimuth | The real path of the hole |
| **Assays, logging** *(any number of tables)* | HoleID, From, To | Any numeric or text columns; the collar's Easting, Northing and Elevation on every row, in place of a collar file | Holes coloured by grade or rock |
| **Block model** (.csv) | X, Y, Z of block centres, one column of data | Block sizes, density | Blocks in 3D with volumes; tonnes with density |

Extra collar columns that describe a whole hole, such as blast hole assays, can colour it from top to bottom.

See `example-data/` for a complete synthetic Cu-Au dataset (narrow, steep ore shoots in barren rock).

## Privacy

- Everything runs in the browser tab. There is no backend.
- Projects live in the browser's IndexedDB on this computer (clearing site data deletes them, so keep a project file as backup).
- Once the page is loaded, the only network requests are optional basemap tiles, and only if you switch a basemap on. The provider (Esri or OpenStreetMap) then sees your IP address and which area you look at, so leave it off if the location is confidential. It is off again in every project you open.
- Loading the website, like any website, shows the host (Cloudflare) your IP address. The support page loads Ko-fi; the app itself never does.
- Projects are not encrypted in the browser: anyone who uses the same browser profile can open them. Files you save include the company and author names from Settings.
- Project files from others are checked when opened. The built page also carries a security policy that lets only its own code run and blocks every address except the two map providers.

## Support

Coreline Studio is free. If it helps you, you can [support it here](https://coreline-studio.uk/support) ☕

## Hosting it as a website (free)

The app is static. There is no server and no database. Users' data never reaches the website: it is read, processed and saved in their own browser.

**Cloudflare (recommended)**
1. Push this folder to a GitHub repository.
2. Cloudflare dashboard → Workers & Pages → Create → Pages → *Connect to Git* → pick the repo.
3. Build command: `npm ci && npm run build` · Build output directory: `dist` · Node version 20+ (set `NODE_VERSION=22` under Environment variables if needed).
4. Every push to `main` redeploys automatically. You get `https://<project>.pages.dev`; add a custom domain under *Custom domains* if you buy one.

`public/_headers` adds security headers (Content-Security-Policy etc.). The only outside requests the app allows are the optional basemap tiles; the separate support page embeds the Ko-fi panel.

## For developers

```bash
npm install
npm run dev        # local dev server with hot reload
npm test           # unit tests (desurvey, intercepts, import mapping, kriging, surface nets)
npm run build      # → dist/index.html (single self-contained file)
npm run demo       # rebuild the two demo models (src/demo/models.ts) after changing the demo or the engine
```

Stack: TypeScript (strict) + Vite, Three.js (3D), Leaflet (map), PapaParse + read-excel-file (import), proj4 (UTM → lat/lon for basemaps). No UI framework.

```
src/core/      desurvey (minimum curvature), compositing, intercepts, validation, colours, CRS
src/io/        file parsing, auto column mapping, exports
src/model/     modelling engine (kNN index, kriging, IDW, indicator model, surface nets, PCA) + Web Worker
src/views/     map, 3D, section/level, downhole log, data tables
src/ui/        import wizard, model builder, legends, DOM helpers
src/store/     IndexedDB persistence + project files
```

### Why TypeScript and not Rust/WASM (yet)

The compute-heavy part (`src/model/engine.ts`) is already written on flat typed arrays and runs in a Web Worker, so it uses little memory and no GPU beyond basic WebGL for drawing. It is isolated behind one function (`runModel`) so it can be swapped for a Rust → WebAssembly module later without touching the UI. That is worthwhile once datasets reach millions of samples or multi-million-block grids.

## Ideas for next steps

- Rust/WASM engine for very large grids; implicit (RBF) contact surfaces for stratigraphy
- Structural data (alpha/beta → planes on traces), downhole geophysics
- Multi-element ratios and calculated fields; QA/QC (standards, blanks, duplicates)
- Optional desktop wrapper (Tauri) for very large projects

## Licence

Open source under the [MIT licence](LICENSE).
