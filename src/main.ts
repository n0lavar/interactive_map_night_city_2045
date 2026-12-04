import 'ol/ol.css';
import './styles.css';
import Feature, { type FeatureLike } from 'ol/Feature.js';
import OpenLayersMap from 'ol/Map.js';
import View from 'ol/View.js';
import Point from 'ol/geom/Point.js';
import { defaults as defaultInteractions } from 'ol/interaction/defaults.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import Projection from 'ol/proj/Projection.js';
import VectorSource from 'ol/source/Vector.js';
import Zoomify from 'ol/source/Zoomify.js';
import { Circle, Fill, Icon, Stroke, Style, Text } from 'ol/style.js';
import { apply } from 'ol/transform.js';
import { districtTileBaseUrl, height, id, tileBaseUrl, width } from '../data/map.json';
import { points, sources } from '../data/locations.json';
import { imageToMap } from './coordinates.js';
import { createDistrictLayer, districtDetails, type DistrictId } from './districts.js';
import { createFilterPanel } from './filter-panel.js';
import { loadLocale, type Locale, type Localization } from './locale.js';
import { rememberControls, saveControlPreference } from './preferences.js';
import { securityDetails, type SecurityFields } from './security-details.js';
import { resolveTagIcons } from './tag-icons.js';
import { createTransitLayer } from './transit.js';

const extent = [0, 0, width, height];
const projection = new Projection({ code: id, units: 'pixels', extent });
function createArtworkSource(baseUrl: string, transition?: number) {
  return new Zoomify({
    url: `${import.meta.env.BASE_URL}${baseUrl}{TileGroup}/{z}-{x}-{y}.webp`,
    size: [width, height],
    extent,
    projection,
    transition,
  });
}
const tiles = createArtworkSource(tileBaseUrl);
const districtArtworkLayer = new TileLayer({ source: createArtworkSource(districtTileBaseUrl, 0) });

const dot = new Style({
  image: new Circle({
    radius: 6,
    fill: new Fill({ color: '#ffe16b' }),
    stroke: new Stroke({ color: '#101219', width: 1.5 }),
  }),
});
const iconFiles = Object.keys(import.meta.glob('/public/icons/*.png'));
const iconUrls = new Map(iconFiles.map((path) => {
  const file = path.slice('/public/'.length);
  return [file.slice('icons/'.length, -'.png'.length), `${import.meta.env.BASE_URL}${file}`];
}));
const iconSize = 26;
const iconStep = iconSize + 2;
const dotLayout = { styles: [dot], halfWidth: 7, halfHeight: 7 };

function markerLayout(tags: string[]) {
  const urls = resolveTagIcons(tags, iconUrls);
  if (urls.length === 0) return dotLayout;

  const rowSpan = (urls.length - 1) * iconStep;
  const styles = urls.map((src, index) => new Style({
    image: new Icon({
      src,
      width: iconSize,
      height: iconSize,
      displacement: [index * iconStep - rowSpan / 2, 0],
    }),
  }));
  return { styles, halfWidth: (rowSpan + iconSize) / 2, halfHeight: iconSize / 2 };
}

type Bounds = { left: number; top: number; right: number; bottom: number };

const labelFont = '600 16px system-ui, sans-serif';
const labelFill = new Fill({ color: '#fff9e7' });
const labelOutline = new Stroke({ color: '#101219', width: 3 });
const labelGap = 6;
const labelMeasure = document.createElement('canvas').getContext('2d')!;
labelMeasure.font = labelFont;

function overlaps(a: Bounds, b: Bounds) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function labelLayout(text: string, halfWidth: number, halfHeight: number) {
  const lines = text.split('\n');
  const width = Math.ceil(Math.max(...lines.map((line) => labelMeasure.measureText(line).width))) + 8;
  const height = lines.length * 20 + 4;
  const horizontalOffset = halfWidth + labelGap + width / 2;
  const verticalOffset = halfHeight + labelGap + height / 2;
  const offsets = [[horizontalOffset, 0], [-horizontalOffset, 0], [0, -verticalOffset], [0, verticalOffset]];
  return offsets.map(([offsetX, offsetY]) => ({
    bounds: {
      left: offsetX - width / 2,
      top: offsetY - height / 2,
      right: offsetX + width / 2,
      bottom: offsetY + height / 2,
    },
    style: new Style({ text: new Text({
      text,
      font: labelFont,
      offsetX,
      offsetY,
      fill: labelFill,
      stroke: labelOutline,
    }) }),
  }));
}

