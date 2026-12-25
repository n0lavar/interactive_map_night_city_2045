import Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import MultiPoint from 'ol/geom/MultiPoint.js';
import Point from 'ol/geom/Point.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Circle, Fill, RegularShape, Stroke, Style, Text } from 'ol/style.js';
import type { StyleFunction } from 'ol/style/Style.js';
import { points } from '../data/locations.json';
import { height, id as mapId, width } from '../data/map.json';
import { track } from './analytics.js';
import { imageToMap } from './coordinates.js';
import type { Localization } from './locale.js';
import { readJsonPreference, saveControlPreference, savedOption, writeJsonPreference } from './preferences.js';
import type { RouteStop, TaxiService, TravelMode, Trip } from './routing.js';
import { executiveMonorail } from './transit.js';

type Endpoint = { position: number[]; reference?: string };
type GpsMode = Exclude<TravelMode, 'water'>;
type LocalRoute = 'walk' | 'water';
const travelModes: GpsMode[] = ['walk', 'car', 'taxi', 'transit'];
const references = points.flatMap(({ x, y, locations }) =>
  locations.map((reference): Endpoint & { reference: string } => ({ reference, position: [x, y] })));
const pickingPreference = `night-city-gps-picking:${mapId}`;
const endpointPreference = `night-city-gps-endpoints:${mapId}`;
const get = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#gps-${id}`)!;
const interpolate = (template: string, value: string) => template.replace('{value}', () => value);
const routeOutline = '#111319';
const taxiColors: Record<TaxiService, string> = {
  combatCab: '#ff8c00',
  pedicab: '#adff2f',
  tygerCab: '#ff1493',
  tygerShuttle: '#ff1493',
  redCab: '#ff0000',
  redCabAir: '#ff0000',
  aerocab: '#00ffff',
};

function airRouteStyle(line: LineString, styles: Style[], color: string): StyleFunction {
  const [startX, startY] = line.getFirstCoordinate();
  const [endX, endY] = line.getLastCoordinate();
  const distance = line.getLength();
  const positions = new MultiPoint([]);
  const withArrows = [...styles, new Style({
    geometry: positions,
    image: new RegularShape({
      points: 3,
      radius: 7,
      rotation: Math.atan2(endX - startX, endY - startY),
      fill: new Fill({ color }),
      stroke: new Stroke({ color: routeOutline, width: 2 }),
    }),
    zIndex: 2,
  })];
  let previousCount = 0;

  return (_feature, resolution) => {
    const screenLength = distance / resolution;
    if (screenLength < 28) return styles;
    const count = Math.max(1, Math.floor(screenLength / 64));
    if (count !== previousCount) {
      positions.setCoordinates(Array.from({ length: count }, (_, index) => line.getCoordinateAt((index + 0.5) / count)));
      previousCount = count;
    }
    return withArrows;
  };
}

function readEndpoints(): (Endpoint | undefined)[] {
  const values = readJsonPreference(endpointPreference);
  if (!Array.isArray(values)) return [];
  return values.slice(0, 2).map((value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const { reference, position } = value as Partial<Endpoint>;
    const location = references.find((endpoint) => endpoint.reference === reference);
    if (location) return location;
    if (!Array.isArray(position) || position.length !== 2) return;
    const [x, y] = position;
    if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x < width && y >= 0 && y < height) {
      return { position: [x, y] };
    }
  });
}

