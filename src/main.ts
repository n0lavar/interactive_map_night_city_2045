import 'ol/ol.css';
import './styles.css';
import Feature, { type FeatureLike } from 'ol/Feature.js';
import OpenLayersMap from 'ol/Map.js';
import View from 'ol/View.js';
import Point from 'ol/geom/Point.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import Projection from 'ol/proj/Projection.js';
import VectorSource from 'ol/source/Vector.js';
import Zoomify from 'ol/source/Zoomify.js';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js';
import { height, id, tileBaseUrl, width } from '../data/map.json';
import { points } from '../data/locations.json';
import { imageToMap } from './coordinates.js';
import { locationCount, locationText, messages, type Locale } from './locale.js';

const extent = [0, 0, width, height];
const projection = new Projection({ code: id, units: 'pixels', extent });
const tiles = new Zoomify({
  url: `${import.meta.env.BASE_URL}${tileBaseUrl}`,
  size: [width, height],
  extent,
  projection,
});

const dot = new Style({
  image: new Circle({
    radius: 4,
    fill: new Fill({ color: '#ffe16b' }),
    stroke: new Stroke({ color: '#101219', width: 1.5 }),
  }),
});
const labelFill = new Fill({ color: '#fff9e7' });
const labelOutline = new Stroke({ color: '#101219', width: 3 });
const features = points.map(({ x, y, locations }) =>
  new Feature({ geometry: new Point(imageToMap(x, y)), locations }),
);
const locationTotal = points.reduce((total, point) => total + point.locations.length, 0);
const source = new VectorSource({ features });
const markerLayer = new VectorLayer({ source, style: dot });
const labelLayer = new VectorLayer({ source, declutter: true });
const view = new View({
  projection,
  extent,
  constrainOnlyCenter: true,
  enableRotation: false,
  resolutions: [...tiles.getTileGridForProjection(projection).getResolutions(), 0.5, 0.25],
});
const map = new OpenLayersMap({
  target: 'map',
  controls: [],
  layers: [new TileLayer({ source: tiles }), markerLayer, labelLayer],
  view,
});

const mapRegion = document.querySelector<HTMLDivElement>('#map')!;
const controls = document.querySelector<HTMLDivElement>('.map-controls')!;
const fitButton = document.querySelector<HTMLButtonElement>('#fit-map')!;
const zoomIn = document.querySelector<HTMLButtonElement>('#zoom-in')!;
const zoomOut = document.querySelector<HTMLButtonElement>('#zoom-out')!;
const language = document.querySelector<HTMLSelectElement>('#language')!;
const count = document.querySelector<HTMLSpanElement>('#location-count')!;
const cityName = document.querySelector<HTMLSpanElement>('#city-name')!;
const startup = document.querySelector<HTMLParagraphElement>('#map-startup')!;
const detailsPanel = document.querySelector<HTMLElement>('#location-details')!;
const records = document.querySelector<HTMLDivElement>('#location-records')!;
const closeButton = document.querySelector<HTMLButtonElement>('#close-details')!;

let locale: Locale = localStorage.getItem('night-city-language') === 'ru' ? 'ru' : 'en';
let selected: Feature | undefined;

function locationsAtPoint(feature: FeatureLike): string[] {
  return feature.get('locations');
}

function showSelection() {
  const locations = selected ? locationsAtPoint(selected) : [];
  records.replaceChildren(...locations.map((reference, index) => {
    const text = locationText(locale, reference);
    const record = document.createElement('details');
    const summary = document.createElement('summary');
    const name = document.createElement('span');
    const attribution = document.createElement('span');
    const description = document.createElement('p');
    name.textContent = text.name;
    attribution.textContent = `${text.publication} · ${text.code}`;
    attribution.className = 'location-source';
    description.textContent = text.description;
    summary.append(name, attribution);
    record.append(summary, description);
    record.open = index === 0;
    return record;
  }));
  detailsPanel.hidden = !selected;
}

function closeDetails() {
  selected = undefined;
  showSelection();
}

function setLanguage(nextLocale: Locale) {
  locale = nextLocale;
  document.documentElement.lang = locale;
  language.value = locale;
  const text = messages[locale];
  document.title = text.title;
  cityName.textContent = text.cityName;
  startup.textContent = text.startup;
  language.options[0].textContent = text.english;
  language.options[1].textContent = text.russian;
  language.setAttribute('aria-label', text.language);
  mapRegion.setAttribute('aria-label', text.map);
  controls.setAttribute('aria-label', text.controls);
  detailsPanel.setAttribute('aria-label', text.locationDetails);
  closeButton.setAttribute('aria-label', text.closeDetails);
  zoomIn.setAttribute('aria-label', text.zoomIn);
  zoomOut.setAttribute('aria-label', text.zoomOut);
  fitButton.textContent = text.fitMap;
  count.textContent = locationCount(locale, locationTotal);

  const styles = new Map<FeatureLike, Style>(features.map((feature) => {
    const names = new Set(locationsAtPoint(feature).map((reference) => locationText(locale, reference).name));
    return [feature, new Style({ text: new Text({
      text: [...names].join('\n'),
      font: '600 13px system-ui, sans-serif',
      textAlign: 'left',
      offsetX: 9,
      padding: [2, 3, 2, 3],
      fill: labelFill,
      stroke: labelOutline,
    }) })];
  }));
  labelLayer.setStyle((feature) => styles.get(feature));
  showSelection();
}

function fitMap() {
  view.fit(extent, { padding: [16, 16, 16, 16] });
}

fitButton.addEventListener('click', fitMap);
zoomIn.addEventListener('click', () => view.adjustZoom(1));
zoomOut.addEventListener('click', () => view.adjustZoom(-1));
closeButton.addEventListener('click', () => {
  closeDetails();
  mapRegion.focus();
});
document.addEventListener('keydown', ({ key }) => {
  if (key === 'Escape' && selected) {
    closeDetails();
    mapRegion.focus();
  }
});
language.addEventListener('change', () => {
  setLanguage(language.value === 'ru' ? 'ru' : 'en');
  localStorage.setItem('night-city-language', locale);
});
map.on('singleclick', ({ pixel }) => {
  const hit = map.forEachFeatureAtPixel(pixel, (feature) => feature, {
    layerFilter: (layer) => layer === markerLayer,
    hitTolerance: 6,
  });
  selected = hit instanceof Feature ? hit : undefined;
  showSelection();
});

setLanguage(locale);
map.once('rendercomplete', () => startup.remove());
fitMap();
