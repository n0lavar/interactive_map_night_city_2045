import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const { width, height, tileBaseUrl } = await readJson('data/map.json');
const { schemaVersion, sources, points } = await readJson('data/locations.json');
const sourceIdPattern = /^[a-z][a-z0-9_-]*$/;
const codePattern = /^[A-Z]+\d+[a-z]?$/;

if (schemaVersion !== 5) {
  throw new Error(`Unsupported point catalog version: ${schemaVersion}`);
}
if (new Set(sources).size !== sources.length || !sources.every((source) => sourceIdPattern.test(source))) {
  throw new Error('Publication source IDs must be valid and unique.');
}
const { sources: sourceTitles, locations: english } = await readJson('public/locales/en.json');
const russian = (await readJson('public/locales/ru.json')).locations;
const publications = await Promise.all(sources.map(async (source) => [source, await readJson(`data/${source}.json`)]));
const publishedKeys = new Set();
for (const [source, entries] of publications) {
  if (!sourceTitles[source]?.trim() || !Array.isArray(entries) || entries.length === 0) {
    throw new Error(`Missing publication title or records: ${source}`);
  }
  for (const { code } of entries) {
    const key = `${source}:${code}`;
    if (!codePattern.test(code) || publishedKeys.has(key)) {
      throw new Error(`Invalid or duplicate publication record: ${key}`);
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
    locationKeys.add(key);
  }
}

for (const key of publishedKeys) {
  if (!locationKeys.has(key)) {
    throw new Error(`Publication record has no marker: ${key}`);
  }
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

const artwork = sharp('assets/source/night-city-2045-clean.png');
const dimensions = await artwork.metadata();
if (dimensions.width !== width || dimensions.height !== height) {
  throw new Error(`Expected ${width} × ${height} source pixels, got ${dimensions.width} × ${dimensions.height}`);
}

const outputPath = `${resolve('public', tileBaseUrl)}.dz`;
await mkdir(dirname(outputPath), { recursive: true });
await artwork.jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
  .tile({ layout: 'zoomify', depth: 'onetile', size: 256 })
  .toFile(outputPath);
console.log(`Prepared Zoomify tiles for ${points.length} map points and ${locationKeys.size} locations.`);
