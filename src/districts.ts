import Feature from 'ol/Feature.js';
import Polygon from 'ol/geom/Polygon.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Fill, Stroke, Style } from 'ol/style.js';
import { districtTintExclusions } from '../data/map.json';
import outlines from '../data/district-outlines.json';
import codes from '../data/districts.json';
import { colors, unrated } from '../data/security-palette.json';
import { imageToMap } from './coordinates.js';
import type { Localization } from './locale.js';
import { recordNotes } from './record-notes.js';
import { securityDetails } from './security-details.js';

export type DistrictId = keyof typeof outlines;

export function createDistrictLayer() {
  const palette: Record<number, string> = colors;
  const hitArea = new Style({ fill: new Fill({ color: 'transparent' }) });
  let selected: DistrictId | undefined;
  const features = (Object.keys(outlines) as DistrictId[]).map((id) => {
    const ring = outlines[id].outline.map(([x, y]) => imageToMap(x, y));
    const geometry = new Polygon([ring]);
    const feature = new Feature({ districtId: id, geometry });
    const { securityCode } = codes[id];
    const color = securityCode === null ? unrated : palette[securityCode];
    const normal: Style[] = [];
    // Keep the full district selectable even where the tint has a hole.
    const crater = id === 'The Hot Zone' ? districtTintExclusions['Hot Zone crater'] : undefined;
    if (crater || securityCode === null) normal.push(hitArea);
    if (securityCode !== null) {
      normal.push(new Style({
        geometry: crater ? new Polygon([ring, crater.map(([x, y]) => imageToMap(x, y))]) : geometry,
        fill: new Fill({ color: color + 'ad' }),
      }));
    }
    const highlighted = [...normal, new Style({ stroke: new Stroke({ color, width: 2.5 }), zIndex: 1 })];
    feature.setStyle(() => id === selected ? highlighted : normal);
    return feature;
  });
  const layer = new VectorLayer({
    className: 'ol-layer district-tints',
    source: new VectorSource({ features }),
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
  const { name, description, notes } = districtText(id);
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
  if (notes) record.append(recordNotes(localization.messages.locationNotes, notes));
  return record;
}
