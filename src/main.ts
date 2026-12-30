import 'ol/ol.css';
import Feature, { type FeatureLike } from 'ol/Feature.js';
import OpenLayersMap from 'ol/Map.js';
import View from 'ol/View.js';
import ViewHint from 'ol/ViewHint.js';
import type { Coordinate } from 'ol/coordinate.js';
import Point from 'ol/geom/Point.js';
import { defaults as defaultInteractions } from 'ol/interaction/defaults.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import Projection from 'ol/proj/Projection.js';
import VectorSource from 'ol/source/Vector.js';
import Zoomify from 'ol/source/Zoomify.js';
import { Circle, Fill, Icon, Stroke, Style, Text } from 'ol/style.js';
import { apply } from 'ol/transform.js';
import { height, id, tileBaseUrl, width } from '../data/map.json';
import { points, sources } from '../data/locations.json';
import { imageToMap, mapToImage } from './coordinates.js';
import { createDistrictLayer, districtDetails, type DistrictId } from './districts.js';
import { createFilterPanel } from './filter-panel.js';
import { createGpsPanel } from './gps-panel.js';
import { labelOverlapsBounds, overlaps, type Bounds } from './label-collisions.js';
import { loadLocale, parseCustomLocale, type CustomLocale, type Localization } from './locale.js';
import { markerLabel } from './marker-label.js';
import { readJsonPreference, writeJsonPreference, readPreference, rememberControls, saveControlPreference, writePreference } from './preferences.js';
import { recordNotes } from './record-notes.js';
import { securityDetails, type SecurityFields } from './security-details.js';
import { createStreetLayers } from './streets.js';
import { resolveTagIcons } from './tag-icons.js';
import { createTransitLayer } from './transit.js';
import { createWaterOverlay } from './water-overlay.js';
import { setupAnalytics, track } from './analytics.js';

const extent = [0, 0, width, height];
const projection = new Projection({ code: id, units: 'pixels', extent });
const tiles = new Zoomify({
  url: `${import.meta.env.BASE_URL}${tileBaseUrl}{TileGroup}/{z}-{x}-{y}.webp`,
  size: [width, height],
  extent,
  projection,
  transition: 0,
});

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

const labelFont = '600 16px system-ui, sans-serif';
const labelFill = new Fill({ color: '#fff9e7' });
const labelOutline = new Stroke({ color: '#101219', width: 3 });
const labelGap = 6;
const labelMeasure = document.createElement('canvas').getContext('2d')!;
labelMeasure.font = labelFont;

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
// Publication files share data/ with the other catalogs. Exclude the large lazily loaded ones,
// which would otherwise be bundled eagerly with the startup code.
const publications = import.meta.glob<PublicationLocation[]>([
  '../data/*.json',
  '!../data/road-network.json',
  '!../data/water-mask.json',
], { eager: true, import: 'default' });
const locationsByReference = new Map<string, PublicationLocation & { filterTags: string[] }>(sources.flatMap((source) =>
  publications[`../data/${source}.json`].map((location) => {
    const tags = location.tags ?? [];
    const filterTags = tags.filter((tag) => !tags.some((child) => child.startsWith(`${tag}.`)));
    return [`${source}:${location.code}`, { ...location, filterTags }] as const;
  }),
));
const features = points.map(({ x, y, locations }) =>
  new Feature({
    geometry: new Point(imageToMap(x, y)),
    locations,
  }),
);
const filterTags = [...new Set(points.flatMap(({ locations }) =>
  locations.flatMap((reference) => locationsByReference.get(reference)?.filterTags ?? []),
))];
const visibleLocations = new Map<Feature<Point>, string[]>();
const source = new VectorSource<Feature<Point>>();
const markerLayer = new VectorLayer({ source, style: (feature) => feature.get('marker').styles });
const labelCandidates = new Map<FeatureLike, ReturnType<typeof labelLayout>>();
type PlacedLabel = { coordinate: Coordinate; bounds: Bounds; style: Style };
let placedLabels = new Map<FeatureLike, PlacedLabel>();
let lastLabelView = '';
const labelLayer = new VectorLayer({
  source,
  style: (feature) => placedLabels.get(feature)?.style,
});
const districts = createDistrictLayer();
const transitLayer = createTransitLayer();
const waterOverlay = createWaterOverlay(projection);
const streets = createStreetLayers();
const gps = createGpsPanel(showGpsRoute);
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
  layers: [
    new TileLayer({ source: tiles }), districts.layer, transitLayer,
    waterOverlay.layer, streets.geometry, streets.selection, streets.names, markerLayer, labelLayer, gps.layer,
  ],
  view,
});

