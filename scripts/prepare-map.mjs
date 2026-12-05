import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { recolorDistricts } from './district-artwork.mjs';
import { validateRoadNetwork } from './validate-road-network.mjs';

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const { id: mapId, width, height, tileBaseUrl, districtTileBaseUrl, districtTintExclusions } = await readJson('data/map.json');
const { schemaVersion, sources, points } = await readJson('data/locations.json');
const sourceIdPattern = /^[a-z][a-z0-9_-]*$/;
const codePattern = /^(?:[A-Z]|[A-Z]+\d+[a-z]?)$/;
const tagPathPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)*$/;

if (![tileBaseUrl, districtTileBaseUrl].every((url) => /^map\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(url))) {
  throw new Error('Tile base URLs must name a versioned directory such as map/night-city-2045-v1/.');
}
if (schemaVersion !== 5) {
  throw new Error(`Unsupported point catalog version: ${schemaVersion}`);
}
if (new Set(sources).size !== sources.length || !sources.every((source) => sourceIdPattern.test(source))) {
  throw new Error('Publication source IDs must be valid and unique.');
}
const {
  sources: sourceTitles, locations: english, tags: englishTags, districts: englishDistricts, streets: englishStreets,
} = await readJson('public/locales/en.json');
const russian = (await readJson('public/locales/ru.json')).locations;
const tagDefinitions = await readJson('data/tags.json');
const registeredTags = new Set();
for (const { id } of tagDefinitions) {
  if (typeof id !== 'string' || !tagPathPattern.test(id) || registeredTags.has(id)) {
    throw new Error(`Invalid or duplicate tag path: ${id}`);
  }
  const label = englishTags[id]?.label;
  if (typeof label !== 'string' || !label.trim()) {
    throw new Error(`Missing English label for tag: ${id}`);
  }
  registeredTags.add(id);
}
for (const id of registeredTags) {
  const separator = id.lastIndexOf('.');
  if (separator >= 0 && !registeredTags.has(id.slice(0, separator))) {
    throw new Error(`Missing parent for tag: ${id}`);
  }
}
const publications = await Promise.all(sources.map(async (source) => [source, await readJson(`data/${source}.json`)]));
const publishedKeys = new Set();
const isNonEmptyText = (value) => typeof value === 'string' && value.trim().length > 0;
const isLocationSecurityCode = (value) => value === null ||
  (Number.isInteger(value) && value >= 0) || (typeof value === 'string' && /^\d+-$/.test(value));
for (const [source, entries] of publications) {
  if (!sourceTitles[source]?.trim() || !Array.isArray(entries) || entries.length === 0) {
    throw new Error(`Missing publication title or records: ${source}`);
  }
  for (const { code, tags = [], security } of entries) {
    const key = `${source}:${code}`;
    if (!codePattern.test(code) || publishedKeys.has(key)) {
      throw new Error(`Invalid or duplicate publication record: ${key}`);
    }
    if (!Array.isArray(tags)) {
      throw new Error(`Tags must be an array: ${key}`);
    }
    const locationTags = new Set();
    for (const tag of tags) {
      if (!registeredTags.has(tag) || locationTags.has(tag)) {
        throw new Error(`Unknown or duplicate tag ${tag} on ${key}`);
      }
      locationTags.add(tag);
    }
    if (security !== undefined) {
      if (!Array.isArray(security) || security.length === 0 || security.some((profile) =>
        !profile || !isLocationSecurityCode(profile.securityCode) ||
        !Array.isArray(profile.faction) || !profile.faction.every(isNonEmptyText) ||
        !(profile.intensity === null || isNonEmptyText(profile.intensity)) ||
        ![undefined, 'day', 'night'].includes(profile.period))) {
        throw new Error(`Invalid location security: ${key}`);
      }
      const periods = new Set(security.map(({ period }) => period));
      if (periods.size !== security.length || (security.length > 1 && periods.has(undefined))) {
        throw new Error(`Invalid location security periods: ${key}`);
      }
    }
    publishedKeys.add(key);
  }
}
const locationKeys = new Set();

