import Polygon from 'ol/geom/Polygon.js';
import districtOutlines from '../data/district-outlines.json';
import districtCodes from '../data/districts.json';
import { points } from '../data/locations.json';
import { ferryServices, shoreAccess } from '../data/water-routes.json';
import type { DistrictId } from './districts.js';
import { executiveMonorail, transitConnections, waterConnections, waterNodes, waterTerminals } from './transit.js';
import { hasLandAccess, isWater } from './water.js';

type Position = number[];
export type TravelMode = 'walk' | 'car' | 'taxi' | 'transit' | 'water';
export type TaxiService = 'combatCab' | 'redCab' | 'tygerCab' | 'tygerShuttle' | 'pedicab' | 'aerocab' | 'redCabAir';
type LegMode = 'walk' | 'road' | 'transit' | 'air' | 'water';
export type RouteLeg = { mode: LegMode; path: Position[]; minutes: number; color?: string; line?: string; wait?: number; fare?: number };
export type RouteStop = { position: Position; reference?: string; kind: 'start' | 'end' | 'stop' | 'transfer' | 'connection' };
export type Trip = { mode: TravelMode; taxi?: TaxiService; legs: RouteLeg[]; stops: RouteStop[];
  minutes: number; fare?: number; requiresMonorail?: boolean };

type RoadData = typeof import('../data/road-network.json');
type Arc = { to: number; path: Position[]; weight: number; line?: string; color?: string };
type Graph = Arc[][];

const distance = (a: Position, b: Position) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (path: Position[]) => path.slice(1).reduce((total, point, i) => total + distance(path[i], point), 0);
const samePosition = (a: Position, b: Position) => distance(a, b) < 0.01;
const joinPaths = (paths: Position[][]) => paths.flatMap((path, index) => index ? path.slice(1) : path);
// Station entrances can connect to a nearby road on the full-resolution artwork.
const maxStationRoadAccess = 325;
const maxRailTransferDistance = 425;
// Treat the book's per-district travel times as rates over a common distance in map pixels.
const referenceDistrictSpan = 750;
const districts = (Object.keys(districtOutlines) as DistrictId[]).map((id) => {
  const polygon = new Polygon([districtOutlines[id].outline]);
  return { id, polygon, security: districtCodes[id].securityCode ?? 3 };
});
const districtAt = (point: Position) => districts.find(({ polygon }) => polygon.intersectsCoordinate(point));
const references = new Map<string, Position>(points.flatMap(({ x, y, locations }) =>
  locations.map((ref) => [ref, [x, y]] as const)));

function districtDistances(path: Position[]) {
  const distances = new Map<ReturnType<typeof districtAt>, number>();
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const pixels = distance(a, b);
    if (pixels < 0.01) continue;
    const samples = Math.max(1, Math.ceil(pixels / 12));
    for (let j = 0; j < samples; j++) {
      const fraction = (j + 0.5) / samples;
      const district = districtAt([a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction]);
      distances.set(district, (distances.get(district) ?? 0) + pixels / samples);
    }
  }
  return distances;
}

function districtMinutes(security: number, mode: LegMode) {
  const road = security >= 6 ? 15 : security >= 4 ? 20 : 30;
  if (mode === 'walk') return road * 3;
  if (mode === 'air') return Math.ceil(road / 2);
  if (mode === 'transit') return security >= 6 ? 20 : security >= 4 ? 30 : 40;
  return road;
}

function estimate(path: Position[], mode: LegMode) {
  let minutes = 0;
  for (const [district, pixels] of districtDistances(path)) {
    const average = districtMinutes(district?.security ?? 3, mode);
    minutes += average * pixels / referenceDistrictSpan;
  }
  return minutes;
}

function addEdge(graph: Graph, from: number, to: number, path: Position[],
  { weight = length(path), line, color }: Partial<Pick<Arc, 'weight' | 'line' | 'color'>> = {}) {
  graph[from].push({ to, path, weight, line, color });
  graph[to].push({ to: from, path: [...path].reverse(), weight, line, color });
}