map.on('precompose', ({ frameState }) => {
  if (!frameState) return;
  // Keep the current label batches until the pan or zoom has settled.
  if (frameState.viewHints[ViewHint.ANIMATING] || frameState.viewHints[ViewHint.INTERACTING]) return;

  const { coordinateToPixelTransform, size: [width, height], viewState } = frameState;
  const viewKey = [width, height, streets.names.getVisible(), ...coordinateToPixelTransform].join(',');
  if (viewKey === lastLabelView) return;
  lastLabelView = viewKey;

  const viewport = { left: 0, top: 0, right: width, bottom: height };
  const streetLabels = streets.placeNames(coordinateToPixelTransform, viewState.resolution, viewport);
  const markers = [];
  for (const feature of visibleLocations.keys()) {
    const coordinate = feature.getGeometry()!.getCoordinates();
    const [x, y] = apply(coordinateToPixelTransform, coordinate.slice());
    const { halfWidth, halfHeight } = feature.get('marker');
    const bounds = { left: x - halfWidth, top: y - halfHeight, right: x + halfWidth, bottom: y + halfHeight };
    if (overlaps(viewport, bounds)) markers.push({ feature, coordinate, x, y, bounds });
  }

  const occupied = markers.map(({ bounds }) => bounds);
  const next = new Map<FeatureLike, PlacedLabel>();
  for (const { feature, coordinate, x, y } of markers) {
    for (const { bounds, style } of labelCandidates.get(feature) ?? []) {
      const candidate = { left: x + bounds.left, top: y + bounds.top, right: x + bounds.right, bottom: y + bounds.bottom };
      if (candidate.left < 0 || candidate.top < 0 || candidate.right > width || candidate.bottom > height) continue;
      if (occupied.some((bounds) => overlaps(bounds, candidate))) continue;
      if (streetLabels.some((streetLabel) => labelOverlapsBounds(streetLabel, candidate))) continue;

      occupied.push(candidate);
      next.set(feature, { coordinate, bounds, style });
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
const mapTitle = document.querySelector('#map-title')!;
const mapSubtitle = document.querySelector('#map-subtitle')!;
const donate = document.querySelector<HTMLDetailsElement>('.donate')!;
setupAnalytics(donate);
const donateLabel = document.querySelector('#donate-label')!;
const supportIntro = document.querySelector('#support-intro')!;
const supportProjects = document.querySelector('#support-projects')!;
const licenseLabel = document.querySelector('#license-label')!;
const startup = document.querySelector<HTMLParagraphElement>('#map-startup')!;
const detailsPanel = document.querySelector<HTMLElement>('#location-details')!;
const records = document.querySelector<HTMLDivElement>('#location-records')!;
const closeButton = document.querySelector<HTMLButtonElement>('#close-details')!;
const mapView = document.querySelector<HTMLDetailsElement>('#map-view')!;
const showLocations = document.querySelector<HTMLInputElement>('#show-locations')!;
const showDistricts = document.querySelector<HTMLInputElement>('#show-districts')!;
const showStreetNames = document.querySelector<HTMLInputElement>('#show-street-names')!;
const showTransit = document.querySelector<HTMLInputElement>('#show-transit')!;
const showTransitStops = document.querySelector<HTMLButtonElement>('#show-transit-stops')!;
const showGmInformation = document.querySelector<HTMLInputElement>('#show-gm-information')!;
const streetGeometryPreference = 'night-city-control:show-street-geometry';
const waterOverlayPreference = 'night-city-control:show-water-contours';
let showRoadGeometry = readPreference(streetGeometryPreference) === 'true';
let showWaterOverlay = readPreference(waterOverlayPreference) === 'true';
let gpsActive = false;

const localeFile = document.querySelector<HTMLInputElement>('#locale-file')!;
const uploadOption = language.querySelector<HTMLOptionElement>('[value="upload"]')!;
const customKey = 'night-city-custom-locale';
const customLocales = new Map<string, CustomLocale>();
const localeLabels = new Set<string>();
function addCustomLocale(locale: CustomLocale) {
  // Keep the original option value for the previously saved translation.
  const id = customLocales.size ? `custom-${customLocales.size}` : 'custom';
  customLocales.set(id, locale);
  let label = locale.name;
  for (let i = 2; localeLabels.has(label); i++) label = `${locale.name} (${i})`;
  localeLabels.add(label);
  language.add(new Option(label, id), uploadOption);
  return id;
}
const savedLocales = readJsonPreference(customKey);
for (const entry of Array.isArray(savedLocales) ? savedLocales : [savedLocales]) {
  const locale = parseCustomLocale(entry);
  if (locale) addCustomLocale(locale);
}
rememberControls(document.body);
let selectedLanguage = language.value;
let localization: Localization | undefined;
let selected: Feature<Point> | undefined;
let selectedReference: string | undefined;
let selectedDistrict: DistrictId | undefined;
let selectedStreet: string | undefined;
const searchStreets = streets.streetIds.map((id) => ({ id, select: () => focusStreet(id) }));
const filterPanel = createFilterPanel(sources, filterTags, iconUrls, searchStreets, applyFilters);

function updateLayerVisibility() {
  markerLayer.setVisible(!gpsActive);
  labelLayer.setVisible(!gpsActive);
  districts.layer.setVisible(!gpsActive && showDistricts.checked);
  transitLayer.setVisible(showTransit.checked);
  streets.selection.setVisible(!gpsActive);
  streets.names.setVisible(!gpsActive && showStreetNames.checked);
  streets.setGeometryVisible(!gpsActive && showRoadGeometry);
  waterOverlay.setVisible(showWaterOverlay);
}

function showGpsRoute(active: boolean, fit: boolean) {
  if (gpsActive !== active) {
    gpsActive = active;
    if (active) closeDetails();
    updateLayerVisibility();
  }
  if (!active || !fit) return;
  const route = gps.layer.getSource()!.getExtent();
  if (!route) return;
  const menus = gps.menu.parentElement!;
  const menuBounds = menus.getBoundingClientRect();
  const mapBounds = mapRegion.getBoundingClientRect();
  const padding = getComputedStyle(menus).getPropertyValue('--gps-layout').trim() === 'top'
    ? [menuBounds.bottom - mapBounds.top + 18, 22, 24, 22]
    : [35, 38, 48, menuBounds.right - mapBounds.left + 24];
  view.cancelAnimations();
  view.fit(route, { padding, minResolution: 1, duration: 250 });
}

map.on('change:size', () => {
  if (gpsActive) showGpsRoute(true, true);
});

function applyFilters(refreshSearch = true) {
  if (!localization) return;
  const { enabledSources, matchesTags } = filterPanel;
  const searchLocations = [];
  const { locationText, locationCount, labelExceptions } = localization;

  source.clear(true);
  visibleLocations.clear();
  labelCandidates.clear();
  placedLabels.clear();
  lastLabelView = '';

  for (const feature of features) {
    const locations: string[] = feature.get('locations');
    const visible = locations.filter((reference) =>
      enabledSources.has(reference.split(':')[0]) &&
      matchesTags(locationsByReference.get(reference)?.filterTags ?? []),
    );
    if (!visible.length) continue;

    for (const reference of visible) {
      searchLocations.push({ reference, select: () => {
        focusLocation(feature, reference);
        closeButton.focus();
      } });
    }
    if (!showLocations.checked) continue;
    const layout = markerLayout(visible.flatMap((reference) => locationsByReference.get(reference)?.tags ?? []));
    feature.set('marker', layout);
    visibleLocations.set(feature, visible);
    const label = markerLabel(visible.map((reference) => locationText(reference).name), labelExceptions);
    labelCandidates.set(feature, labelLayout(label, layout.halfWidth, layout.halfHeight));
  }

  source.addFeatures([...visibleLocations.keys()]);
  if (refreshSearch) filterPanel.setLocations(searchLocations);
  filterPanel.setEnabled(showLocations.checked);
  count.textContent = locationCount(showLocations.checked ? searchLocations.length : 0);
  if (selected && !visibleLocations.has(selected)) selected = undefined;
  if (selectedReference && (!selected || !visibleLocations.get(selected)?.includes(selectedReference))) {
    selectedReference = undefined;
  }
  showSelection();
}

const selectionKey = `night-city-selection:${id}`;

function saveSelection() {
  writeJsonPreference(selectionKey, {
    location: selectedReference ?? selected?.get('locations')[0],
    district: selectedDistrict,
    street: selectedStreet,
  });
}

function restoreSelection() {
  const saved = readJsonPreference(selectionKey);
  if (!saved || typeof saved !== 'object') return;
  if ('location' in saved && typeof saved.location === 'string') {
    const reference = saved.location;
    selected = features.find((feature) => feature.get('locations').includes(reference));
    if (selected) selectedReference = reference;
  } else if ('district' in saved && showDistricts.checked) {
    selectedDistrict = districts.layer.getSource()?.getFeatures()
      .find((feature) => feature.get('districtId') === saved.district)?.get('districtId');
  } else if ('street' in saved && typeof saved.street === 'string' && streets.select(saved.street)) {
    selectedStreet = saved.street;
  }
}

function showSelection() {
  if (!localization) return;
  saveSelection();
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
    if (text.notes) record.append(recordNotes(messages.locationNotes, text.notes));
    return record;
  }));
  detailsPanel.hidden = !selected;
}

function closeDetails() {
  selected = undefined;
  selectedReference = undefined;
  selectedDistrict = undefined;
  clearStreetSelection();
  showSelection();
}

function clearStreetSelection() {
  if (!selectedStreet) return;
  selectedStreet = undefined;
  streets.select();
  saveSelection();
}

function selectLocation(feature: Feature<Point>, reference?: string) {
  clearStreetSelection();
  selected = feature;
  selectedReference = reference;
  selectedDistrict = undefined;
  showSelection();
  detailsPanel.scrollTop = 0;
}

function trackSearchNavigation(kind: 'location' | 'street') {
  return (completed: boolean) => {
    if (completed) void track(`search_select/${kind}`);
  };
}

function focusLocation(feature: Feature<Point>, reference: string) {
  selectLocation(feature, reference);
  const locationResolution = 1;
  view.cancelAnimations();
  view.animate({
    center: feature.getGeometry()!.getCoordinates(),
    resolution: Math.min(view.getResolution() ?? locationResolution, locationResolution),
    duration: 250,
  }, trackSearchNavigation('location'));
}

function focusStreet(id: string) {
  closeDetails();
  const streetExtent = streets.select(id);
  if (!streetExtent) return;

  selectedStreet = id;
  saveSelection();
  view.fit(streetExtent, {
    padding: [64, 64, 64, 64], minResolution: 1, duration: 250,
    callback: trackSearchNavigation('street'),
  });
}

function currentLanguage() {
  return customLocales.get(selectedLanguage) ?? (selectedLanguage === 'ru' ? 'ru' : 'en');
}

async function setLanguage() {
  const selection = currentLanguage();
  const next = await loadLocale(selection);
  if (selection !== currentLanguage()) return;
  if (!localization) restoreSelection();
  localization = next;
  const { messages: text } = next;
  document.documentElement.lang = next.locale;
  language.classList.toggle('custom', typeof selection !== 'string');
  language.title = typeof selection === 'string' ? text.language : language.selectedOptions[0].text;
  uploadOption.textContent = text.uploadLocale;
  document.title = text.title;
  mapTitle.textContent = text.title;
  mapSubtitle.textContent = text.headingSubtitle;
  donateLabel.textContent = text.donate;
  supportIntro.textContent = text.supportIntro;
  supportProjects.textContent = text.supportProjects;
  licenseLabel.textContent = `© ${text.licenseCredits}`;
  startup.textContent = text.startup;
  language.options[0].textContent = text.english;
  language.options[1].textContent = `${text.russian} (Kr45n1y)`;
  language.setAttribute('aria-label', text.language);
  mapRegion.setAttribute('aria-label', text.map);
  controls.setAttribute('aria-label', text.controls);
  zoomIn.setAttribute('aria-label', text.zoomIn);
  zoomOut.setAttribute('aria-label', text.zoomOut);
  fitButton.textContent = text.fitMap;
  document.querySelector('#view-heading')!.textContent = text.viewMenu;
  document.querySelector('#show-locations-label')!.textContent = text.viewLocations;
  document.querySelector('#show-districts-label')!.textContent = text.viewDistricts;
  document.querySelector('#show-street-names-label')!.textContent = text.viewStreetNames;
  streets.setNames(next.streetName);
  document.querySelector('#show-transit-label')!.textContent = text.viewTransit;
  showTransitStops.textContent = text.viewTransitStops;
  document.querySelector('#show-gm-information-label')!.textContent = text.viewGmInformation;
  mapView.hidden = false;
  filterPanel.setLanguage(next);
  const routeReady = gps.setLanguage(next);
  applyFilters();
  await routeReady;
}

function fitMap() {
  view.fit(extent, { padding: [16, 16, 16, 16] });
}

function updateLanguage() {
  return setLanguage().catch((error) => console.error(error));
}

fitButton.addEventListener('click', fitMap);
zoomIn.addEventListener('click', () => view.adjustZoom(1));
zoomOut.addEventListener('click', () => view.adjustZoom(-1));
closeButton.addEventListener('click', () => {
  closeDetails();
  mapRegion.focus();
});
document.addEventListener('pointerdown', (event) => {
  if (!event.composedPath().includes(donate)) donate.open = false;
});
donate.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('a')) donate.open = false;
});

