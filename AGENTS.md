# Night City 2045 Interactive Map

## Project scope

Build a browser-based map of Night City in the Cyberpunk RED 2045 setting. Use the selected high-resolution city artwork as the base map. Visitors can pan and zoom, select a point of interest (POI), read its name and description, and filter markers by tag. Keep source code, identifiers, code comments, and developer documentation in English. Store editorial content as UTF-8.

## Architecture

- Use TypeScript, Vite, and OpenLayers. Use browser-native DOM and CSS for the viewer and its controls. Build a static site with `dist/` as the deployment output.
- Use an OpenLayers pixel projection, a Zoomify raster tile layer for the artwork, and a vector layer of point features for markers. This keeps tile loading, coordinate transforms, hit detection, and interaction in the map engine. Use OpenLayers `ImageStatic` for small development fixtures and reuse the same coordinate adapter for both raster sources.
- Generate the Zoomify pyramid offline with libvips (`vips dzsave <source-image> <output-directory> --layout zoomify --tile-size 256`). Serve the generated files from a versioned path such as `public/map/night-city-2045-v1/`. Record the original image dimensions and the tile base URL in the catalog. Check the generated pyramid with the actual image, including edge tiles and odd-sized levels, before release.
- Use `data/locations.json` as the versioned source of truth. Validate it during the build and bundle the validated data into the static site. Keep the raster and icon assets outside the catalog. Preserve IDs if the catalog later moves behind an API. Introduce a server and a relational database only when shared online editing or access control becomes a requirement.
- Keep coordinate conversion, catalog validation, and icon resolution independent of the map UI. Resolve deployed asset paths against the site base so the site also works when hosted under a subpath.

OpenLayers was selected for its built-in Zoomify source and support for vector features in the same pixel-based view. Leaflet with `CRS.Simple` also supports fictional maps and can use an XYZ tile pyramid. OpenSeadragon supports deep zoom and image overlays, with POI selection and editing handled by application code.

## Catalog contract

Use a single JSON object with the following fields. Render localized catalog text as plain text.

| Field | Contract |
| --- | --- |
| `schemaVersion` | Integer. Start at `1` and bump for incompatible format changes. |
| `map` | `id`, `width`, `height`, and `tileBaseUrl`. Dimensions are positive integers for the source image used to generate the tiles. Change `id` and migrate or recheck POI positions when the source image is resized, cropped, or otherwise realigned. |
| `defaultIconId` | ID of the fallback icon. |
| `icons[]` | `id` and `src`, with `src` pointing to a local static asset such as `icons/clinic.svg` under `public/`. A POI-specific icon uses the same registry. |
| `tags[]` | `id`, localized `label`, and optional `iconId`. |
| `locations[]` | `id`, localized `name` and `description`, source-image pixel coordinates `x` and `y`, `tagIds`, and optional `primaryTagId` and `iconId`. `tagIds` may be empty. |

- Keep IDs stable and unique within each collection. Use lowercase kebab-case IDs. Validate references, reject repeated tags on a location, and require `primaryTagId`, if present, to appear in that location's `tagIds`. Reject out-of-bounds or non-finite coordinates and report the affected record or field.
- Store `x` and `y` in pixels of the full-resolution source image. The top-left corner is `(0, 0)`. The X axis grows rightward and the Y axis grows downward. Allow fractional pixel positions within `0 <= x < width` and `0 <= y < height`. With an explicit OpenLayers extent of `[0, 0, width, height]`, convert `(x, y)` to `[x, height - y]`. Convert a map coordinate `[mapX, mapY]` back to `(mapX, height - mapY)` when capturing or dragging a point. Use the same extent for the projection, tile source, and initial view fit.
- Resolve marker icons in this order. Use the location's `iconId` if set. Then use the `primaryTagId` tag's icon if available. Then use the first tag with an icon in `tagIds` order. Finally, use `defaultIconId`.

## Localization

- Use English (`en`) by default and ship Russian (`ru`) as the first translation. Provide a language selector, remember the explicit selection for later visits, and update the document's `lang` attribute when the language changes.
- Keep interface strings in locale dictionaries keyed by stable message IDs. Translate the public viewer and local authoring mode, including controls, status and error messages, and accessible labels. Require an English entry for every message and use it when a translation is missing.
- Store each localized catalog field as an object keyed by locale, for example `{"en": "Clinic", "ru": "Клиника"}`. Require a non-empty English value and allow Russian entries to be added incrementally. Fall back to English per field. Keep record IDs, coordinates, tag assignments, and icons shared across locales.

## First release

1. Confirm the source artwork and record its dimensions and attribution. Generate the tiles and display the full map on initial load.
2. Render POIs with the resolved icons. Selecting one opens its name, description, and tags. Add a tag filter and a keyboard-accessible location list that selects the same POIs as the map.
3. Add a local authoring mode that captures coordinates by clicking the map or dragging a selected marker. Provide fields for English and Russian names and descriptions, tags, and an optional icon override. Export the edited catalog as JSON and preserve all translations during import and export. Authors replace `data/locations.json` with the validated export to commit and publish changes.
4. Verify that coordinates round-trip, landmarks align across zoom levels, icon precedence and filters work, and an exported catalog can be loaded again. Check touch, mouse, and keyboard controls on the finished viewer.
5. Verify that English is used on the first visit, switching to Russian updates interface and catalog text, missing translations fall back to English, and the selected language survives a reload.

## References

- [OpenLayers pixel projection example](https://openlayers.org/en/latest/examples/static-image.html)
- [OpenLayers Zoomify source](https://openlayers.org/en/latest/apidoc/module-ol_source_Zoomify-Zoomify.html)
- [libvips image pyramids](https://www.libvips.org/API/current/making-image-pyramids.html)
- [Vite static deployment](https://vite.dev/guide/static-deploy.html)
- [Leaflet non-geographical maps](https://leafletjs.com/examples/crs-simple/)
- [OpenSeadragon overlays](https://openseadragon.github.io/examples/ui-overlays/)