function shortestPaths(graph: Graph, start: number) {
  const costs = new Map([[start, 0]]);
  const pending = new Map([[start, 0]]);
  const predecessor = new Map<number, { node: number; arc: Arc }>();

  while (pending.size) {
    let next: [number, number] | undefined;
    for (const entry of pending) {
      if (!next || entry[1] < next[1]) next = entry;
    }
    const [node, cost] = next!;
    pending.delete(node);
    for (const arc of graph[node]) {
      const nextCost = cost + arc.weight;
      if (nextCost >= (costs.get(arc.to) ?? Infinity)) continue;
      costs.set(arc.to, nextCost);
      predecessor.set(arc.to, { node, arc });
      pending.set(arc.to, nextCost);
    }
  }

  return {
    cost(to: number) {
      return costs.get(to) ?? Infinity;
    },
    path(to: number) {
      if (!costs.has(to)) return undefined;
      const path: Arc[] = [];
      let step = predecessor.get(to);
      while (step) {
        path.push(step.arc);
        step = predecessor.get(step.node);
      }
      return path.reverse();
    },
  };
}

function roadGraph({ nodes, edges }: RoadData, positions: Position[], motor: boolean, independent = false) {
  const usable = motor ? edges.filter((edge) => edge.condition === 'intact') : edges;
  const parents = nodes.map((_, index) => index);
  function root(index: number): number {
    return parents[index] === index ? index : (parents[index] = root(parents[index]));
  }
  for (const edge of usable) parents[root(edge.from)] = root(edge.to);
  const roads = usable.map((edge) => ({
    ...edge, path: [nodes[edge.from], ...edge.shape, nodes[edge.to]], component: root(edge.from),
  }));

  type Snap = { road: number; segment: number; fraction: number; point: Position; gap: number };
  function closestRoads(position: Position) {
    const nearestByComponent = new Map<number, Snap>();
    if (isWater(position)) return nearestByComponent;
    for (const [road, { path, component }] of roads.entries()) {
      for (let segment = 0; segment < path.length - 1; segment++) {
        const [x, y] = path[segment];
        const dx = path[segment + 1][0] - x;
        const dy = path[segment + 1][1] - y;
        const fraction = Math.max(0, Math.min(1,
          ((position[0] - x) * dx + (position[1] - y) * dy) / (dx * dx + dy * dy)));
        const point = [x + fraction * dx, y + fraction * dy];
        const gap = distance(position, point);
        const nearest = nearestByComponent.get(component);
        if ((!nearest || gap < nearest.gap) && hasLandAccess(position, point)) {
          nearestByComponent.set(component, { road, segment, fraction, point, gap });
        }
      }
    }
    return nearestByComponent;
  }

  const [startRoads, destinationRoads, ...stationRoads] = positions.map(closestRoads);
  let best: { component: number; start: Snap; end: Snap } | undefined;
  for (const [component, start] of startRoads) {
    const end = destinationRoads.get(component);
    if (end && (!best || start.gap + end.gap < best.start.gap + best.end.gap)) {
      best = { component, start, end };
    }
  }
  // Pick the closest pair of road points that can reach each other.
  const closest = (candidates: Map<number, Snap>) => [...candidates.values()].reduce<Snap | undefined>(
    (nearest, snap) => !nearest || snap.gap < nearest.gap ? snap : nearest, undefined);
  const stationSnaps = stationRoads.map((candidates) => {
    const snap = independent ? closest(candidates) : best && candidates.get(best.component);
    return snap && snap.gap <= maxStationRoadAccess ? snap : undefined;
  });
  const snaps = independent
    ? [closest(startRoads), closest(destinationRoads), ...stationSnaps]
    : [best?.start, best?.end, ...stationSnaps];

  const graph: Graph = nodes.map(() => []);
  const byRoad = new Map<number, (Snap & { node: number })[]>();
  const links = snaps.map((snap) => {
    if (!snap) return undefined;
    const node = graph.push([]) - 1;
    const list = byRoad.get(snap.road) ?? [];
    list.push({ ...snap, node });
    byRoad.set(snap.road, list);
    return { node, point: snap.point, gap: snap.gap };
  });
  for (const [index, { from, to, path }] of roads.entries()) {
    let previous = { node: from, segment: 0, point: path[0] };
    const cuts = (byRoad.get(index) ?? []).sort((a, b) => a.segment + a.fraction - b.segment - b.fraction);
    for (const cut of [...cuts, { node: to, segment: path.length - 2, point: path.at(-1)! }]) {
      const segment = [previous.point, ...path.slice(previous.segment + 1, cut.segment + 1), cut.point];
      addEdge(graph, previous.node, cut.node, segment, { weight: estimate(segment, motor ? 'road' : 'walk') });
      previous = cut;
    }
  }
  return { graph, links };
}

