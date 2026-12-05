import ImageLayer from 'ol/layer/Image.js';
import type Projection from 'ol/proj/Projection.js';
import ImageStatic from 'ol/source/ImageStatic.js';
import { height, width } from '../data/map.json';

async function waterImage(projection: Projection) {
  // The mask is only needed for this diagnostic overlay, so keep it out of the startup bundle.
  const { cellSize, rows } = (await import('../data/water-mask.json')).default;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width / cellSize);
  canvas.height = rows.length;
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'rgba(63, 250, 181, 0.43)';
  for (const [row, boundaries] of rows.entries()) {
    for (let i = 0; i < boundaries.length; i += 2) {
      const left = boundaries[i];
      context.fillRect(left, row, boundaries[i + 1] - left, 1);
    }
  }
  return new ImageStatic({
    url: canvas.toDataURL(),
    projection,
    imageExtent: [0, height - canvas.height * cellSize, canvas.width * cellSize, height],
  });
}

export function createWaterOverlay(projection: Projection) {
  const layer = new ImageLayer<ImageStatic>({
    extent: [0, 0, width, height],
    visible: false,
  });
  let source: Promise<void> | undefined;
  return {
    layer,
    setVisible(visible: boolean) {
      layer.setVisible(visible);
      if (!visible) return;
      source ??= waterImage(projection).then((image) => layer.setSource(image)).catch((error) => {
        source = undefined;
        console.error('Could not load the water mask', error);
      });
    },
  };
}
