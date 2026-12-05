// Extract water cells from the unlabelled map artwork for off-road GPS access.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const { id: mapId, width, height, districtTintExclusions } = JSON.parse(await readFile('data/map.json', 'utf8'));
const cellSize = 4;
const crater = districtTintExclusions['Hot Zone crater'];
const [minX, minY] = [Math.min(...crater.map(([x]) => x)), Math.min(...crater.map(([, y]) => y))];
const [maxX, maxY] = [Math.max(...crater.map(([x]) => x)), Math.max(...crater.map(([, y]) => y))];
const { data, info } = await sharp('assets/source/night-city-2045-clean.png')
  .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
if (info.width !== width || info.height !== height || info.channels !== 3) {
  throw new Error('Water mask artwork does not match the map.');
}

function isWater(pixel) {
  const [red, green, blue] = data.subarray(pixel, pixel + 3);
  // Blue depth bands and teal shallows have more chroma than the land,
  // neutral streets and the gray-blue backdrop at major roads.
  return (blue - red >= 27 && green - red >= 8) || (green - red >= 30 && red < 105);
}

function isCrater(x, y) {
  if (x < minX || y < minY || x > maxX || y > maxY) return false;
  let inside = false;
  for (let i = 1; i < crater.length; i++) {
    const [ax, ay] = crater[i - 1];
    const [bx, by] = crater[i];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

const rows = [];
for (let y = 0; y < height; y += cellSize) {
  const boundaries = [];
  let previous = false;
  for (let x = 0; x < width; x += cellSize) {
    let water = 0;
    for (let dy = 0; dy < cellSize && y + dy < height; dy++) {
      for (let dx = 0; dx < cellSize && x + dx < width; dx++) {
        water += Number(isWater(((y + dy) * width + x + dx) * 3));
      }
    }
    // The crater's blue contour lines are terrain on the source artwork.
    const wet = water * 2 >= Math.min(cellSize, width - x) * Math.min(cellSize, height - y) &&
      !isCrater(x + cellSize / 2, y + cellSize / 2);
    if (wet !== previous) boundaries.push(x / cellSize);
    previous = wet;
  }
  if (previous) boundaries.push(Math.ceil(width / cellSize));
  rows.push(boundaries);
}
await writeFile('data/water-mask.json',
  `{"mapId":"${mapId}","cellSize":${cellSize},"rows":[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]}\n`);