type PublicationLocation = { code: string; tags?: string[]; security?: SecurityFields[] };
const publications = import.meta.glob<PublicationLocation[]>('../data/*.json', {
  eager: true,
  import: 'default',
});
const locationsByReference = new Map<string, PublicationLocation>(sources.flatMap((source) =>
  publications[`../data/${source}.json`].map((location) => [`${source}:${location.code}`, location] as const),
));
const features = points.map(({ x, y, locations }) =>
  new Feature({
    geometry: new Point(imageToMap(x, y)),
    locations,
  }),
);
const filterTags = [...new Set(points.flatMap(({ locations }) =>
  locations.flatMap((reference) => locationsByReference.get(reference)?.tags ?? []),
))];
const visibleLocations = new Map<Feature<Point>, string[]>();
const source = new VectorSource<Feature<Point>>();
const markerLayer = new VectorLayer({ source, style: (feature) => feature.get('marker').styles });
const labelCandidates = new Map<FeatureLike, ReturnType<typeof labelLayout>>();
let placedLabels = new Map<FeatureLike, { bounds: Bounds; style: Style }>();
let lastLabelView = '';
const labelLayer = new VectorLayer({
  source,
  style: (feature) => placedLabels.get(feature)?.style,
  updateWhileAnimating: true,
  updateWhileInteracting: true,
});
const districts = createDistrictLayer();
const transitLayer = createTransitLayer();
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
  interactions: defaultInteractions({ onFocusOnly: false }),
  layers: [new TileLayer({ source: tiles }), districtArtworkLayer, districts.layer, transitLayer, markerLayer, labelLayer],
  view,
});