for (const [index, { x, y, locations }] of points.entries()) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= width || y >= height) {
    throw new Error(`Coordinates are out of bounds for marker ${index + 1}`);
  }
  if (!Array.isArray(locations) || locations.length === 0) {
    throw new Error(`Marker ${index + 1} must reference at least one location`);
  }
  for (const key of locations) {
    if (!publishedKeys.has(key) || locationKeys.has(key)) {
      throw new Error(`Invalid or duplicate location reference: ${key}`);
    }
    const [publication, code] = key.split(':');
    const text = english[publication]?.[code];
    if (!text?.name?.trim() || !text.description?.trim()) {
      throw new Error(`Missing English name or description: ${key}`);
    }
    if (text.notes !== undefined && (typeof text.notes !== 'string' || !text.notes.trim())) {
      throw new Error(`Invalid English notes: ${key}`);
    }
    locationKeys.add(key);
  }
}

for (const key of publishedKeys) {
  if (!locationKeys.has(key)) {
    throw new Error(`Publication record has no marker: ${key}`);
  }
}

const transit = await readJson('data/transit-lines.json');
if (transit.mapId !== mapId || !sources.includes(transit.sourceId) ||
    !Array.isArray(transit.routes) || transit.routes.length === 0) {
  throw new Error('Transit lines require the current map, a registered source, and at least one route.');
}
const isRoutePosition = (point) => Array.isArray(point) && point.length === 2 &&
  point.every(Number.isFinite) && point[0] >= 0 && point[0] <= width && point[1] >= 0 && point[1] <= height;
const transitIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const streetCatalog = await readJson('data/streets.json');
if (streetCatalog.mapId !== mapId || !Array.isArray(streetCatalog.streets) || !streetCatalog.streets.length) {
  throw new Error('Street geometry requires the current map and at least one street.');
}
const streetIds = new Set();
const isStreetPath = (path) => Array.isArray(path) && path.length >= 2 && path.every(isRoutePosition) &&
  path.slice(1).every(([x, y], index) => x !== path[index][0] || y !== path[index][1]);
