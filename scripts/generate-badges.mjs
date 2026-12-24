import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../data/locations.json' with { type: 'json' };
import transit from '../data/transit-lines.json' with { type: 'json' };
import manifest from '../package.json' with { type: 'json' };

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

await writeBadge('map-markers', 'Map Markers', String(catalog.points.length));
await writeBadge('location-references', 'Location References', String(references));
await writeBadge('transit-lines', 'Transit Lines', String(transit.routes.length));
await writeBadge('transit-stops', 'Transit Stops', String(stops.length));
await writeBadge('version', 'Version', manifest.version);
await writeBadge('license', 'License', 'GPLv3', 'Source code license');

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
