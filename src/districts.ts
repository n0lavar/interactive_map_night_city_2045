import Feature from 'ol/Feature.js';
import Polygon from 'ol/geom/Polygon.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Fill, Stroke, Style } from 'ol/style.js';
import outlines from '../data/district-outlines.json';
import codes from '../data/districts.json';
import { imageToMap } from './coordinates.js';
import type { Localization } from './locale.js';

export type DistrictId = keyof typeof outlines;

export function createDistrictLayer() {
  const normal = new Style({
    fill: new Fill({ color: 'rgba(105, 204, 223, 0.10)' }),
    stroke: new Stroke({ color: 'rgba(149, 216, 229, 0.42)', width: 1 }),
  });
  const highlighted = new Style({
    fill: new Fill({ color: 'rgba(105, 204, 223, 0.27)' }),
    stroke: new Stroke({ color: '#a4ecf7', width: 2 }),
    zIndex: 1,
  });
  const features = (Object.keys(outlines) as DistrictId[]).map((id) =>
    new Feature({
      districtId: id,
      geometry: new Polygon([outlines[id].outline.map(([x, y]) => imageToMap(x, y))]),
    }),
  );
  let selected: DistrictId | undefined;
  const layer = new VectorLayer({
    source: new VectorSource({ features }),
    style: (feature) => feature.get('districtId') === selected ? highlighted : normal,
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

export function districtDetails(id: DistrictId, localization: Localization) {
  const { districtText, formatNumber, messages, publicationTitle } = localization;
  const { name, description } = districtText(id);
  const { securityCode, faction, intensity, utilityCode } = codes[id];
  const record = document.createElement('article');
  const header = document.createElement('header');
  const title = document.createElement('h2');
  const source = document.createElement('span');
  const summary = document.createElement('p');
  const stats = document.createElement('dl');
  record.className = 'location-record';
  title.textContent = name;
  source.className = 'location-source';
  source.textContent = publicationTitle('night_city_2045');
  summary.textContent = description;
  stats.className = 'district-codes';
  const fields = [
    [messages.districtSecurity, securityCode === null ? null : formatNumber(securityCode)],
    [messages.districtFaction, faction.join(' · ')],
    [messages.districtIntensity, intensity],
    [messages.districtUtility, typeof utilityCode === 'number' ? formatNumber(utilityCode) : utilityCode],
  ];
  for (const [label, value] of fields) {
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    definition.textContent = value || messages.districtUnknown;
    stats.append(term, definition);
  }
  header.append(title, source);
  record.append(header, summary, stats);
  return record;
}
