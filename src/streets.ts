import Feature, { type FeatureLike } from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
import Point from 'ol/geom/Point.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js';
import { apply, type Transform } from 'ol/transform.js';
import { streets } from '../data/streets.json';
import { imageToMap } from './coordinates.js';
import { labelOverlapsBounds, labelsOverlap, rotatedLabel, type Bounds, type LabelFootprint } from './label-collisions.js';

function line(points: number[][]) {
  return new LineString(points.map(([x, y]) => imageToMap(x, y)));
}

const traceStyle = (color: string, lineDash?: number[]) => new Style({
  stroke: new Stroke({ color, width: 2.5, lineDash }),
});
const traceStyles = {
  intact: traceStyle('#63f5ff'),
  damaged: traceStyle('#ffac50', [6, 4]),
  controlled: traceStyle('#d6a4ff', [6, 4]),
};
const selectedStreetStyles = [
  new Style({ stroke: new Stroke({ color: '#16252f', width: 8 }) }),
  new Style({ stroke: new Stroke({ color: '#63f5ff', width: 4 }) }),
];
const junctionStyle = new Style({
  image: new Circle({
    radius: 3,
    fill: new Fill({ color: '#16252f' }),
    stroke: new Stroke({ color: '#b3faff', width: 1 }),
  }),
  zIndex: 1,
});

export function createStreetLayers() {
  const labels = streets.flatMap((street) => street.labels.map((label) => {
    const path = line(label.path);
    const [startX, startY] = path.getCoordinateAt(0.4);
    const [endX, endY] = path.getCoordinateAt(0.6);
    const angle = Math.atan2(startY - endY, endX - startX);
    const rotation = angle > Math.PI / 2 ? angle - Math.PI : angle < -Math.PI / 2 ? angle + Math.PI : angle;
    return {
      feature: new Feature(new Point(path.getCoordinateAt(0.5))),
      streetId: street.id,
      size: label.size,
      priority: street.labelPriority ?? 0,
      rotation,
      text: '',
      styles: new Map<number, { style: Style; width: number }>(),
    };
  })).sort((first, second) => second.priority - first.priority || second.size - first.size);
  const traces = new VectorSource<Feature<LineString | Point>>();
  const geometry = new VectorLayer({
    source: traces,
    visible: false,
  });
  const streetsById = new Map(streets.map((street) => [street.id, street]));
  const selectedStreet = new Feature<MultiLineString>();
  const selection = new VectorLayer({
    source: new VectorSource({ features: [selectedStreet] }),
    style: selectedStreetStyles,
  });
  let visibleStyles = new Map<FeatureLike, Style>();
  const names = new VectorLayer({
    source: new VectorSource({ features: labels.map(({ feature }) => feature) }),
    style: (feature) => visibleStyles.get(feature),
  });
  const fill = new Fill({ color: '#fff8d8' });
  const stroke = new Stroke({ color: '#161621', width: 3 });
  const measure = document.createElement('canvas').getContext('2d')!;
  let graphLoad: Promise<void> | undefined;
  return {
    geometry,
    names,
    selection,
    streetIds: [...streetsById.keys()],
    select(id?: string) {
      const street = id ? streetsById.get(id) : undefined;
      const shape = street && new MultiLineString(street.segments.map(({ path }) =>
        path.map(([x, y]) => imageToMap(x, y)),
      ));
      selectedStreet.setGeometry(shape);
      return shape?.getExtent();
    },
    setGeometryVisible(visible: boolean) {
      geometry.setVisible(visible);
      if (!visible) return;
      graphLoad ??= import('../data/road-network.json').then(({ default: { edges, nodes } }) => {
        const degrees = Array<number>(nodes.length).fill(0);
        const features: Feature<LineString | Point>[] = edges.map((edge, index) => {
          degrees[edge.from]++;
          degrees[edge.to]++;
          const feature = new Feature(line([nodes[edge.from], ...edge.shape, nodes[edge.to]]));
          feature.setId(`edge:${index}`);
          feature.setStyle(edge.condition === 'damaged' ? traceStyles.damaged :
            edge.access === 'controlled' ? traceStyles.controlled : traceStyles.intact);
          return feature;
        });
        for (const [index, [x, y]] of nodes.entries()) {
          if (degrees[index] < 3) continue;
          const feature = new Feature(new Point(imageToMap(x, y)));
          feature.setId(`junction:${index}`);
          feature.setStyle((_feature, resolution) => resolution <= 4 ? junctionStyle : undefined);
          features.push(feature);
        }
        traces.addFeatures(features);
      }).catch((error) => {
        graphLoad = undefined;
        console.error('Could not load the road network', error);
      });
    },
    setNames(lookup: (id: string) => string) {
      for (const label of labels) {
        label.text = lookup(label.streetId);
        label.styles.clear();
      }
    },
    placeNames(transform: Transform, resolution: number, viewport: Bounds): LabelFootprint[] {
      if (!names.getVisible()) return [];

      const occupied: LabelFootprint[] = [];
      const next = new Map<FeatureLike, Style>();
      for (const label of labels) {
        if (!label.text) continue;

        const size = Math.round(Math.min(20, Math.max(8 + label.priority, label.size / resolution)));
        let cached = label.styles.get(size);
        if (!cached) {
          const font = `600 ${size}px system-ui, sans-serif`;
          measure.font = font;
          cached = {
            style: new Style({ text: new Text({ text: label.text, font, rotation: label.rotation, fill, stroke }) }),
            width: measure.measureText(label.text).width,
          };
          label.styles.set(size, cached);
        }

        const [x, y] = apply(transform, label.feature.getGeometry()!.getCoordinates());
        const footprint = rotatedLabel(x, y, cached.width / 2 + 2, size / 2 + 2, label.rotation);
        if (!labelOverlapsBounds(footprint, viewport)) continue;
        if (occupied.some((other) => labelsOverlap(footprint, other))) continue;

        occupied.push(footprint);
        next.set(label.feature, cached.style);
      }

      if (next.size !== visibleStyles.size || [...next].some(([feature, style]) => visibleStyles.get(feature) !== style)) {
        visibleStyles = next;
        names.changed();
      }
      return occupied;
    },
  };
}