map.on('precompose', ({ frameState }) => {
  if (!frameState || !labelCandidates.size) return;

  const { coordinateToPixelTransform, size: [width, height] } = frameState;
  const viewKey = [width, height, ...coordinateToPixelTransform].join(',');
  if (viewKey === lastLabelView) return;
  lastLabelView = viewKey;

  const viewport = { left: 0, top: 0, right: width, bottom: height };
  const markers = [];
  for (const feature of visibleLocations.keys()) {
    const [x, y] = apply(coordinateToPixelTransform, feature.getGeometry()!.getCoordinates());
    const { halfWidth, halfHeight } = feature.get('marker');
    const bounds = { left: x - halfWidth, top: y - halfHeight, right: x + halfWidth, bottom: y + halfHeight };
    if (overlaps(viewport, bounds)) markers.push({ feature, x, y, bounds });
  }

  const occupied = markers.map(({ bounds }) => bounds);
  const next = new Map<FeatureLike, { bounds: Bounds; style: Style }>();
  for (const { feature, x, y } of markers) {
    for (const { bounds, style } of labelCandidates.get(feature) ?? []) {
      const candidate = { left: x + bounds.left, top: y + bounds.top, right: x + bounds.right, bottom: y + bounds.bottom };
      if (candidate.left < 0 || candidate.top < 0 || candidate.right > width || candidate.bottom > height) continue;
      if (occupied.some((bounds) => overlaps(bounds, candidate))) continue;

      occupied.push(candidate);
      next.set(feature, { bounds: candidate, style });
      break;
    }
  }

  const stylesChanged = next.size !== placedLabels.size ||
    [...next].some(([feature, { style }]) => placedLabels.get(feature)?.style !== style);
  placedLabels = next;
  if (stylesChanged) labelLayer.changed();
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
const mapView = document.querySelector<HTMLDetailsElement>('#map-view')!;
const showLocations = document.querySelector<HTMLInputElement>('#show-locations')!;
const showDistricts = document.querySelector<HTMLInputElement>('#show-districts')!;
const showTransit = document.querySelector<HTMLInputElement>('#show-transit')!;
const showTransitStops = document.querySelector<HTMLButtonElement>('#show-transit-stops')!;
const showGmInformation = document.querySelector<HTMLInputElement>('#show-gm-information')!;

rememberControls(document.body);
startup.hidden = true;
let localization: Localization | undefined;
let selected: Feature<Point> | undefined;
let selectedReference: string | undefined;
let selectedDistrict: DistrictId | undefined;
const filterPanel = createFilterPanel(sources, filterTags, iconUrls, applyFilters);

function applyFilters() {
  if (!localization) return;
  const { enabledSources, selectedTags, matchAnyTag } = filterPanel;
  const requiredTags = [...selectedTags];
  const matchTags = matchAnyTag ? 'some' : 'every';
  const searchLocations = [];
  const { locationText, locationCount } = localization;

  source.clear(true);
  visibleLocations.clear();
  labelCandidates.clear();
  placedLabels.clear();
  lastLabelView = '';

  for (const feature of showLocations.checked ? features : []) {
    const locations: string[] = feature.get('locations');
    const visible = locations.filter((reference) =>
      enabledSources.has(reference.split(':')[0]) &&
      (requiredTags.length === 0 || requiredTags[matchTags]((tag) => locationsByReference.get(reference)?.tags?.includes(tag))),
    );
    if (!visible.length) continue;

    const layout = markerLayout(visible.flatMap((reference) => locationsByReference.get(reference)?.tags ?? []));
    feature.set('marker', layout);
    visibleLocations.set(feature, visible);
    const names = new Set(visible.map((reference) => locationText(reference).name));
    labelCandidates.set(feature, labelLayout([...names].join('\n'), layout.halfWidth, layout.halfHeight));
    for (const reference of visible) {
      searchLocations.push({ reference, select: () => {
        selected = feature;
        selectedReference = reference;
        selectedDistrict = undefined;
        view.animate({ center: feature.getGeometry()!.getCoordinates(), duration: 250 });
        showSelection();
        detailsPanel.scrollTop = 0;
        closeButton.focus();
      } });
    }
  }

  source.addFeatures([...visibleLocations.keys()]);
  filterPanel.setLocations(searchLocations);
  count.textContent = locationCount(searchLocations.length);
  if (selected && !visibleLocations.has(selected)) selected = undefined;
  if (selectedReference && (!selected || !visibleLocations.get(selected)?.includes(selectedReference))) {
    selectedReference = undefined;
  }
  showSelection();
}

function showSelection() {
  if (!localization) return;
  const currentLocale = localization;
  const { locationText, tagLabel, messages } = currentLocale;
  districts.select(selectedDistrict);
  detailsPanel.setAttribute('aria-label', selectedDistrict ? messages.districtDetails : messages.locationDetails);
  closeButton.setAttribute('aria-label', selectedDistrict ? messages.closeDistrictDetails : messages.closeDetails);
  if (selectedDistrict) {
    records.replaceChildren(districtDetails(selectedDistrict, currentLocale, showGmInformation.checked));
    detailsPanel.hidden = false;
    return;
  }
  const visible = selected ? visibleLocations.get(selected) ?? [] : [];
  const locations = selectedReference
    ? [selectedReference, ...visible.filter((reference) => reference !== selectedReference)]
    : visible;
  records.replaceChildren(...locations.map((reference) => {
    const text = locationText(reference);
    const record = document.createElement('article');
    const heading = document.createElement('header');
    const name = document.createElement('h2');
    const attribution = document.createElement('span');
    const description = document.createElement('p');
    record.className = 'location-record';
    name.textContent = text.name;
    attribution.textContent = `${text.publication} · ${text.code}`;
    attribution.className = 'location-source';
    description.textContent = text.description;
    heading.append(name, attribution);
    record.append(heading, description);
    const location = locationsByReference.get(reference);
    if (showGmInformation.checked) {
      for (const security of location?.security ?? []) {
        record.append(securityDetails(security, currentLocale));
      }
    }
    const tags = location?.tags;
    if (tags?.length) {
      const tagPaths = document.createElement('p');
      tagPaths.textContent = `${messages.locationTags}: ${tags.map(tagLabel).join(' · ')}`;
      record.append(tagPaths);
    }
    if (text.notes) {
      const notes = document.createElement('p');
      const label = document.createElement('strong');
      label.textContent = messages.locationNotes;
      notes.className = 'location-notes';
      notes.append(label, document.createTextNode(` ${text.notes}`));
      record.append(notes);
    }
    return record;
  }));
  detailsPanel.hidden = !selected;
}

function closeDetails() {
  selected = undefined;
  selectedReference = undefined;
  selectedDistrict = undefined;
  showSelection();
}

async function setLanguage(locale: Locale) {
  const next = await loadLocale(locale);
  if (language.value !== locale) return;
  localization = next;
  const { messages: text } = next;
  document.documentElement.lang = locale;
  document.title = text.title;
  cityName.textContent = text.cityName;
  startup.textContent = text.startup;
  startup.hidden = false;
  language.options[0].textContent = text.english;
  language.options[1].textContent = text.russian;
  language.setAttribute('aria-label', text.language);
  mapRegion.setAttribute('aria-label', text.map);
  controls.setAttribute('aria-label', text.controls);
  zoomIn.setAttribute('aria-label', text.zoomIn);
  zoomOut.setAttribute('aria-label', text.zoomOut);
  fitButton.textContent = text.fitMap;
  document.querySelector('#view-heading')!.textContent = text.viewMenu;
  document.querySelector('#show-locations-label')!.textContent = text.viewLocations;
  document.querySelector('#show-districts-label')!.textContent = text.viewDistricts;
  document.querySelector('#show-transit-label')!.textContent = text.viewTransit;
  showTransitStops.textContent = text.viewTransitStops;
  document.querySelector('#show-gm-information-label')!.textContent = text.viewGmInformation;
  mapView.hidden = false;
  filterPanel.setLanguage(next);
  applyFilters();
}

function fitMap() {
  view.fit(extent, { padding: [16, 16, 16, 16] });
}

function updateLanguage() {
  const locale = language.value === 'ru' ? 'ru' : 'en';
  void setLanguage(locale).catch((error) => console.error(error));
}

fitButton.addEventListener('click', fitMap);
zoomIn.addEventListener('click', () => view.adjustZoom(1));
zoomOut.addEventListener('click', () => view.adjustZoom(-1));
closeButton.addEventListener('click', () => {
  closeDetails();
  mapRegion.focus();
});
document.addEventListener('keydown', ({ key, target }) => {
  if (key === 'Escape' && (selected || selectedDistrict) &&
      !(target instanceof Element && target.closest('.map-menus'))) {
    closeDetails();
    mapRegion.focus();
  }
});
language.addEventListener('change', updateLanguage);
showLocations.addEventListener('change', applyFilters);
showGmInformation.addEventListener('change', showSelection);
transitLayer.setVisible(showTransit.checked);
showTransit.addEventListener('change', () => transitLayer.setVisible(showTransit.checked));
showTransitStops.addEventListener('click', () => {
  showLocations.checked = true;
  saveControlPreference(showLocations);
  filterPanel.selectOnlyTagBranch('transport');
});
districtArtworkLayer.setVisible(showDistricts.checked);
districts.layer.setVisible(showDistricts.checked);
showDistricts.addEventListener('change', () => {
  districtArtworkLayer.setVisible(showDistricts.checked);
  districts.layer.setVisible(showDistricts.checked);
  if (!showDistricts.checked && selectedDistrict) closeDetails();
});
map.on('click', ({ pixel }) => {
  const [x, y] = pixel;
  // Offset labels can extend beyond OpenLayers' hit buffer around their point geometry.
  const label = [...placedLabels].find(([, { bounds }]) =>
    x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom,
  );
  // Both the label placements and the marker layer use the same point features.
  const hit = (label?.[0] ?? map.forEachFeatureAtPixel(pixel, (feature) => feature, {
    layerFilter: (layer) => layer === markerLayer,
    hitTolerance: 6,
  })) as Feature<Point> | undefined;
  selected = hit && visibleLocations.has(hit) ? hit : undefined;
  selectedReference = undefined;
  selectedDistrict = !selected && showDistricts.checked
    ? map.forEachFeatureAtPixel<DistrictId>(pixel, (feature) => feature.get('districtId'), {
      layerFilter: (layer) => layer === districts.layer,
    })
    : undefined;
  showSelection();
  detailsPanel.scrollTop = 0;
});

map.once('rendercomplete', () => startup.remove());
fitMap();
updateLanguage();