const ncartConnections = transitConnections.filter(({ line }) => line !== executiveMonorail);
const monorailConnections = transitConnections.filter(({ line }) => line === executiveMonorail);
const ncartStationRefs = [...new Set(ncartConnections.flatMap(({ from, to }) => [from, to]))];
const monorailStationRefs = [...new Set(monorailConnections.flatMap(({ from, to }) => [from, to]))];
const stationRefs = [...ncartStationRefs, ...monorailStationRefs];
const stationPositions = stationRefs.map((ref) => references.get(ref)!);

function rideMinutes(path: Position[], line: string) {
  return line === executiveMonorail ? 10 * length(path) / referenceDistrictSpan : estimate(path, 'transit');
}

function railGraph(connections: typeof transitConnections) {
  const graph: Graph = stationRefs.map(() => []);
  for (const { from, to, path, line, color } of connections) {
    addEdge(graph, stationRefs.indexOf(from), stationRefs.indexOf(to), path,
      { line, color, weight: rideMinutes(path, line) });
  }
  return graph;
}

const ncartRail = railGraph(ncartConnections);
const ncartPaths = ncartStationRefs.map((_, index) => shortestPaths(ncartRail, index));
const combinedRail = railGraph(transitConnections);

function walkingLeg(path: Position[]): RouteLeg[] {
  return length(path) < 0.01 ? [] : [{ path, mode: 'walk', minutes: estimate(path, 'walk') }];
}

function walkingPath(from: Position, to: Position, paths: ReturnType<typeof shortestPaths> | undefined,
  start?: { point: Position }, end?: { node: number; point: Position }, directLimit = 75) {
  if (samePosition(from, to)) return [from, to];
  const journey = end && paths?.path(end.node);
  if (start && end && journey) return [from, start.point, ...joinPaths(journey.map((arc) => arc.path)), end.point, to];
  if (distance(from, to) <= directLimit && hasLandAccess(from, to)) return [from, to];
  return undefined;
}

function railWithTransfers(walking: ReturnType<typeof roadGraph>) {
  const rail = combinedRail.map((arcs) => [...arcs]);
  const stationLinks = walking.links.slice(2);
  for (let i = ncartStationRefs.length; i < stationRefs.length; i++) {
    const from = stationPositions[i];
    const nearby = ncartStationRefs.flatMap((_, j) =>
      distance(from, stationPositions[j]) <= maxRailTransferDistance ? [j] : []);
    if (!nearby.length) continue;
    const link = stationLinks[i];
    const paths = link && shortestPaths(walking.graph, link.node);
    for (const j of nearby) {
      const path = walkingPath(from, stationPositions[j], paths, link, stationLinks[j]);
      if (path && length(path) <= maxRailTransferDistance) {
        addEdge(rail, i, j, path, { weight: estimate(path, 'walk') });
      }
    }
  }
  return rail;
}

const tripMinutes = (legs: RouteLeg[]) => legs.reduce((sum, leg) => sum + Math.ceil(leg.minutes) + (leg.wait ?? 0), 0);

function makeTrip(mode: TravelMode, legs: RouteLeg[], stops: RouteStop[], options: Pick<Trip, 'taxi' | 'fare'> = {}): Trip {
  return { mode, legs, stops, ...options, minutes: Math.max(1, tripMinutes(legs)) };
}

const tygerDistricts = new Set(['Kabuki', 'Watson Development', 'Old Japantown']);
const airport = 'night_city_2045:OU3';

type RoadLink = ReturnType<typeof roadGraph>['links'][number];
type Paths = ReturnType<typeof shortestPaths>;

function drivingLeg(drive: Arc[]): RouteLeg | undefined {
  const path = joinPaths(drive.map((arc) => arc.path));
  if (length(path) < 0.01) return undefined;
  return { path, mode: 'road', minutes: drive.reduce((sum, arc) => sum + arc.weight, 0) };
}

function roadJourney(from: Position, to: Position, start: RoadLink, end: RoadLink, paths: Paths | undefined) {
  const drive = end && paths?.path(end.node);
  if (!start || !end || !drive?.length) return undefined;
  const road = drivingLeg(drive);
  if (!road) return undefined;
  const legs = [...walkingLeg([from, start.point]), road, ...walkingLeg([end.point, to])];
  const stops: RouteStop[] = [{ position: from, kind: 'start' }];
  if (start.gap >= 0.01) stops.push({ position: start.point, kind: 'connection' });
  if (end.gap >= 0.01) stops.push({ position: end.point, kind: 'connection' });
  stops.push({ position: to, kind: 'end' });
  return { road, legs, stops };
}