document.addEventListener('keydown', (event) => {
  const { key, target } = event;
  if (key === '0' || key === '9') {
    if (event.defaultPrevented || event.repeat || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;

    if (key === '0') {
      showRoadGeometry = !showRoadGeometry;
      writePreference(streetGeometryPreference, String(showRoadGeometry));
    } else {
      showWaterOverlay = !showWaterOverlay;
      writePreference(waterOverlayPreference, String(showWaterOverlay));
    }
    updateLayerVisibility();
    event.preventDefault();
    return;
  }
  if (key !== 'Escape') return;
  if (donate.open) {
    donate.open = false;
    donate.querySelector('summary')!.focus();
    return;
  }
  clearStreetSelection();
  if ((selected || selectedDistrict) &&
      !(target instanceof Element && target.closest('.map-menus'))) {
    closeDetails();
    mapRegion.focus();
  }
});
language.addEventListener('change', () => {
  if (language.value === 'upload') {
    language.value = selectedLanguage;
    localeFile.click();
    return;
  }
  selectedLanguage = language.value;
  void updateLanguage();
});
localeFile.addEventListener('change', async () => {
  const file = localeFile.files?.[0];
  if (!file || !localization) return;
  localeFile.value = '';
  const name = file.name.replace(/\.json$/i, '').trim();
  const uploaded = await file.text()
    .then(raw => parseCustomLocale({ name, dictionary: JSON.parse(raw) }))
    .catch(() => undefined);
  if (!uploaded) {
    window.alert(localization.messages.invalidLocale);
    return;
  }
  language.value = selectedLanguage = addCustomLocale(uploaded);
  if (writePreference(customKey, JSON.stringify([...customLocales.values()]))) saveControlPreference(language);
  else window.alert(localization.messages.localeStorageError);
  void updateLanguage();
});
showLocations.addEventListener('change', () => applyFilters(false));
showGmInformation.addEventListener('change', showSelection);
showStreetNames.addEventListener('change', updateLayerVisibility);
showTransit.addEventListener('change', updateLayerVisibility);
showTransitStops.addEventListener('click', () => {
  showLocations.checked = true;
  saveControlPreference(showLocations);
  filterPanel.selectOnlyTagBranch('transport');
});
showDistricts.addEventListener('change', () => {
  updateLayerVisibility();
  if (!showDistricts.checked && selectedDistrict) closeDetails();
});
updateLayerVisibility();
map.on('click', ({ pixel, coordinate }) => {
  if (gpsActive) return;
  // Offset labels can extend beyond OpenLayers' hit buffer around their point geometry.
  const label = [...placedLabels].find(([, { coordinate, bounds }]) => {
    const [anchorX, anchorY] = map.getPixelFromCoordinate(coordinate);
    const x = pixel[0] - anchorX;
    const y = pixel[1] - anchorY;
    return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  });
  // Both the label placements and the marker layer use the same point features.
  const hit = (label?.[0] ?? map.forEachFeatureAtPixel(pixel, (feature) => feature, {
    layerFilter: (layer) => layer === markerLayer,
    hitTolerance: 6,
  })) as Feature<Point> | undefined;
  const [x, y] = mapToImage(hit?.getGeometry()!.getCoordinates() ?? coordinate);
  if (x >= 0 && x < width && y >= 0 && y < height &&
      gps.pick([x, y], hit && visibleLocations.get(hit)?.[0])) {
    closeDetails();
    return;
  }
  if (hit && visibleLocations.has(hit)) {
    selectLocation(hit);
    return;
  }

  clearStreetSelection();
  selected = undefined;
  selectedReference = undefined;
  selectedDistrict = showDistricts.checked
    ? map.forEachFeatureAtPixel<DistrictId>(pixel, (feature) => feature.get('districtId'), {
      layerFilter: (layer) => layer === districts.layer,
    })
    : undefined;
  showSelection();
  detailsPanel.scrollTop = 0;
});

const viewKey = `night-city-view:${id}`;
function saveView() {
  const center = view.getCenter();
  if (center) writeJsonPreference(viewKey, [...center, view.getResolution()]);
}

const savedView = readJsonPreference(viewKey);
if (Array.isArray(savedView) && savedView.length === 3 && savedView.every(Number.isFinite)
    && savedView[0] >= 0 && savedView[0] <= width && savedView[1] >= 0 && savedView[1] <= height
    && savedView[2] > 0) {
  view.setCenter(savedView.slice(0, 2));
  view.setResolution(savedView[2]);
} else {
  fitMap();
}
map.on('moveend', saveView);
window.addEventListener('pagehide', saveView);
const panel = document.querySelector<HTMLElement>('.map-panel')!;
function revealMap() {
  startup.remove();
  panel.inert = false;
}

void updateLanguage().then(() => {
  // Only accept a frame rendered with the restored filters and route.
  map.once('rendercomplete', revealMap);
  map.renderSync();
  // A stalled tile request should not permanently disable the controls.
  if (panel.inert) window.setTimeout(revealMap, 15000);
});