export function createGpsPanel(onRoute: (layerVisible: boolean, fit: boolean) => void) {
  const menu = document.querySelector<HTMLDetailsElement>('#gps')!;
  const status = get('status');
  const modes = get<HTMLSelectElement>('mode');
  const localRoutes = get<HTMLSelectElement>('local-route');
  const localOptions = menu.querySelector<HTMLElement>('.gps-local-routes')!;
  const monorail = get<HTMLInputElement>('monorail');
  const monorailOption = monorail.closest('label')!;
  const taxis = get<HTMLSelectElement>('taxi');
  const options = menu.querySelector<HTMLElement>('.gps-options')!;
  const taxiOptions = menu.querySelector<HTMLElement>('.gps-taxis')!;
  const transitStops = get<HTMLDetailsElement>('stops');
  const reset = get<HTMLButtonElement>('reset');
  const map = document.querySelector<HTMLElement>('#map')!;
  const source = new VectorSource<Feature<LineString | Point>>();
  const layer = new VectorLayer({ source });
  const saved = readEndpoints();
  const fields = ['from', 'to'].map((key, index) => ({
    input: get<HTMLInputElement>(key),
    pick: get<HTMLButtonElement>(`pick-${key}`),
    clear: get<HTMLButtonElement>(`clear-${key}`),
    results: get<HTMLUListElement>(`${key}-results`),
    endpoint: saved[index],
  }));

  let localization: Localization | undefined;
  let places: { name: string; detail: string; code: string; query: string; endpoint: Endpoint }[] = [];
  let trips: Trip[] = [];
  let chosenMode: GpsMode | undefined;
  let chosenLocalRoute: LocalRoute | undefined;
  let chosenTaxi: TaxiService | undefined;
  let picking: number | undefined;
  let request = 0;
  let state: 'idle' | 'loading' | 'ready' | 'error' | 'same' = 'idle';

  function pointName(endpoint: Endpoint, index?: number) {
    const { messages, formatNumber, locationText } = localization!;
    if (endpoint.reference) return locationText(endpoint.reference).name;
    if (index !== undefined) {
      const coordinate = endpoint.position.map((value) => formatNumber(Math.round(value))).join(' / ');
      return interpolate(messages.gpsMapPoint, coordinate);
    }
    return messages.gpsRoadAccess;
  }

  function routeStopName(stop: RouteStop) {
    const { messages } = localization!;
    if (stop.kind === 'start') return messages.gpsFrom;
    if (stop.kind === 'end') return messages.gpsTo;
    return pointName(stop);
  }

  function draw(trip: Trip | undefined) {
    source.clear(true);
    if (!trip) return;
    const taxiColor = trip.taxi && taxiColors[trip.taxi];
    for (const leg of trip.legs) {
      const line = new LineString(leg.path.map(([x, y]) => imageToMap(x, y)));
      const feature = new Feature(line);
      const air = leg.mode === 'air';
      const water = leg.mode === 'water';
      const color = leg.color ?? (leg.mode === 'walk' ? '#00ff7f' :
        water ? '#4de5ff' : taxiColor ?? (air ? '#00bfff' : '#6a5acd'));
      const lineDash = leg.mode === 'walk' ? [5, 5] : air ? [12, 5] : [8, 10];
      const styles = [
        new Style({ stroke: new Stroke({ color: routeOutline, width: 8, lineDash: air ? lineDash : undefined }), zIndex: 0 }),
        new Style({ stroke: new Stroke({ color, width: 5, lineDash }), zIndex: 1 }),
      ];
      feature.setStyle(air ? airRouteStyle(line, styles, color) : styles);
      source.addFeature(feature);
    }

    for (const stop of trip.stops) {
      const endpoint = stop.kind === 'start' || stop.kind === 'end';
      if (!endpoint && [trip.stops[0], trip.stops.at(-1)!].some(({ position }) =>
        Math.hypot(position[0] - stop.position[0], position[1] - stop.position[1]) < 0.01)) continue;
      const feature = new Feature(new Point(imageToMap(stop.position[0], stop.position[1])));
      const color = stop.kind === 'start' ? '#75efaa' : stop.kind === 'end' ? '#ff8fa5' :
        stop.kind === 'transfer' ? '#ffe16b' : '#ffffff';
      const style = new Style({
        image: new Circle({
          radius: endpoint ? 7 : stop.kind === 'transfer' ? 6 : 4,
          fill: new Fill({ color }),
          stroke: new Stroke({ color: '#111319', width: 2 }),
        }),
        zIndex: endpoint ? 3 : 2,
      });
      const label = new Style({
        text: new Text({
          text: routeStopName(stop), offsetY: -14, font: '600 13px system-ui, sans-serif',
          fill: new Fill({ color: '#fff8dc' }), stroke: new Stroke({ color: '#111319', width: 4 }),
        }),
        zIndex: 4,
      });
      feature.setStyle((_feature, resolution) => endpoint || (stop.reference && resolution <= 1.5) ? [style, label] : style);
      source.addFeature(feature);
    }
  }

  function render(fit = false) {
    if (!localization) return;
    const { messages, formatNumber, formatDuration } = localization;
    const fare = (value: number) => interpolate(messages.gpsFare, formatNumber(value));
    const modeNames = {
      walk: messages.gpsWalk, car: messages.gpsCar, taxi: messages.gpsTaxi,
      transit: messages.gpsTransit,
    };
    const waterNames = { ferry: messages.gpsFerry, randyDandy: messages.gpsRandyDandy, waterTaxi: messages.gpsWaterTaxi };
    const taxiNames: Record<TaxiService, string> = {
      combatCab: messages.gpsCombatCab, redCab: messages.gpsRedCab, tygerCab: messages.gpsTygerCab,
      tygerShuttle: messages.gpsTygerShuttle, pedicab: messages.gpsPedicab, aerocab: messages.gpsAerocab,
      redCabAir: messages.gpsRedCabAir,
    };
    const lineNames: Record<string, string> = {
      'ncart-red': messages.gpsRedLine, 'ncart-green': messages.gpsGreenLine,
      'ncart-blue': messages.gpsBlueLine, 'ncart-orange': messages.gpsOrangeLine,
      [executiveMonorail]: messages.gpsExecutiveMonorail,
      ...waterNames,
      dockTransfer: messages.gpsDockTransfer,
    };
    reset.hidden = !fields.some(({ input }) => input.value);
    status.textContent = picking !== undefined ? messages.gpsPickHint :
      state === 'loading' ? messages.gpsLoading : state === 'error' ? messages.gpsError :
        state === 'same' ? messages.gpsSame : state === 'ready' && !trips.length ? messages.gpsUnavailable : '';

    const walking = trips.find((trip) => trip.mode === 'walk');
    const boating = trips.find((trip) => trip.mode === 'water');
    const fastest = trips.find((trip) => !trip.requiresMonorail || monorail.checked);
    const availableModes = travelModes.filter((mode) => mode === 'walk'
      ? walking || boating : trips.some((trip) => trip.mode === mode));
    options.hidden = availableModes.length === 0;
    if (availableModes.length && (!chosenMode || !availableModes.includes(chosenMode))) {
      chosenMode = fastest?.mode === 'water' ? 'walk' : fastest?.mode ?? availableModes[0];
    }
    modes.replaceChildren(...availableModes.map((mode) => new Option(modeNames[mode], mode)));
    if (chosenMode) modes.value = chosenMode;
    const localTrip = chosenLocalRoute === 'walk' && walking ? walking
      : chosenLocalRoute === 'water' && boating ? boating
        : trips.find((trip) => trip.mode === 'walk' || trip.mode === 'water');
    localOptions.hidden = chosenMode !== 'walk' || !walking || !boating;
    if (walking && boating) {
      const waterLine = boating.legs.find((leg) => leg.mode === 'water')?.line;
      localRoutes.replaceChildren(new Option(modeNames.walk, 'walk'),
        new Option((waterLine && lineNames[waterLine]) || messages.gpsLocalRoute, 'water'));
      localRoutes.value = localTrip!.mode;
    }
    monorailOption.hidden = chosenMode !== 'transit';
    const availableTaxis = chosenMode === 'taxi'
      ? trips.flatMap((trip) => {
        const ride = trip.legs.find((leg) => leg.mode === 'road' || leg.mode === 'air');
        return trip.taxi && ride ? [{ taxi: trip.taxi, fare: ride.fare, minutes: trip.minutes }] : [];
      })
      : [];
    taxiOptions.hidden = !availableTaxis.length;
    taxis.replaceChildren(...availableTaxis.map((trip) => {
      const details = trip.fare === undefined ? '' : ` · ${fare(trip.fare)}`;
      return new Option(`${taxiNames[trip.taxi]}${details} · ${formatDuration(trip.minutes)}`, trip.taxi);
    }));
    if (!availableTaxis.some((trip) => trip.taxi === chosenTaxi)) chosenTaxi = availableTaxis[0]?.taxi;
    if (chosenTaxi && availableTaxis.length) taxis.value = chosenTaxi;

    const monorailTrip = chosenMode === 'transit' && monorail.checked && trips.find((trip) => trip.requiresMonorail);
    const trip = chosenMode === 'walk' ? localTrip : monorailTrip || trips.find((trip) => !trip.requiresMonorail &&
      trip.mode === chosenMode && (trip.mode !== 'taxi' || trip.taxi === chosenTaxi));
    if (!status.textContent && chosenMode === 'transit' && !trip && availableModes.includes('transit')) {
      status.textContent = messages.gpsMonorailRequired;
    }
    status.hidden = !status.textContent;
    get('total').hidden = !trip;
    get('legs').hidden = !trip;
    const hasWater = trip?.legs.some((leg) => leg.mode === 'water');
    transitStops.hidden = trip?.mode !== 'transit' && !hasWater && !trip?.stops.some((stop) => stop.kind === 'transfer');
    if (trip) {
      const showLegFares = hasWater && trip.legs.some((leg) => leg.mode === 'road' || leg.mode === 'air');
      get('total').textContent = `${interpolate(messages.gpsEstimate, formatDuration(trip.minutes))}${trip.fare !== undefined ? ` · ${fare(trip.fare)}` : ''}`;
      const waitItem = (minutes: number) => {
        const item = document.createElement('li');
        item.textContent = `${messages.gpsWait} · ${formatDuration(minutes)}`;
        return item;
      };
      const legs = trip.legs.flatMap((leg) => {
        const item = document.createElement('li');
        const name = leg.mode === 'walk' ? modeNames.walk : leg.line ? lineNames[leg.line] :
          leg.mode === 'air' ? messages.gpsAir : trip.mode === 'taxi' ? modeNames.taxi : modeNames.car;
        const legFare = showLegFares && leg.fare ? ` · ${fare(leg.fare)}` : '';
        item.textContent = `${name} · ${formatDuration(leg.minutes)}${legFare}`;
        return leg.wait === undefined ? [item] : [waitItem(leg.wait), item];
      });
      get('legs').replaceChildren(...legs);
      get('stop-list').replaceChildren(...trip.stops.filter((stop) => stop.reference || stop.kind === 'transfer').map((stop) => {
        const item = document.createElement('li');
        const name = routeStopName(stop);
        item.textContent = stop.kind === 'transfer' ? interpolate(messages.gpsTransfer, name) : name;
        return item;
      }));
    }
    const active = menu.open && picking === undefined ? trip : undefined;
    draw(active);
    onRoute(Boolean(active), fit);
  }

  function setPicking(index?: number) {
    picking = index;
    writeJsonPreference(pickingPreference, index ?? null);
    fields.forEach(({ pick }, field) => pick.setAttribute('aria-pressed', String(field === picking)));
    map.classList.toggle('gps-picking', index !== undefined);
  }

  function update(save = true) {
    const turn = ++request;
    trips = [];
    chosenMode = undefined;
    chosenLocalRoute = undefined;
    chosenTaxi = undefined;
    const [from, to] = fields.map(({ endpoint }) => endpoint);
    if (save) {
      writeJsonPreference(endpointPreference, [from, to]);
      for (const control of [modes, localRoutes, taxis]) {
        control.selectedIndex = -1;
        saveControlPreference(control);
      }
    }
    if (!from || !to) {
      state = 'idle';
      render();
      return;
    }
    if (Math.hypot(from.position[0] - to.position[0], from.position[1] - to.position[1]) < 0.01) {
      state = 'same';
      render();
      return;
    }
    state = 'loading';
    render();
    return import('./routing.js').then(({ planTrip }) => planTrip(from.position, to.position, true)).then((result) => {
      if (turn !== request) return;
      trips = result;
      if (!save) {
        chosenMode = savedOption(modes, travelModes);
        chosenLocalRoute = savedOption<LocalRoute>(localRoutes, ['walk', 'water']);
        chosenTaxi = savedOption(taxis, Object.keys(taxiColors) as TaxiService[]);
      }
      state = 'ready';
      render(save);
      if (save && trips.length) void track('route_built');
    }).catch((error) => {
      if (turn !== request) return;
      console.error('Could not plan the route', error);
      state = 'error';
      render();
    });
  }

  function closeResults() {
    fields.forEach(({ results }) => { results.hidden = true; });
  }

  function clearEndpoints(targets: typeof fields) {
    for (const field of targets) {
      field.endpoint = undefined;
      field.input.value = '';
      saveControlPreference(field.input);
    }
    closeResults();
    setPicking();
    update();
    targets[0].input.focus();
  }

  function choose(index: number, endpoint: Endpoint, viaMap = false) {
    fields[index].endpoint = endpoint;
    fields[index].input.value = pointName(endpoint, index);
    saveControlPreference(fields[index].input);
    closeResults();
    setPicking(viaMap && !fields[1 - index].endpoint ? 1 - index : undefined);
    if (!viaMap) fields[index].input.focus();
    update();
  }

  function search(index: number) {
    const { input, results, endpoint } = fields[index];
    const query = input.value.trim().normalize().toLocaleLowerCase(document.documentElement.lang);
    closeResults();
    if (endpoint || query.length < 2) return;
    const matches = places.filter((place) => place.query.includes(query))
      .sort((a, b) => Number(b.code === query) - Number(a.code === query)).slice(0, 8);
    results.replaceChildren(...matches.map(({ name, detail, endpoint }) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const source = document.createElement('small');
      button.type = 'button';
      source.textContent = detail;
      button.append(document.createTextNode(name), source);
      button.addEventListener('click', () => choose(index, endpoint));
      item.append(button);
      return item;
    }));
    if (!matches.length) {
      const empty = document.createElement('li');
      empty.textContent = localization!.messages.gpsNoPlaces;
      results.append(empty);
    }
    results.hidden = false;
  }

  for (const [index, field] of fields.entries()) {
    field.input.addEventListener('input', () => {
      field.endpoint = undefined;
      setPicking();
      update();
      search(index);
    });
    field.input.addEventListener('focus', () => search(index));
    field.input.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
      const first = !field.results.hidden && field.results.querySelector('button');
      if (!first) return;
      event.preventDefault();
      if (event.key === 'Enter') first.click();
      else first.focus();
    });
    field.pick.addEventListener('click', () => {
      closeResults();
      setPicking(picking === index ? undefined : index);
      render();
    });
    field.clear.addEventListener('click', () => clearEndpoints([field]));
  }

  modes.addEventListener('change', () => {
    chosenMode = modes.value as GpsMode;
    chosenTaxi = savedOption(taxis, Object.keys(taxiColors) as TaxiService[]);
    render(true);
  });
  localRoutes.addEventListener('change', () => {
    chosenLocalRoute = localRoutes.value as LocalRoute;
    render(true);
  });
  monorail.addEventListener('change', () => render(true));
  taxis.addEventListener('change', () => {
    chosenTaxi = taxis.value as TaxiService;
    render(true);
  });
  reset.addEventListener('click', () => clearEndpoints(fields));
  menu.addEventListener('toggle', () => {
    if (!menu.open) {
      setPicking();
      closeResults();
    }
    render(menu.open);
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (picking !== undefined) {
      const field = fields[picking];
      setPicking();
      render();
      field.pick.focus();
    } else if (fields.some(({ results }) => !results.hidden)) {
      fields.find(({ results }) => !results.hidden)?.input.focus();
      closeResults();
    } else {
      menu.open = false;
      menu.querySelector('summary')!.focus();
    }
    event.stopPropagation();
  });

  return {
    layer,
    menu,
    pick(position: number[], reference?: string) {
      if (!menu.open || picking === undefined) return false;
      choose(picking, { position, reference }, true);
      return true;
    },
    setLanguage(next: Localization) {
      const initial = !localization;
      localization = next;
      const { messages, locationText } = next;
      get('heading').textContent = messages.gpsHeading;
      get('from-label').textContent = messages.gpsFrom;
      get('to-label').textContent = messages.gpsTo;
      get('mode-label').textContent = messages.gpsMode;
      get('local-route-label').textContent = messages.gpsLocalRoute;
      get('monorail-label').textContent = messages.gpsMonorailAccess;
      get('taxi-label').textContent = messages.gpsTaxiService;
      get('stops-label').textContent = messages.gpsStops;
      reset.textContent = messages.gpsReset;
      menu.hidden = false;
      const collator = new Intl.Collator(document.documentElement.lang, { sensitivity: 'base' });
      places = references.map((endpoint) => {
        const { name, publication, code } = locationText(endpoint.reference);
        const detail = `${publication} · ${code}`;
        return { name, detail, endpoint, code: code.toLocaleLowerCase(document.documentElement.lang),
          query: `${name} ${code}`.normalize().toLocaleLowerCase(document.documentElement.lang) };
      }).sort((a, b) => collator.compare(a.name, b.name));
      fields.forEach(({ input, pick, clear, endpoint }, index) => {
        input.placeholder = messages.searchLocationsHint;
        if (endpoint) input.value = pointName(endpoint, index);
        pick.textContent = messages.gpsPick;
        pick.setAttribute('aria-label', index === 0 ? messages.gpsPickFrom : messages.gpsPickTo);
        const clearLabel = index === 0 ? messages.gpsClearFrom : messages.gpsClearTo;
        clear.setAttribute('aria-label', clearLabel);
        clear.title = clearLabel;
      });
      closeResults();
      if (initial) {
        const target = readJsonPreference(pickingPreference);
        if (menu.open && (target === 0 || target === 1)) setPicking(target);
        return update(false);
      } else render();
    },
  };
}