type LandTaxiStop = {
  node: number;
  position: Position;
  district: ReturnType<typeof districtAt>;
  walkMinutes: number;
  walkPath: () => Position[];
};

function addLandTaxis(trips: Trip[], roads: RoadData, walking: ReturnType<typeof roadGraph>,
  driving: ReturnType<typeof roadGraph>, from: Position, to: Position) {
  const [walkStart, walkEnd] = walking.links;
  if (!walkStart || !walkEnd) return;
  const roadStops = roads.nodes.flatMap((position, node) =>
    driving.graph[node].length && !isWater(position) ? [{ node, position, district: districtAt(position) }] : []);
  const stopsFrom = (point: Position, walkLink: NonNullable<RoadLink>, roadLink: RoadLink) => {
    const paths = shortestPaths(walking.graph, walkLink.node);
    const accessMinutes = estimate([point, walkLink.point], 'walk');
    const stops: LandTaxiStop[] = roadStops.flatMap((stop) => {
      const cost = paths.cost(stop.node);
      if (!Number.isFinite(cost)) return [];
      return [{
        ...stop, walkMinutes: Math.ceil(accessMinutes + cost),
        walkPath: () => [point, walkLink.point, ...joinPaths(paths.path(stop.node)!.map((arc) => arc.path)), stop.position],
      }];
    });
    if (roadLink) stops.push({
      node: roadLink.node, position: roadLink.point, district: districtAt(roadLink.point),
      walkMinutes: Math.ceil(estimate([point, roadLink.point], 'walk')), walkPath: () => [point, roadLink.point],
    });
    return stops;
  };
  const starts = stopsFrom(from, walkStart, driving.links[0]);
  const ends = stopsFrom(to, walkEnd, driving.links[1]);
  const services = [
    { taxi: 'combatCab', serves: () => true },
    { taxi: 'redCab', serves: (stop: LandTaxiStop) => (stop.district?.security ?? 0) >= 6 },
    { taxi: 'tygerCab', serves: (stop: LandTaxiStop) => !!stop.district && tygerDistricts.has(stop.district.id) },
  ] as const;
  for (const { taxi, serves } of services) {
    // Seed the road search with the walk time to each legal pickup and one driven edge.
    const pickups = new Map<Arc, { stop: LandTaxiStop; drive: Arc }>();
    for (const stop of starts.filter(serves)) {
      for (const drive of driving.graph[stop.node]) {
        if (drive.weight > 0) pickups.set({ ...drive, weight: stop.walkMinutes + drive.weight }, { stop, drive });
      }
    }
    if (!pickups.size) continue;
    const paths = shortestPaths([...driving.graph, [...pickups.keys()]], driving.graph.length);
    let best: LandTaxiStop | undefined;
    let minutes = Infinity;
    for (const stop of ends.filter(serves)) {
      const total = Math.ceil(paths.cost(stop.node)) + stop.walkMinutes;
      if (total < minutes) {
        best = stop;
        minutes = total;
      }
    }
    if (!best) continue;
    const [seed, ...remainder] = paths.path(best.node)!;
    const pickup = pickups.get(seed)!;
    const road = drivingLeg([pickup.drive, ...remainder]);
    if (!road) continue;
    const first = pickup.stop;
    const legs = [...walkingLeg(first.walkPath()), road, ...walkingLeg(best.walkPath().reverse())];
    const stops: RouteStop[] = [{ position: from, kind: 'start' }];
    if (!samePosition(from, first.position)) stops.push({ position: first.position, kind: 'transfer' });
    if (!samePosition(to, best.position)) stops.push({ position: best.position, kind: 'transfer' });
    stops.push({ position: to, kind: 'end' });
    const candidates: Trip[] = [];
    addTaxis(candidates, { road, legs, stops }, first.position, best.position);
    const candidate = candidates.find((trip) => trip.taxi === taxi);
    if (!candidate) continue;
    const index = trips.findIndex((trip) => trip.taxi === taxi);
    if (index < 0) trips.push(candidate);
    else if (candidate.minutes < trips[index].minutes) trips[index] = candidate;
  }
}

