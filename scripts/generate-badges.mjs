import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../data/locations.json' with { type: 'json' };
import transit from '../data/transit-lines.json' with { type: 'json' };

const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
if (!/^\s*GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/.test(license)) {
  throw new Error('Review the README license badge and link after changing LICENSE.');
}

const directory = process.argv[2] ?? fileURLToPath(new URL('../docs/badges/', import.meta.url));
await mkdir(directory, { recursive: true });

const references = catalog.points.reduce((sum, point) => sum + point.locations.length, 0);
const source = JSON.parse(await readFile(new URL(`../data/${transit.sourceId}.json`, import.meta.url), 'utf8'));
// Route geometry also references yards and landmarks. Count each station only once.
const routeCodes = new Set(transit.routes.flatMap(route => route.paths.flat()).filter(v => typeof v === 'string'));
const stopTags = new Set(['transport.rail.ncart.station', 'transport.rail.monorail', 'transport.rail.freight.stop']);
const stops = source.filter(({ code, tags }) => routeCodes.has(code) && tags.some(tag => stopTags.has(tag)));

const visits = await getMapVisits();
if (visits !== undefined) await writeBadge('map-visits', 'Map Visits', visits);
await writeBadge('map-markers', 'Map Markers', String(catalog.points.length));
await writeBadge('location-references', 'Location References', String(references));
await writeBadge('transit-lines', 'Transit Lines', String(transit.routes.length));
await writeBadge('transit-stops', 'Transit Stops', String(stops.length));
await writeBadge('license', 'License', 'GPLv3', 'Source code license');

async function getMapVisits() {
  const token = process.env.GOATCOUNTER_API_TOKEN?.trim();
  const site = 'https://n0lavar.goatcounter.com';
  const path = '/interactive_map_night_city_2045';
  // Start before the map launched. The API defaults to just the last week.
  const start = '2026-12-01';
  if (token) {
    try {
      const url = new URL('/api/v0/stats/hits', site);
      url.searchParams.set('start', start + 'T00:00:00Z');
      url.searchParams.set('path_by_name', 'true');
      url.searchParams.set('include_paths', path);
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'NightCity2045-README/1.0 (https://github.com/n0lavar/interactive_map_night_city_2045)',
        },
      });
      if (!response.ok) throw new Error(`GoatCounter API HTTP ${response.status}`);
      const { hits } = await response.json();
      const page = hits?.find(hit => !hit.event && hit.path.replace(/\/$/, '') === path);
      if (!Number.isSafeInteger(page?.count) || page.count < 0) throw new Error('Missing map visit count');
      console.log(`Map Visits from GoatCounter API: ${page.count}`);
      return page.count.toLocaleString('en-US');
    } catch (error) {
      console.warn(`::warning::${error.message}. Trying the public counter.`);
    }
  } else {
    console.warn('GOATCOUNTER_API_TOKEN is missing. Using the cached public counter.');
  }
  try {
    const url = `${site}/counter/${path}/.json?start=${start}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { count } = await response.json();
    if (typeof count !== 'string' || !/^\d+(?:[,\s]\d{3})*$/.test(count)) {
      throw new Error('Invalid visit count');
    }
    console.log(`Map Visits from public counter: ${count}`);
    return count;
  } catch (error) {
    // The publish job copies only generated files, preserving the last published count.
    console.warn('Skipping Map Visits badge:', error.message);
  }
}

async function writeBadge(id, label, value, title = label) {
  const divider = 12 + Math.ceil(label.length * 7.2);
  const width = divider + 12 + Math.ceil(value.length * 7.2);
  const text = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24" role="img" aria-labelledby="title">
  <title id="title">${title}: ${text}</title>
  <path fill="#101620" stroke="#375460" d="M4 .5H${width - 0.5}V20L${width - 4} 23.5H.5V4Z"/>
  <path fill="#66e5ec" d="M0 23H${width - 3}l-1 1H0Z"/>
  <path stroke="#375460" d="M${divider} 4V20"/>
  <g font-family="Consolas, monospace" font-size="13" font-weight="700" text-anchor="middle">
    <text x="${divider / 2}" y="16" fill="#66e5ec">${label}</text>
    <text x="${(divider + width) / 2}" y="16" fill="#fff">${text}</text>
  </g>
</svg>
`;
  await writeFile(join(directory, `${id}.svg`), svg);
}
