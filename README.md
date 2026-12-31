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
| **Data management** | Projects stored in this browser (IndexedDB). Save/open `.coreline.json` project files to back up or move between computers. **Check data** (Geology) lists what looks wrong after an import: overlaps, gaps, samples below the hole, missing collars, sudden bends, collars off the ground, drawings in feet. Click one to go to it. Statistics. CSV export, including desurveyed XYZ. |
| **Map** | Plan view of collars and hole traces coloured by any field; draw a section line; optional section: press **Draw section** (View) and drag across the map, then drag the handles to change width and ends; optional online basemaps (satellite / OSM, off by default; only map pictures are fetched; their provider can see the area you look at, not your holes or grades). |
| **Map layers** | Add your own **drone DEM** and **orthophoto** (GeoTIFF, including COGs; lat/lon or another UTM zone is reprojected) and surfaces and lines from **Deswik** (.duf) or **DXF** files (lines, polylines, arcs, 3D faces such as pit shells). The DEM becomes the topography everywhere: shaded relief on the map, real terrain in 3D, the ground line on sections, and the surface that clips models. Select it in the layer list to choose its colours: one colour, or a colour set by height. Orthophotos drape over the terrain; DXF lines show on the map, in 3D, and where they cut sections and level plans. Big files are downsampled in the browser and nothing is uploaded. Try `example-data/demo_ortho.tif` and `demo_pit_shell.dxf` on the demo project. |
| **3D** | Hole traces as coloured tubes, collar labels, topography from collar RLs or your DEM, coordinate box, view cube, vertical exaggeration, cut to a bench or flitch with extra metres above and below, section-corridor clipping, click a hole or a block to see everything it holds, zoom and turn about what is under the pointer, PNG export. **Fit all** takes in the holes, block model and solids that are switched on. |
| **Sections & level plans** | Cross-section with ± corridor width, step forward/back, rotate; level plan at any RL. Two columns per hole (e.g. Cu + Lith), intercept annotations, model slice behind. Save sections by name, make a series at a fixed spacing, step through them, and put them at scale on a layout. |
| **Downhole log** | Every rock code, grade, geophysics curve (**LAS** files, or a table with Hole ID and Depth) and core photo of a hole, down its length. Choose the columns to show. **Save or print** makes a PDF or a printout for one hole, the holes shown or all of them, each on one page or at a scale. Photos named like `DH001_12.0-15.0.jpg` find their place by themselves. |
| **QGIS and Google Earth** | Open and save **shapefile**, **GeoPackage** and **KML / KMZ**: lines, areas and points come in as layers, surface samples or holes; holes, traces, best intercepts, samples and lines go out, in latitude and longitude or the project's coordinates. |
| **Surface samples** | Soil, rock chip and trench samples as points, coloured like assays, with their own legend. Can be gridded into a coloured surface (inverse distance). |
| **True width** | Drill holes > Intercepts estimates the true width of each intercept from the dip and dip direction of the orebody: typed, fitted through the best intercepts, or taken from a structure set. |
| **Methods** | Modelling > Methods writes every setting behind the models on one page, to save as PDF or print. |
| **Lessons** | Data > Lessons: five short guided walks on the demo deposit. |
| **Draw lines** | Modelling > Draw lines draws contacts, faults and ore outlines on a cross-section, a level plan or in 3D. Clicks snap to logged contacts, hole ends and other corners. Corners can be moved, added and deleted. Step to the next section and go on in the same drawing. Outlines on several sections can be joined into one solid, and any drawing can guide the geology model. |
| **Geology model** | Modelling > Geology model puts the logged rocks in order, youngest to oldest: layers, erosion, intrusions, veins and faults, the last rock filling what is left. The app guesses a first order from the logging and you change it. Each event is a surface through the logged contacts and your drawings; younger events cut older ones, and faults move what is older. The result says how much of the logging it agrees with, and which rocks are weakest. |
| **Side by side** | The map, the 3D view and the section on one screen. A hole picked in one is picked and brought into view in the others, and the pointer is marked in all three. |
| **Intercepts** | Significant-intercept calculator (cut-off, min length, max internal dilution, "including" higher grade) → `12m @ 1.24 % from 48m, incl. …`. CSV export. |
| **One window** | Tools as icons under tabs that follow the work: Data, General, View, Drill holes, Modelling, Grade control, Mine design and Layout, each tool in one place and with a tooltip. Everything in the project as a layer list on the left, with ticks, colours and the settings of the selected layer. The open tool on the right. |
| **Level bar** | At the bottom: X, Y, Z and the block grade under the pointer, the bench list, its flitches once a bench is picked, arrows (or Page Up / Page Down) to step by the metres you set, and the 3D cut. |
| **Working plane Z** | Also at the bottom: the height you draw at. Type a level or step it (Shift + Page Up / Page Down). Lines drawn in 3D or on a level plan go in flat at that height, new holes start on it, and new solids, pits and blast patterns take it as their floor. It shows as a grid in 3D and a line on sections, and never changes what is shown. Empty means off. |
| **Pointer** | Left: click to select, or drag a box (left to right takes what is fully inside, right to left takes what it touches; Shift adds). Right: drag to slide the view, or click without moving for a short menu: properties, attribute table, isolate, hide, zoom, measure from here, section here. The same menu opens on any row of the Layers list. Wheel: press and drag to move the map or turn the 3D view, scroll to zoom. On a trackpad, Cmd (Ctrl on Windows) and drag does the same as the wheel. |
| **Saved views** | View > Saved views keeps what you see under a name: where you look from, the level, the columns that give the colours and what is switched on. Go back to one from that button, the layer list or search. |
| **Properties** | Click any solid, polygon, line, surface, block, sample, hole, area or planned hole, on the map, in 3D or on a section: the panel on the right shows its volume, highest and lowest level, lowest and highest X, Y and Z with the size, faces, corners, CAD layer and everything its file holds. In a CAD file a click means that one solid or line; its row in the Layers list means the whole file, and Shift adds more to the sum. An open surface has an area but no volume. **Attribute table** lists every feature of a file, to search, sort and save as CSV. |
| **Way out of any mode** | Everything switched on (tool, block model, level, 3D cut, hidden layers) shows as a chip beside the view tabs; click it to leave, or use **Reset view**. Esc steps out of drawing, selection and the open tool. |
| **Delete and undo** | Delete or Backspace removes whatever is selected: section line, planned hole, layer or model. Drill holes ask first. **Undo and redo** (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z) cover every change to the project. |
| **Copy, cut, move** | Copy, cut, paste, duplicate, move and turn planned holes, solids and CAD files, from the **General** tab or with Ctrl/Cmd+C, X, V and D. Block models can be copied, but keep their place. Drill holes are measured data, so they cannot be copied or moved. |
| **Query** | Volume, tonnes and grade of a solid or a whole model, per material class. Density comes from the block model, or is one value you write. Ground without blocks is shown apart. CSV export. **Distance** measures length, slope, angle, direction and rise on the map, in 3D and on sections. |
| **Mined volume** | Grade control > Mined volume compares two surveys of the ground: m³ mined and filled on each bench, with the tonnes and grade of a block model. CSV export. |
| **Dig blocks** | Grade control > Dig blocks outlines ore and waste on a flitch, on the map; corners snap to the blocks beside. Each outline shows tonnes, average grade, dilution (waste inside an ore outline) or the ore lost in waste, counted on a block model and cut-off you choose. Save a level as **DXF** outlines, corner points or a table in CSV, or print it on a layout. |
| **Pit design** | Mine design > Pit design turns a pit bottom, drawn on the map or taken from a closed line, into benches with a face angle, berm and spiral ramp, up to the ground or a level you choose. Drag the corners and the volume, ore, waste, grade and waste for each tonne of ore follow, bench by bench. Save it as **DXF**, the benches as **CSV**, or the rock inside as a solid. The design stays changeable in the project. |
| **Blast pattern** | Mine design > Blast pattern fills an outline on a bench with blast holes at your burden and spacing, staggered or square. Shows metres to drill, explosive in a hole, for each m³ and for each tonne, and saves the holes with their charges as **CSV**. |
| **Join and cut solids** | Modelling > Join and cut: one solid minus, plus or inside another, such as the ore inside the pit. |
| **Surfaces** | Modelling > Make surface builds a surface from survey points, contour lines, collars or logged contacts. Contours draws lines of equal height with their heights. Cut surface keeps the part above or below another surface, or makes a solid of the ground between them. |
| **Reconciliation** | Grade control > Reconciliation compares, month by month, the ore the reserve model promised, the ore grade control sent and what the plant received: tonnes, grade and metal. The first two are counted from your block models over the dig blocks mined, or between two surveys; the plant numbers are typed. CSV export. |
| **Several block models** | Tick as many block models as you like: they are drawn together on the map, on sections and in 3D. Each can be limited to the blocks that meet conditions on any of its columns, such as Cu from 0.5 and rock type SED. |
| **Best pit limit** | Mine design > Best pit limit finds the pit that earns the most from a block model for your prices, costs and wall angles (Hochbaum's pseudoflow, exact), with pits for lower and higher prices. Shown as a surface, as a model column, DXF and CSV. No ramps, and money is not discounted. |
| **Schedule** | Mine design > Schedule puts the best pit, or a designed pit surface, in months, quarters or years: ore, waste, grade and benches in each, with stages, limits and today's worth. CSV export. |
| **Search** | Ctrl/Cmd+K finds tools, holes, layers, sections and settings by name. |
| **Solids** | Make solids in the app: raise an outline between two levels, link outlines drawn on different levels, or wrap the blocks above a cut-off or of one rock type. Turn them into blocks, or save them as DXF faces. |
| **Project settings** | Coordinate system (searchable, from the EPSG list), a mine grid tied to the map by known points, one magnetic correction for all azimuths, bench height, flitches and their names, planned hole names, company and author for map sheets, theme. |
| **Place holes** | Type the full name of the next hole, or keep the one offered; later holes count on from it. Start them on the ground, on the working plane, at the top of the picked level, or at a level you type. Click the map to place holes, drag to move them, or fill an area with a pattern. The level, depth, dip and position of placed holes can be changed, one by one or many together. **Export holes** writes them for Deswik and other software: lines in 3D (DXF), a flat 2D plan with depth, azimuth and dip written (DXF), and collar and survey tables (CSV) with either dip sign. **Forecast** reads the expected rock, grade and target depth of each planned hole from a block model. |
| **Start empty** | Open the app without importing anything. The Layers panel starts empty: add your own layers, name them anything, and put any number of datasets of any supported type in each. Rename, move (drag, or **In layer**) or leave datasets outside every layer. |
| **Block models and solids** | Blocks from **CSV** of any size with the columns you pick, or closed solids from **DXF** or **OBJ**, turned into blocks with their volumes checked. Leapfrog, Datamine, Surpac and similar can all export one of these; their own project files are closed formats and cannot be read. |
| **Adding holes** | Holes go into a new dataset you name, or into one you have. Samples join the matching table, units are converted, and new lab columns are added. If a hole name is already used in another dataset, you choose to update it or keep both. |
| **Volumes of one model** | **Volumes** (Geology tab, or Data) lists volume and average grade of every material, rock type and other column of one model together, for a bench, a flitch or the whole model, with grade inside each rock type and one row per bench. Tonnes when the model has density. Saves as CSV. |
| **Bench averages** | The weighted average of every column on each flitch or bench, for drill holes (by metres of sample inside the level) or a block model (by tonnes, or by volume). Text such as rock type shows the main one and its share. It opens only when you ask for it, in the Geology tab. Choose the source, flitch or bench, the heights and the columns; click a row to go to that level. Saves as CSV. |
| **Block models** | A model holds several columns on the same blocks: grades, rock types, weathering, anything in the file. Build one from your holes, or import it. Pick the column to show in the layer list. Rotated models are read when they are turned about the vertical (azimuth or bearing): the angle comes from the block positions, so files need real-world block centres. Models tilted by dip, plunge or pitch are not read. |
| **Layout** | Tabs at the bottom switch between **Model** and your layouts, as in CAD. Start from one map with its legend and table, or a blank page; it opens on the ground and level of the model window. Add, move and resize maps, titles, legends, scales, north arrows, tables, pictures and frames; each map has its own model, scale and layers, and the legend can use your own names. A4 to A1, portrait or landscape, saved as PDF or image. |
| **Models** | Tick the data to model in one list; everything shares the same blocks. Holes take the colours of the data shown. **Grades**: ordinary kriging with automatic variogram fit, or IDW. The direction of the ore is found by predicting each hole from its neighbours, no hole can decide a block alone, and blocks stop where the drilling stops. In 3D each material is its own solid, so waste has a hole where the ore is. **Geology model**: implicit modelling by default: every logged contact becomes a zero point of a signed-distance field per unit, fitted with a smooth radial basis function (compact Wendland kernel, equivalent to dual kriging) and solved with conjugate gradients, so contacts come out smooth like Leapfrog; a contact smoothness slider lets surfaces relax over noisy logging. The classic indicator (probability) model is still available. **Auto-fit orientation**: learns trend/plunge/shape of the mineralisation from your data (PCA of declustered high values). Topography masking, max-reach limit, top-cut, compositing, smooth surfaces, block display, indicative grade–tonnage, block model CSV + solids OBJ export. Runs in a background thread; ~1–3 s for 200k blocks. |
| **Structures** | Stereonet with contours; drag on it to pick a set and see its mean plane, click a dot to see it in 3D. Load oriented-core measurements (hole, depth, alpha, beta, type, or dip and dip direction). Alpha/beta are converted to true dip and dip direction using your surveys (bottom-of-hole reference, beta clockwise looking down-hole). Lower-hemisphere equal-area stereonet of poles, mean orientation and consistency per set, discs on the holes in 3D, apparent-dip ticks on sections and strike ticks on level plans, CSV export. |
| **Calculated fields** | Copper equivalent (from your prices and recoveries), ratios, or any formula over a table's columns (`+ - * / ^`, `log10`, `sqrt`, `min`, `max`…). New fields work everywhere: colouring, models, intercepts, analysis, and are recalculated after edits. |
| **Hole values** | View > Hole values writes the imported data of each interval beside the holes, in 3D and on sections: any columns you tick (Cu, Au, rock type...), with the depths they were measured over and a colour for each column. Nothing is averaged or split into metres. Values that have no room wait until you zoom in. |
| **Secondary data** | Tick to draw a second field as a thinner strip beside each hole (3D) or on its left (sections), with its own colours / cut-offs. |
| **Data & analysis** | **Tables**: read-only tables, with an Edit toggle (confirm → edit cells / delete rows → Save or Discard). **Statistics**: probability plot, scatter plot and a correction for clustered holes; click a point to see its sample in 3D; grade split by rock type (or any logged field) with box plots, histogram, share of metal, and automatic findings. **Intercepts**: explained, CSV export. **QA/QC**: load a QC file → CRM control charts (±2/3 SD from your certificates), blanks vs limit, field/coarse/pulp duplicate scatter, failed batches and the holes they affect. |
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

Stack: TypeScript (strict) + Vite, Three.js (3D), Leaflet (map), PapaParse + read-excel-file (import), proj4 (UTM → lat/lon for basemaps), Manifold (joining and cutting solids; Apache-2.0), Delaunator and Constrainautor (surfaces; ISC). No UI framework.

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

The list of coordinate systems comes from the EPSG Geodetic Parameter Dataset, through the [epsg-index](https://www.npmjs.com/package/epsg-index) package.