function addTaxis(trips: Trip[], { road, legs, stops }: NonNullable<ReturnType<typeof roadJourney>>, from: Position, to: Position) {
  const start = districtAt(road.path[0]) ?? districtAt(from);
  const end = districtAt(road.path.at(-1)!) ?? districtAt(to);
  const visited = new Set([...districtDistances(road.path).keys(), start, end].filter(Boolean));
  const count = Math.max(1, visited.size);
  const offer = (taxi: TaxiService, fare: number, wait: number) => {
    const priced = legs.map((leg) => leg === road ? { ...leg, fare, wait } : leg);
    trips.push(makeTrip('taxi', priced, stops, { taxi, fare }));
  };
  offer('combatCab', start && end ? 20 * count : 100, 10);
  if (start && end && start.security >= 6 && end.security >= 6) offer('redCab', Math.max(10, 5 * count), 5);
  if (start && end && tygerDistricts.has(start.id) && tygerDistricts.has(end.id)) offer('tygerCab', 10 * count, 10);
  if (start && start === end && visited.size === 1) offer('pedicab', 20, 20);
  const shuttle = ['night_city_2045:KB8', 'night_city_2045:NW6'].map((ref) => references.get(ref)!);
  if (shuttle.some((point) => samePosition(point, from)) && shuttle.some((point) => samePosition(point, to))) {
    offer('tygerShuttle', 20, 10);
  }
}

function addAirTaxis(trips: Trip[], from: Position, to: Position, stops: RouteStop[]) {
  if (samePosition(from, to) || isWater(from) || isWater(to)) return;
  const airportPosition = references.get(airport);
  const atAirport = (position: Position) => airportPosition && samePosition(position, airportPosition);
  const path = [from, to];
  const airportTrip = path.some(atAirport);
  const serves = (minimumSecurity: number) => path.every((position) =>
    atAirport(position) || (districtAt(position)?.security ?? 0) >= minimumSecurity);
  if (!serves(5)) return;
  const billedDistricts = [...districtDistances(path)].filter(([district]) => district);
  const air: RouteLeg = { mode: 'air', path, minutes: estimate(path, 'air') };
  const districtPixels = billedDistricts.reduce((total, [, pixels]) => total + pixels, 0);
  const aerocabFare = airportTrip ? 100 : Math.max(100, Math.ceil(50 * districtPixels / referenceDistrictSpan));
  trips.push(makeTrip('taxi', [{ ...air, fare: aerocabFare, wait: 5 }], stops, { taxi: 'aerocab', fare: aerocabFare }));
  if (serves(6)) {
    const fare = airportTrip ? 50 : Math.max(50, 20 * billedDistricts.length);
    trips.push(makeTrip('taxi', [{ ...air, fare, wait: 5 }], stops, { taxi: 'redCabAir', fare }));
  }
}

function transitTrip(from: Position, to: Position, walking: ReturnType<typeof roadGraph>, endpoints: RouteStop[],
  allowMonorail = false) {
  const [start, end, ...stations] = walking.links;
  const rail = allowMonorail ? railWithTransfers(walking) : undefined;
  const access = (position: Position, link: typeof start) => {
    const paths = link && shortestPaths(walking.graph, link.node);
    const entrances = stations.flatMap((stationLink, index) => {
      const station = stationPositions[index];
      const path = walkingPath(position, station, paths, link, stationLink);
      return path ? [{ index, path, cost: estimate(path, 'walk') }] : [];
    });
    return entrances;
  };
  const arrivals = access(to, end);
  let best: { arcs: Arc[]; entry: Position[]; exit: Position[]; weight: number } | undefined;
  for (const entry of access(from, start)) {
    const paths = rail ? shortestPaths(rail, entry.index) : ncartPaths[entry.index];
    for (const exit of arrivals) {
      if (entry.index === exit.index) continue;
      const weight = paths.cost(exit.index) + entry.cost + exit.cost;
      if (weight < (best?.weight ?? Infinity)) {
        const arcs = paths.path(exit.index)!;
        if (arcs[0]?.line && arcs.at(-1)?.line) {
          best = { arcs, entry: entry.path, exit: [...exit.path].reverse(), weight };
        }
      }
    }
  }
  if (!best) return undefined;

  const groups: Arc[][] = [];
  for (const arc of best.arcs) {
    const previous = groups.at(-1);
    if (previous && previous[0].line === arc.line) previous.push(arc);
    else groups.push([arc]);
  }
  const railLegs = groups.flatMap<RouteLeg>((group) => {
    const path = joinPaths(group.map((arc) => arc.path));
    const { line, color } = group[0];
    return line ? [{ mode: 'transit', path, minutes: rideMinutes(path, line), line, color }] : walkingLeg(path);
  });
  const firstStation = best.entry.at(-1)!;
  const railStops: RouteStop[] = [
    { position: firstStation, reference: stationRefs[stationPositions.indexOf(firstStation)], kind: 'stop' },
    ...best.arcs.map((arc, index): RouteStop => ({
      position: stationPositions[arc.to], reference: stationRefs[arc.to],
      kind: !arc.line || (best!.arcs[index + 1] && best!.arcs[index + 1].line !== arc.line) ? 'transfer' : 'stop',
    })),
  ];
  return makeTrip('transit', [...walkingLeg(best.entry), ...railLegs, ...walkingLeg(best.exit)],
    [endpoints[0], ...railStops, endpoints[1]],
    { fare: best.arcs.filter(({ line }) => line && line !== executiveMonorail).length });
}

