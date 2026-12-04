import Feature from 'ol/Feature.js';
import Polygon from 'ol/geom/Polygon.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Fill, Stroke, Style } from 'ol/style.js';
import outlines from '../data/district-outlines.json';
import codes from '../data/districts.json';
import { imageToMap } from './coordinates.js';
import type { Localization } from './locale.js';
import { securityDetails } from './security-details.js';

export type DistrictId = keyof typeof outlines;

export function createDistrictLayer() {
  const fill = new Fill({ color: [0, 0, 0, 0] });
  const normal = new Style({ fill });
  const colors = new Set(Object.values(codes).map(({ color }) => color));
  const highlighted = new Map(Array.from(colors, (color) => [color, new Style({
    fill,
    stroke: new Stroke({ color, width: 2.5 }),
    zIndex: 1,
  })]));
  const features = (Object.keys(outlines) as DistrictId[]).map((id) =>
    new Feature({
      districtId: id,
      geometry: new Polygon([outlines[id].outline.map(([x, y]) => imageToMap(x, y))]),
    }),
  );
  let selected: DistrictId | undefined;
  const layer = new VectorLayer({
    source: new VectorSource({ features }),
    style: (feature) => {
      const id: DistrictId = feature.get('districtId');
      return id === selected ? highlighted.get(codes[id].color) : normal;
    },
  });
  return {
    layer,
    select(id?: DistrictId) {
      if (id === selected) return;
      selected = id;
      layer.changed();
    },
  };
}

export function districtDetails(id: DistrictId, localization: Localization, showGmInformation: boolean) {
  const { districtText, publicationTitle } = localization;
  const { name, description } = districtText(id);
  const record = document.createElement('article');
  const header = document.createElement('header');
  const title = document.createElement('h2');
  const source = document.createElement('span');
  const summary = document.createElement('p');
  record.className = 'location-record';
  title.textContent = name;
  source.className = 'location-source';
  source.textContent = publicationTitle('night_city_2045');
  summary.textContent = description;
  header.append(title, source);
  record.append(header, summary);
  if (showGmInformation) record.append(securityDetails(codes[id], localization));
  return record;
}
