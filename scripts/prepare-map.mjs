import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const { width, height, tileBaseUrl } = await readJson('data/map.json');
const sourceId = 'night_city_atlas';
const points = await readJson(`data/${sourceId}.json`);
const english = (await readJson('public/locales/en.json')).locations[sourceId];
const russian = (await readJson('public/locales/ru.json')).locations[sourceId] ?? {};
const codes = new Set();

for (const { code, x, y } of points) {
  if (!/^[A-Z]\d+$/.test(code) || codes.has(code)) {
    throw new Error(`Invalid or duplicate atlas entry: ${code}`);
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= width || y >= height) {
    throw new Error(`Atlas coordinates are out of bounds: ${code}`);
  }
  if (!english?.[code]?.name?.trim() || !english[code].description?.trim()) {
    throw new Error(`Missing English name or description: ${sourceId}:${code}`);
  }
  codes.add(code);
}

for (const [locale, entries] of Object.entries({ en: english, ru: russian })) {
  for (const [code, text] of Object.entries(entries)) {
    if (!codes.has(code) || Object.values(text).some((value) => typeof value !== 'string' || !value.trim())) {
      throw new Error(`Invalid ${locale} translation: ${sourceId}:${code}`);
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
console.log(`Prepared Zoomify tiles for ${points.length} atlas points.`);
