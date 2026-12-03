import 'ol/ol.css';
import './styles.css';
import Feature from 'ol/Feature.js';
import OpenLayersMap from 'ol/Map.js';
import Overlay from 'ol/Overlay.js';
import View from 'ol/View.js';
import Point from 'ol/geom/Point.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import Projection from 'ol/proj/Projection.js';
import VectorSource from 'ol/source/Vector.js';
import Zoomify from 'ol/source/Zoomify.js';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js';
import { height, id, tileBaseUrl, width } from '../data/map.json';
import atlasPoints from '../data/night_city_atlas.json';
import { imageToMap } from './coordinates.js';
import { locationCount, locationName, messages, type Locale } from './locale.js';

const sourceId = 'night_city_atlas';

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
const features = atlasPoints.map((point) => {
  const feature = new Feature({ geometry: new Point(imageToMap(point.x, point.y)), code: point.code });
  feature.setId(`${sourceId}:${point.code}`);
  return feature;
});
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
const popup = document.querySelector<HTMLParagraphElement>('#location-name')!;
const tooltip = new Overlay({ element: popup, positioning: 'bottom-center', offset: [0, -10], stopEvent: false });
map.addOverlay(tooltip);

let locale: Locale = localStorage.getItem('night-city-language') === 'ru' ? 'ru' : 'en';
let selected: Feature | undefined;

function showSelection() {
  popup.textContent = selected ? locationName(locale, sourceId, selected.get('code')) : '';
  popup.hidden = !selected;
  const geometry = selected?.getGeometry();
  tooltip.setPosition(geometry instanceof Point ? geometry.getCoordinates() : undefined);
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
  zoomIn.setAttribute('aria-label', text.zoomIn);
  zoomOut.setAttribute('aria-label', text.zoomOut);
  fitButton.textContent = text.fitMap;
  count.textContent = locationCount(locale, features.length);

  const styles = new Map(features.map((feature) => {
    return [feature.getId(), new Style({ text: new Text({
      text: locationName(locale, sourceId, feature.get('code')),
      font: '600 13px system-ui, sans-serif',
      textAlign: 'left',
      offsetX: 9,
      padding: [2, 3, 2, 3],
      fill: labelFill,
      stroke: labelOutline,
    }) })];
  }));
  labelLayer.setStyle((feature) => styles.get(feature.getId()));
  showSelection();
}

function fitMap() {
  view.fit(extent, { padding: [16, 16, 16, 16] });
}

fitButton.addEventListener('click', fitMap);
zoomIn.addEventListener('click', () => view.adjustZoom(1));
zoomOut.addEventListener('click', () => view.adjustZoom(-1));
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
