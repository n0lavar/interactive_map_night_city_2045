# Night City 2045 Interactive Map

## Working agreement

- When the user asks a question, answer it directly. If the answer suggests a change, propose a plan and wait for the user to approve it before implementing. An explicit request to make a change authorizes that change.
- Serve the local map at `http://26.162.33.140:5174/` in both development and preview. Pass `--port 5174 --strictPort` to Vite. Before starting, stop any existing server for this project. If a different service owns the port, report the conflict and wait for it to be resolved.

## Project scope

Build a browser-based map of Night City in the Cyberpunk RED 2045 setting. Use the selected high-resolution city artwork as the base map. Visitors can pan and zoom, select a point of interest (POI), read its name and description, and filter markers by tag. Keep source code, identifiers, code comments, and developer documentation in English. Store editorial content as UTF-8.

## Architecture

- Use TypeScript, Vite, and OpenLayers. Use browser-native DOM and CSS for the viewer and its controls. Build a static site with `dist/` as the deployment output.
- Use an OpenLayers pixel projection, a Zoomify raster tile layer for the artwork, and a vector layer of point features for markers. This keeps tile loading, coordinate transforms, hit detection, and interaction in the map engine. Use OpenLayers `ImageStatic` for small development fixtures and reuse the same coordinate adapter for both raster sources.
- Generate the Zoomify pyramid offline with libvips (`vips dzsave <source-image> <output-directory> --layout zoomify --tile-size 256`). Serve the generated files from a versioned path such as `public/map/night-city-2045-v1/`. Record the original image dimensions and the tile base URL in the catalog. Check the generated pyramid with the actual image, including edge tiles and odd-sized levels, before release.
- Register publications and map points in `data/locations.json`. Each `sources` ID identifies a file at `data/<sourceId>.json` containing only records published in that source. Validate and bundle the catalog during the build. Keep the raster and icon assets outside the catalog. Preserve IDs if the catalog later moves behind an API. Introduce a server and a relational database only when shared online editing or access control becomes a requirement.
- Keep coordinate conversion, catalog validation, and icon resolution independent of the map UI. Resolve deployed asset paths against the site base so the site also works when hosted under a subpath.

OpenLayers was selected for its built-in Zoomify source and support for vector features in the same pixel-based view. Leaflet with `CRS.Simple` also supports fictional maps and can use an XYZ tile pyramid. OpenSeadragon supports deep zoom and image overlays, with POI selection and editing handled by application code.

## Catalog contract

Store catalog metadata and source records in JSON. Render localized catalog text as plain text.

| Field | Contract |
| --- | --- |
| `schemaVersion` | Integer. Start at `1` and bump for incompatible format changes. |
| `sources[]` | IDs of the publications included in the map. Each publication file lists its location codes. |
| `map` | `id`, `width`, `height`, and `tileBaseUrl`. Dimensions are positive integers for the source image used to generate the tiles. Change `id` and migrate or recheck POI positions when the source image is resized, cropped, or otherwise realigned. |
| `defaultIconId` | ID of the fallback icon. |
| `icons[]` | `id` and `src`, with `src` pointing to a local static asset such as `icons/clinic.svg` under `public/`. A POI-specific icon uses the same registry. |
| `data/tags.json` | Separate tag registry. Each entry has an `id` and may have an `iconId`. Display tag paths when no localized label is available. |
| `points[]` | Source-image pixel coordinates `x` and `y` and a non-empty `locations` array. Each entry is a `sourceId:code` string pointing to a record in a publication file. |
| Publication records | The publication file stores each location's `code` and `tags` array. `tags` may be empty. Records may have a `primaryTagId` and an `iconId`. |

- Keep IDs stable and unique within each collection. Use dot-delimited lowercase kebab-case segments for tag IDs and lowercase kebab-case for icon IDs. Register each parent path. Preserve publication IDs and printed location codes. Validate references, reject repeated tags on a location, and require `primaryTagId`, if present, to appear in that location's `tags`. Reject out-of-bounds or non-finite coordinates and report the affected record or field.
- Keep a separate location entry, identifier, and description for each publication. Attach matching Atlas and housing DLC entries to the same marker. Use the publication ID from each location reference to resolve its title in the locale file.
- Store `x` and `y` in pixels of the full-resolution source image. The top-left corner is `(0, 0)`. The X axis grows rightward and the Y axis grows downward. Allow fractional pixel positions within `0 <= x < width` and `0 <= y < height`. With an explicit OpenLayers extent of `[0, 0, width, height]`, convert `(x, y)` to `[x, height - y]`. Convert a map coordinate `[mapX, mapY]` back to `(mapX, height - mapY)` when capturing or dragging a point. Use the same extent for the projection, tile source, and initial view fit.
- Name each marker icon `public/icons/<tag-path>.png`. For each tag on the marker, try its complete path and remove one trailing segment at a time until an icon matches. Render each distinct match once in tag order. Use the standard dot when no tag resolves to an icon.

## Localization

- Copy book-sourced location names and descriptions verbatim from the original publication. Preserve wording, spelling, punctuation, and paragraph breaks. Do not paraphrase, rewrite, summarize, or add text. Remove only line wrapping and word breaks introduced by the page layout. Verify each transcription against the book before saving it.
- Provide English source text for new translatable content. Add or update translations in other languages only when the user explicitly requests translation work. Use the existing English fallback for untranslated fields.
- Use English (`en`) by default and ship Russian (`ru`) as the first translation. Provide a language selector, remember the explicit selection for later visits, and update the document's `lang` attribute when the language changes.
- Store all translatable text in `public/locales/<language>.json` and serve those dictionaries as separate static files. Use `ui` for interface strings keyed by stable message IDs, including page titles, status and error messages, and accessible labels. Use `tags[tagId].label` for tag labels and `locations[sourceId][locationCode]` for imported point names and descriptions, for example `locations.night_city_atlas.M1.name`. Store source data, coordinates, tag assignments, and icons in the catalog files.
- Require a non-empty English value for every translatable field. Allow other language files to fill in translations incrementally and fall back to English per field. Use the browser's `Intl` API for number formatting and plural forms. Geography text baked into the raster belongs to the artwork. Render translatable map labels as vector text.

## First release

1. Confirm the source artwork and record its dimensions and attribution. Generate the tiles and display the full map on initial load.
2. Render POIs with the resolved icons. Selecting one opens its name, description, and tags. Add a tag filter and a keyboard-accessible location list that selects the same POIs as the map.
3. Add a local authoring mode that captures coordinates by clicking the map or dragging a selected marker. Provide fields for English and Russian names and descriptions, tags, and an optional icon override. Export geometry and metadata in the catalog and text in separate language files. Preserve translations during import and export by matching stable IDs.
4. Verify that coordinates round-trip, landmarks align across zoom levels, icon precedence and filters work, and an exported catalog can be loaded again. Check touch, mouse, and keyboard controls on the finished viewer.
5. Verify that English is used on the first visit, switching to Russian updates interface and catalog text, missing translations fall back to English, and the selected language survives a reload.

## References

- [OpenLayers pixel projection example](https://openlayers.org/en/latest/examples/static-image.html)
- [OpenLayers Zoomify source](https://openlayers.org/en/latest/apidoc/module-ol_source_Zoomify-Zoomify.html)
- [libvips image pyramids](https://www.libvips.org/API/current/making-image-pyramids.html)
- [Vite static deployment](https://vite.dev/guide/static-deploy.html)
- [Leaflet non-geographical maps](https://leafletjs.com/examples/crs-simple/)
- [OpenSeadragon overlays](https://openseadragon.github.io/examples/ui-overlays/)