const terminalRefs = [...waterTerminals.keys()];
const terminalPositions = [...waterTerminals.values()];
const shorePositions = new Map<string, Position>(Object.entries(shoreAccess));
const terminalAccess = terminalRefs.map((ref, index) => shorePositions.get(ref) ?? terminalPositions[index]);
const waterNodeRefs = [...waterNodes.keys()];
const waterNodeIndices = new Map(waterNodeRefs.map((ref, index) => [ref, index]));
const waterGraph: Graph = waterNodeRefs.map(() => []);
const waterTaxiWait = 10;
const waterTaxiFare = 20;
const morroRockTerminal = 'cargo_containers_and_cube_hotels:CH1';
const maxMorroRockAccess = 650;
const ferries = Object.entries(ferryServices) as [keyof typeof ferryServices, string[]][];
// The book gives the taxi fare and pickup time. Estimate sailing time from the map distance.
const sailingMinutes = (path: Position[]) => 20 * length(path) / referenceDistrictSpan;
for (const { from, to, path } of waterConnections) {
  addEdge(waterGraph, waterNodeIndices.get(from)!, waterNodeIndices.get(to)!, path, { weight: sailingMinutes(path) });
}
const terminalNodes = terminalRefs.map((ref) => waterNodeIndices.get(ref)!);
const waterPaths = terminalNodes.map((node) => shortestPaths(waterGraph, node));

type WaterAccess = { index: number; path: Position[]; minutes: number };
type WaterRide = { leg: RouteLeg; stops: RouteStop[] };

function tripWaterAccess(from: Position, to: Position, roads: RoadData) {
  const terminalIndex = (position: Position) => terminalRefs.findIndex((reference, index) =>
    samePosition(position, references.get(reference)!) || samePosition(position, terminalPositions[index]));
  const departureTerminal = terminalIndex(from);
  const arrivalTerminal = terminalIndex(to);
  // A dock marker in the harbor represents its mapped boarding point.
  const boardingPoint = (position: Position, terminal: number) =>
    terminal >= 0 && isWater(position) ? terminalPositions[terminal] : position;
  const departure = boardingPoint(from, departureTerminal);
  const arrival = boardingPoint(to, arrivalTerminal);
  const walking = roadGraph(roads, [departure, arrival, ...terminalAccess], false, true);
  const [start, end, ...links] = walking.links;
  const access = (position: Position, link: RoadLink, selectedTerminal: number): WaterAccess[] => {
    const paths = link && shortestPaths(walking.graph, link.node);
    return terminalPositions.flatMap((terminal, index) => {
      if (selectedTerminal >= 0 && index !== selectedTerminal) return [];
      const accessPoint = samePosition(position, terminal) ? terminal : terminalAccess[index];
      // The shore and destinations on Morro Rock share land access without a mapped street network.
      const directLimit = terminalRefs[index] === morroRockTerminal ? maxMorroRockAccess : 75;
      const path = distance(position, accessPoint) <= directLimit && hasLandAccess(position, accessPoint)
        ? [position, accessPoint] : walkingPath(position, accessPoint, paths, link, links[index]);
      if (!path) return [];
      return [{ index, path, minutes: estimate(path, 'walk') }];
    });
  };
  const entries = access(departure, start, departureTerminal);
  const exits = access(arrival, end, arrivalTerminal);
  const directWalk = () => walkingPath(departure, arrival, start && shortestPaths(walking.graph, start.node), start, end);
  return { departure, arrival, entries, exits, fixedTerminals: departureTerminal >= 0 && arrivalTerminal >= 0, directWalk };
}

