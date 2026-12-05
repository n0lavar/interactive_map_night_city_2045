import ImageLayer from 'ol/layer/Image.js';
import type Projection from 'ol/proj/Projection.js';
import ImageStatic from 'ol/source/ImageStatic.js';
import { height, width } from '../data/map.json';
import { cellSize, rows } from '../data/water-mask.json';

function waterImage(projection: Projection) {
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
  return {
    layer,
    setVisible(visible: boolean) {
      if (visible && !layer.getSource()) layer.setSource(waterImage(projection));
      layer.setVisible(visible);
    },
  };
}