for (const { id, segments, labels, labelPriority = 0 } of streetCatalog.streets) {
  if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
      streetIds.has(id) || !isNonEmptyText(englishStreets?.[id])) {
    throw new Error(`Invalid, duplicate, or unnamed street: ${id}`);
  }
  if (!Number.isInteger(labelPriority) || labelPriority < 0 || labelPriority > 2) {
    throw new Error(`Invalid street label priority: ${id}`);
  }
  streetIds.add(id);
  if (!Array.isArray(segments) || !segments.length || segments.some(({ condition, path }) =>
    !['intact', 'damaged'].includes(condition) || !isStreetPath(path))) {
    throw new Error(`Invalid street geometry: ${id}`);
  }
  if (!Array.isArray(labels) || !labels.length || labels.some(({ path, size }) =>
    !isStreetPath(path) || !Number.isFinite(size) || size <= 0)) {
    throw new Error(`Invalid street label placement: ${id}`);
  }
}
if (Object.keys(englishStreets).some((id) => !streetIds.has(id))) {
  throw new Error('English street names must reference the street catalog.');
}
validateRoadNetwork(await readJson('data/road-network.json'), { mapId, isPosition: isRoutePosition, streetIds });
const waterMask = await readJson('data/water-mask.json');
if (waterMask.mapId !== mapId || !Number.isInteger(waterMask.cellSize) || waterMask.cellSize <= 0 ||
    !Array.isArray(waterMask.rows) || waterMask.rows.length !== Math.ceil(height / waterMask.cellSize) ||
    !waterMask.rows.every((row) => Array.isArray(row) && row.length % 2 === 0 &&
      row.every((x, index) => Number.isInteger(x) && x >= 0 && x <= Math.ceil(width / waterMask.cellSize) &&
        (index === 0 || x > row[index - 1])))) {
  throw new Error('Invalid water mask for the current map.');
}
const waterRoutes = await readJson('data/water-routes.json');
const terminalRefs = new Set(Object.keys(waterRoutes.terminals));
const waterJunctions = new Map(Object.entries(waterRoutes.junctions));
if (waterRoutes.mapId !== mapId || !terminalRefs.size ||
    !Object.entries(waterRoutes.terminals).every(([ref, point]) => locationKeys.has(ref) && isRoutePosition(point)) ||
    ![...waterJunctions].every(([id, point]) =>
      transitIdPattern.test(id) && !terminalRefs.has(id) && isRoutePosition(point)) ||
    !Object.entries(waterRoutes.shoreAccess).every(([ref, point]) =>
      terminalRefs.has(ref) && isStreetPath([waterRoutes.terminals[ref], point])) ||
    !Array.isArray(waterRoutes.channels) || !waterRoutes.channels.length) {
  throw new Error('Water routes require valid map positions and published terminals on the current map.');
}
for (const [service, stops] of Object.entries(waterRoutes.ferryServices)) {
  if (!['ferry', 'randyDandy'].includes(service) || !Array.isArray(stops) ||
      stops.length < 2 || new Set(stops).size !== stops.length || !stops.every((ref) => terminalRefs.has(ref))) {
    throw new Error(`Invalid terminal list for ferry service: ${service}.`);
  }
}
const waterConnections = new Set();
const waterNodes = new Map([...Object.entries(waterRoutes.terminals), ...waterJunctions]);
const channelNeighbors = new Map([...waterNodes.keys()].map((id) => [id, []]));
for (const { from, to, via } of waterRoutes.channels) {
  const key = JSON.stringify([from, to].sort());
  if (from === to || !waterNodes.has(from) || !waterNodes.has(to) || waterConnections.has(key) ||
      !Array.isArray(via) || !isStreetPath([waterNodes.get(from), ...via, waterNodes.get(to)])) {
    throw new Error(`Invalid or duplicate water connection: ${from} to ${to}.`);
  }
  waterConnections.add(key);
  channelNeighbors.get(from).push(to);
  channelNeighbors.get(to).push(from);
}
for (const [id, neighbors] of channelNeighbors) {
  const minimumConnections = waterJunctions.has(id) ? 2 : 1;
  if (neighbors.length < minimumConnections) throw new Error(`Invalid connections at water route node: ${id}.`);
}
const reachableByWater = new Set([terminalRefs.values().next().value]);
for (const node of reachableByWater) {
  for (const neighbor of channelNeighbors.get(node)) reachableByWater.add(neighbor);
}
if (reachableByWater.size !== waterNodes.size) {
  throw new Error('The fairway must connect all water terminals and junctions.');
}
for (const { from, path } of waterRoutes.continuations) {
  if (!waterJunctions.has(from) || !Array.isArray(path) || !isStreetPath([waterNodes.get(from), ...path])) {
    throw new Error(`Invalid fairway continuation from ${from}.`);
  }
  const [x, y] = path.at(-1);
  if (x !== 0 && x !== width && y !== 0 && y !== height) {
    throw new Error(`Fairway continuation from ${from} must reach the map edge.`);
  }
}
const bridgeUsage = new Map();
for (const [id, path] of Object.entries(transit.bridges)) {
  if (!transitIdPattern.test(id) || !Array.isArray(path) || path.length < 2 || !path.every(isRoutePosition)) {
    throw new Error(`Invalid transit bridge geometry: ${id}`);
  }
  bridgeUsage.set(id, new Set());
}
const routeIds = new Set();
const hexColor = /^#[0-9a-f]{6}$/i;
const transitPublication = publications.find(([id]) => id === transit.sourceId)[1];
for (const { id, color, outline, paths } of transit.routes) {
  if (typeof id !== 'string' || !transitIdPattern.test(id) || routeIds.has(id)) {
    throw new Error(`Invalid or duplicate transit route ID: ${id}`);
  }
  routeIds.add(id);
  if (typeof color !== 'string' || typeof outline !== 'string' || !hexColor.test(color) || !hexColor.test(outline)) {
    throw new Error(`Invalid stroke colors for transit route: ${id}`);
  }
  if (!Array.isArray(paths) || paths.length === 0 || paths.some((path) => !Array.isArray(path) || path.length < 2)) {
    throw new Error(`Invalid geometry for transit route: ${id}`);
  }
  const stations = new Set();
  for (const vertex of paths.flat()) {
    if (isRoutePosition(vertex)) continue;
    if (typeof vertex === 'string' && locationKeys.has(`${transit.sourceId}:${vertex}`)) {
      stations.add(vertex);
      continue;
    }
    const bridge = bridgeUsage.get(vertex?.bridge);
    if (bridge && !bridge.has(id) && (vertex.reverse === undefined || typeof vertex.reverse === 'boolean')) {
      bridge.add(id);
      continue;
    }
    throw new Error(`Invalid route anchor for ${id}: ${JSON.stringify(vertex)}`);
  }
  const lineTag = id.replace(/^ncart-/, 'transport.rail.ncart.line.');
  for (const { code, tags } of transitPublication) {
    if (tags?.includes(lineTag) && !stations.has(code)) {
      throw new Error(`Transit route ${id} is missing station ${code}`);
    }
  }
}
for (const [id, routes] of bridgeUsage) {
  if (routes.size < 2) throw new Error(`Transit bridge must serve at least two routes: ${id}`);
}