function waterRide(entry: WaterAccess, exit: WaterAccess, allowDockTransfer = false): WaterRide | undefined {
  const pickup = entry.path.at(-1)!;
  const dropOff = exit.path.at(-1)!;
  if (entry.index === exit.index) {
    if (!allowDockTransfer || samePosition(pickup, dropOff)) return undefined;
    const path = [pickup, dropOff];
    const leg: RouteLeg = { mode: 'water', path, minutes: sailingMinutes(path), line: 'dockTransfer', fare: 0 };
    const stops: RouteStop[] = [{ position: terminalPositions[entry.index], reference: terminalRefs[entry.index], kind: 'stop' }];
    return { leg, stops };
  }
  const arcs = waterPaths[entry.index].path(terminalNodes[exit.index]);
  if (!arcs?.length) return undefined;
  const service = ferries.find(([, stops]) =>
    stops.includes(terminalRefs[entry.index]) && stops.includes(terminalRefs[exit.index]))?.[0] ?? 'waterTaxi';
  const path = joinPaths(arcs.map((arc) => arc.path));
  // Sail to the shoreline when the trip continues on foot or with a land pickup.
  if (!samePosition(pickup, path[0])) path.unshift(pickup);
  if (!samePosition(path.at(-1)!, dropOff)) path.push(dropOff);
  const waterTaxi = service === 'waterTaxi';
  const leg: RouteLeg = {
    mode: 'water', path, minutes: sailingMinutes(path), line: service,
    wait: waterTaxi ? waterTaxiWait : undefined, fare: waterTaxi ? waterTaxiFare : undefined,
  };
  const stops: RouteStop[] = [
    { position: terminalPositions[entry.index], reference: terminalRefs[entry.index], kind: 'stop' },
    ...arcs.flatMap((arc): RouteStop[] => {
      const reference = waterNodeRefs[arc.to];
      const position = waterTerminals.get(reference);
      return position ? [{ position, reference, kind: 'stop' }] : [];
    }),
  ];
  return { leg, stops };
}

function waterTrip({ departure, arrival, entries, exits, fixedTerminals, directWalk }: ReturnType<typeof tripWaterAccess>,
  walk: Trip | undefined) {
  let best: { ride: WaterRide; entry: WaterAccess; exit: WaterAccess; minutes: number } | undefined;
  for (const entry of entries) {
    for (const exit of exits) {
      const ride = waterRide(entry, exit);
      if (!ride) continue;
      const minutes = Math.ceil(entry.minutes) + Math.ceil(exit.minutes) + tripMinutes([ride.leg]);
      if (minutes < (best?.minutes ?? Infinity)) best = { ride, entry, exit, minutes };
    }
  }
  if (!best) return undefined;
  if (!fixedTerminals) {
    const direct = !walk && directWalk();
    const walkMinutes = walk?.minutes ?? (direct ? estimate(direct, 'walk') : Infinity);
    if (walkMinutes <= best.entry.minutes + best.exit.minutes) return undefined;
  }

  return makeTrip('water', [...walkingLeg(best.entry.path), best.ride.leg, ...walkingLeg([...best.exit.path].reverse())],
    [{ position: departure, kind: 'start' }, ...best.ride.stops, { position: arrival, kind: 'end' }],
    { fare: best.ride.leg.fare });
}

type TaxiAccess = { position: Position; legs: RouteLeg[]; stops: RouteStop[]; terminal?: number };

function taxiAccess(position: Position, accesses: WaterAccess[], beforeTaxi: boolean): TaxiAccess[] {
  const options: TaxiAccess[] = [{ position, legs: [], stops: [] }];
  for (const [terminal, shore] of terminalAccess.entries()) {
    if (isWater(shore)) continue;
    const landing = { index: terminal, path: [shore], minutes: 0 };
    let best: TaxiAccess | undefined;
    for (const access of accesses) {
      const ride = beforeTaxi ? waterRide(access, landing, true) : waterRide(landing, access, true);
      if (!ride) continue;
      const walking = walkingLeg(beforeTaxi ? access.path : [...access.path].reverse());
      const legs = beforeTaxi ? [...walking, ride.leg] : [ride.leg, ...walking];
      if (best && tripMinutes(legs) >= tripMinutes(best.legs)) continue;
      const transfer = beforeTaxi ? ride.stops.length - 1 : 0;
      ride.stops[transfer] = { ...ride.stops[transfer], position: shore, kind: 'transfer' };
      best = { position: shore, legs, stops: ride.stops, terminal };
    }
    if (best) options.push(best);
  }
  return options;
}

function addConnectingTaxis(trips: Trip[], roads: RoadData, access: ReturnType<typeof tripWaterAccess>, water: Trip | undefined) {
  const starts = taxiAccess(access.departure, access.entries, true);
  const ends = taxiAccess(access.arrival, access.exits, false);
  if (starts.length === 1 && ends.length === 1) return;
  const driven = roadGraph(roads, [access.departure, access.arrival, ...terminalAccess], true, true);
  const roadLink = (option: TaxiAccess, side: number) => {
    const link = driven.links[option.terminal === undefined ? side : option.terminal + 2];
    return option.terminal === undefined || (link && link.gap <= maxStationRoadAccess) ? link : undefined;
  };
  const best = new Map(trips.flatMap((trip) => trip.taxi ? [[trip.taxi, trip] as const] : []));
  for (const start of starts) {
    const link = roadLink(start, 0);
    const paths = link && shortestPaths(driven.graph, link.node);
    for (const end of ends) {
      if (!start.legs.length && !end.legs.length) continue;
      const from = start.position;
      const to = end.position;
      const endpoints: RouteStop[] = [{ position: from, kind: 'start' }, { position: to, kind: 'end' }];
      const candidates: Trip[] = [];
      const drive = roadJourney(from, to, link, roadLink(end, 1), paths);
      if (drive) addTaxis(candidates, drive, from, to);
      addAirTaxis(candidates, from, to, endpoints);
      for (const candidate of candidates) {
        const legs = [...start.legs, ...candidate.legs, ...end.legs];
        const taxi = candidate.taxi!;
        const minutes = tripMinutes(legs);
        if (minutes >= (best.get(taxi)?.minutes ?? Infinity)) continue;
        if (start.legs.length && end.legs.length && water && minutes >= water.minutes) continue;
        const paidLegs = legs.filter(({ mode }) => mode !== 'walk');
        const fare = paidLegs.every((leg) => leg.fare !== undefined)
          ? paidLegs.reduce((total, leg) => total + leg.fare!, 0) : undefined;
        best.set(taxi, makeTrip('taxi', legs, [
          { position: access.departure, kind: 'start' }, ...start.stops, ...candidate.stops.slice(1, -1), ...end.stops,
          { position: access.arrival, kind: 'end' },
        ], { taxi, fare }));
      }
    }
  }
  for (const [taxi, trip] of best) {
    const index = trips.findIndex((option) => option.taxi === taxi);
    if (index >= 0) trips[index] = trip;
    else trips.push(trip);
  }
}

let network: Promise<RoadData> | undefined;

export async function planTrip(from: Position, to: Position, includeMonorail = false): Promise<Trip[]> {
  if (samePosition(from, to)) return [];
  network ??= import('../data/road-network.json').then(({ default: data }) => data, (error) => {
    network = undefined;
    throw error;
  });
  const roads = await network;
  const walked = roadGraph(roads, [from, to, ...stationPositions.slice(0, ncartStationRefs.length)], false);
  const driven = roadGraph(roads, [from, to], true);
  const endpoints: RouteStop[] = [{ position: from, kind: 'start' }, { position: to, kind: 'end' }];
  const trips: Trip[] = [];
  const [a, b] = walked.links;
  const walk = walkingPath(from, to, a && shortestPaths(walked.graph, a.node), a, b);
  const onFoot = walk ? makeTrip('walk', walkingLeg(walk), endpoints) : undefined;
  if (onFoot) trips.push(onFoot);
  const [start, end] = driven.links;
  const drive = roadJourney(from, to, start, end, start && shortestPaths(driven.graph, start.node));
  if (drive) {
    trips.push(makeTrip('car', drive.legs, drive.stops));
    addTaxis(trips, drive, from, to);
  }
  addLandTaxis(trips, roads, walked, driven, from, to);
  addAirTaxis(trips, from, to, endpoints);
  const transit = transitTrip(from, to, walked, endpoints);
  if (transit) trips.push(transit);
  const access = tripWaterAccess(from, to, roads);
  const water = waterTrip(access, onFoot);
  if (water) trips.push(water);
  addConnectingTaxis(trips, roads, access, water);
  if (includeMonorail) {
    const walkToStations = roadGraph(roads, [from, to, ...stationPositions], false);
    const withMonorail = transitTrip(from, to, walkToStations, endpoints, true);
    if (withMonorail?.legs.some(({ line }) => line === executiveMonorail) &&
        withMonorail.minutes < (transit?.minutes ?? Infinity)) {
      trips.push({ ...withMonorail, requiresMonorail: true });
    }
  }
  return trips.sort((a, b) => a.minutes - b.minutes);
}