for (const [locale, localizedSources] of Object.entries({ en: english, ru: russian })) {
  for (const [locationSource, entries] of Object.entries(localizedSources)) {
    for (const [code, text] of Object.entries(entries)) {
      const key = `${locationSource}:${code}`;
      if (!locationKeys.has(key) || Object.values(text).some((value) => typeof value !== 'string' || !value.trim())) {
        throw new Error(`Invalid ${locale} translation: ${key}`);
      }
    }
  }
}

const districtCodes = await readJson('data/districts.json');
const districtOutlines = await readJson('data/district-outlines.json');
const { colors: districtColors, unrated } = await readJson('data/security-palette.json');
if (!hexColor.test(unrated) || Object.keys(districtColors).length !== 10 ||
    !Array.from({ length: 10 }, (_, index) => districtColors[index + 1]).every((color) => hexColor.test(color))) {
  throw new Error('The district palette requires valid colors for security codes 1–10 and unrated districts.');
}
const isCode = (value) => value === null || (Number.isInteger(value) && value >= 1 && value <= 10);
for (const [name, { securityCode, faction, intensity, utilityCode }] of Object.entries(districtCodes)) {
  if (!isCode(securityCode) || !(isCode(utilityCode) || utilityCode === 'Variable') ||
      !Array.isArray(faction) || faction.some((item) => typeof item !== 'string' || !item.trim()) ||
      !(intensity === null || (typeof intensity === 'string' && intensity.trim()))) {
    throw new Error(`Invalid district codes: ${name}`);
  }
}
function validateOutline(outline, name) {
  if (!Array.isArray(outline) || outline.length < 4 ||
      outline.some((point) => !Array.isArray(point) || point.length !== 2 ||
        !Number.isFinite(point[0]) || point[0] < 0 || point[0] >= width ||
        !Number.isFinite(point[1]) || point[1] < 0 || point[1] >= height)) {
    throw new Error(`Invalid district outline: ${name}`);
  }
  if (outline[0][0] !== outline.at(-1)[0] || outline[0][1] !== outline.at(-1)[1]) {
    throw new Error(`Unclosed district outline: ${name}`);
  }
}
for (const [name, { outline }] of Object.entries(districtOutlines)) {
  if (!Object.hasOwn(districtCodes, name)) throw new Error(`Missing district codes: ${name}`);
  const text = englishDistricts?.[name];
  if (!isNonEmptyText(text?.name) || !isNonEmptyText(text.description)) {
    throw new Error(`Missing English district text: ${name}`);
  }
  if (text.notes !== undefined && !isNonEmptyText(text.notes)) throw new Error(`Invalid English district notes: ${name}`);
  validateOutline(outline, name);
}
for (const [name, outline] of Object.entries(districtTintExclusions)) {
  validateOutline(outline, name);
}

const artwork = sharp('assets/source/night-city-2045-clean.png');
const dimensions = await artwork.metadata();
if (dimensions.width !== width || dimensions.height !== height) {
  throw new Error(`Expected ${width} × ${height} source pixels, got ${dimensions.width} × ${dimensions.height}`);
}

async function writeZoomify(image, baseUrl) {
  const outputPath = `${resolve('public', baseUrl)}.dz`;
  await mkdir(dirname(outputPath), { recursive: true });
  await image.webp({ lossless: true, effort: 2 })
    .tile({ layout: 'zoomify', depth: 'onetile', size: 256 })
    .toFile(outputPath);
}

await writeZoomify(artwork.clone(), tileBaseUrl);
const districtArtwork = await recolorDistricts(artwork, districtOutlines, districtCodes, districtColors, districtTintExclusions);
await writeZoomify(districtArtwork, districtTileBaseUrl);

// public/map holds generated pyramids only. Remove superseded versions and libvips metadata
// so that the static build ships just the tiles referenced by data/map.json.
const tileDirectory = resolve('public/map');
const currentPyramids = new Set([tileBaseUrl, districtTileBaseUrl].map((url) => basename(resolve('public', url))));
for (const entry of await readdir(tileDirectory, { withFileTypes: true })) {
  if (entry.isDirectory() && currentPyramids.has(entry.name)) continue;
  await rm(resolve(tileDirectory, entry.name), { recursive: true, force: true });
}
console.log(`Prepared Zoomify tiles for ${points.length} map points and ${locationKeys.size} locations.`);
