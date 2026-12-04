import Polygon from 'ol/geom/Polygon.js';
import districtOutlines from '../data/district-outlines.json';
import districtCodes from '../data/districts.json';
import { points } from '../data/locations.json';
import type { DistrictId } from './districts.js';
import { executiveMonorail, transitConnections } from './transit.js';

type Position = number[];
export type TravelMode = 'walk' | 'car' | 'taxi' | 'transit';
export type TaxiService = 'combatCab' | 'redCab' | 'tygerCab' | 'tygerShuttle' | 'pedicab' | 'aerocab' | 'redCabAir';
type LegMode = 'walk' | 'road' | 'transit' | 'air';
export type RouteLeg = { mode: LegMode; path: Position[]; minutes: number; color?: string; line?: string };
export type RouteStop = { position: Position; reference?: string; kind: 'start' | 'end' | 'stop' | 'transfer' | 'connection' };
export type Trip = { mode: TravelMode; taxi?: TaxiService; legs: RouteLeg[]; stops: RouteStop[];
  minutes: number; fare?: number; wait?: number; requiresMonorail?: boolean };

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

function shortestPaths(graph: Graph, start: number, transferPenalty = 0) {
  const costs = new Map([[String(start), 0]]);
  const pending = new Map([[String(start), { node: start, cost: 0, line: undefined as string | undefined }]]);
  const predecessor = new Map<string, { key: string; arc: Arc }>();
  const best = new Map<number, string>();

  while (pending.size) {
    let next: [string, { node: number; cost: number; line?: string }] | undefined;
    for (const entry of pending) {
      if (!next || entry[1].cost < next[1].cost) next = entry;
    }
    const [key, { node, cost, line }] = next!;
    pending.delete(key);
    if (!best.has(node)) best.set(node, key);
    for (const arc of graph[node]) {
      const nextCost = cost + arc.weight + (line && line !== arc.line ? transferPenalty : 0);
      const nextKey = arc.line ? `${arc.to}:${arc.line}` : String(arc.to);
      if (nextCost >= (costs.get(nextKey) ?? Infinity)) continue;
      costs.set(nextKey, nextCost);
      predecessor.set(nextKey, { key, arc });
      pending.set(nextKey, { node: arc.to, cost: nextCost, line: arc.line });
    }
  }

  return {
    cost(to: number) {
      return costs.get(best.get(to) ?? '') ?? Infinity;
    },
    path(to: number) {
      let key = best.get(to);
      if (key === undefined) return undefined;
      const path: Arc[] = [];
      let step = predecessor.get(key);
      while (step) {
        path.push(step.arc);
        key = step.key;
        step = predecessor.get(key);
      }
      return path.reverse();
    },
  };
}

function roadGraph({ nodes, edges }: RoadData, positions: Position[], motor: boolean) {
  const usable = edges.filter((edge) => motor ? edge.condition === 'intact' : !edge.structure);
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
        if (!nearest || gap < nearest.gap) nearestByComponent.set(component, { road, segment, fraction, point, gap });
      }
    }
    return nearestByComponent;
  }

  const [from, to, ...stations] = positions;
  const destinationRoads = closestRoads(to);
  let best: { component: number; start: Snap; end: Snap } | undefined;
  for (const [component, start] of closestRoads(from)) {
    const end = destinationRoads.get(component);
    if (end && (!best || start.gap + end.gap < best.start.gap + best.end.gap)) {
      best = { component, start, end };
    }
  }
  // Pick the closest pair of road points that can reach each other.
  const stationSnaps = stations.map((station) => {
    const snap = best && closestRoads(station).get(best.component);
    return snap && snap.gap <= maxStationRoadAccess ? snap : undefined;
  });
  const snaps = [best?.start, best?.end, ...stationSnaps];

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
      addEdge(graph, previous.node, cut.node, segment, { weight: motor ? estimate(segment, 'road') : undefined });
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

function railGraph(connections: typeof transitConnections, byTime: boolean) {
  const graph: Graph = stationRefs.map(() => []);
  for (const { from, to, path, line, color } of connections) {
    addEdge(graph, stationRefs.indexOf(from), stationRefs.indexOf(to), path,
      { line, color, weight: byTime ? rideMinutes(path, line) : undefined });
  }
  return graph;
}

const ncartRail = railGraph(ncartConnections, false);
const ncartPaths = ncartStationRefs.map((_, index) => shortestPaths(ncartRail, index, 140));
const combinedRail = railGraph(transitConnections, true);

function walkingLeg(path: Position[]): RouteLeg[] {
  return length(path) < 0.01 ? [] : [{ path, mode: 'walk', minutes: estimate(path, 'walk') }];
}

function walkingPath(from: Position, to: Position, paths: ReturnType<typeof shortestPaths> | undefined,
  start?: { point: Position }, end?: { node: number; point: Position }) {
  if (samePosition(from, to)) return [from, to];
  const journey = end && paths?.path(end.node);
  if (start && end && journey) return [from, start.point, ...joinPaths(journey.map((arc) => arc.path)), end.point, to];
  if (distance(from, to) <= 75 && districtAt(from) === districtAt(to)) return [from, to];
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

function makeTrip(mode: TravelMode, legs: RouteLeg[], stops: RouteStop[], options: Pick<Trip, 'taxi' | 'fare' | 'wait'> = {}): Trip {
  const minutes = legs.reduce((sum, leg) => sum + Math.ceil(leg.minutes), options.wait ?? 0);
  return { mode, legs, stops, ...options, minutes: Math.max(1, minutes) };
}

const tygerDistricts = new Set(['Kabuki', 'Watson Development', 'Old Japantown']);
const airport = 'night_city_2045:OU3';

function addTaxis(trips: Trip[], road: RouteLeg, legs: RouteLeg[], stops: RouteStop[], from: Position, to: Position) {
  const start = districtAt(road.path[0]) ?? districtAt(from);
  const end = districtAt(road.path.at(-1)!) ?? districtAt(to);
  const visited = new Set([...districtDistances(road.path).keys(), start, end].filter(Boolean));
  const count = Math.max(1, visited.size);
  const offer = (taxi: TaxiService, fare: number, wait: number) => trips.push(makeTrip('taxi', legs, stops, { taxi, fare, wait }));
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
  const airportPosition = references.get(airport);
  const atAirport = (position: Position) => airportPosition && samePosition(position, airportPosition);
  const path = [from, to];
  const airportTrip = path.some(atAirport);
  const serves = (minimumSecurity: number) => path.every((position) =>
    atAirport(position) || (districtAt(position)?.security ?? 0) >= minimumSecurity);
  const billedDistricts = [...districtDistances(path)].filter(([district]) => district);
  const air: RouteLeg = { mode: 'air', path, minutes: estimate(path, 'air') };
  if (serves(5)) {
    const districtPixels = billedDistricts.reduce((total, [, pixels]) => total + pixels, 0);
    const fare = airportTrip ? 100 : Math.max(100, Math.ceil(50 * districtPixels / referenceDistrictSpan));
    trips.push(makeTrip('taxi', [air], stops, { taxi: 'aerocab', fare, wait: 5 }));
  }
  if (serves(6)) {
    const fare = airportTrip ? 50 : Math.max(50, 20 * billedDistricts.length);
    trips.push(makeTrip('taxi', [air], stops, { taxi: 'redCabAir', fare, wait: 5 }));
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
      return path ? [{ index, path, cost: rail ? estimate(path, 'walk') : 3 * length(path) }] : [];
    });
    return rail ? entrances : entrances.sort((a, b) => a.cost - b.cost).slice(0, 3);
  };
  const arrivals = access(to, end);
  let best: { arcs: Arc[]; entry: Position[]; exit: Position[]; weight: number } | undefined;
  for (const entry of access(from, start)) {
    const paths = rail ? shortestPaths(rail, entry.index, 4) : ncartPaths[entry.index];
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
  if (walk) trips.push(makeTrip('walk', walkingLeg(walk), endpoints));
  const [start, end] = driven.links;
  const drive = start && end && shortestPaths(driven.graph, start.node).path(end.node);
  if (start && end && drive) {
    const path = joinPaths(drive.map((arc) => arc.path));
    if (length(path) > 0.01) {
      const road: RouteLeg = { path, mode: 'road', minutes: drive.reduce((sum, arc) => sum + arc.weight, 0) };
      const legs = [...walkingLeg([from, start.point]), road, ...walkingLeg([end.point, to])];
      const stops: RouteStop[] = [endpoints[0]];
      if (start.gap >= 0.01) stops.push({ position: start.point, kind: 'connection' });
      if (end.gap >= 0.01) stops.push({ position: end.point, kind: 'connection' });
      stops.push(endpoints[1]);
      trips.push(makeTrip('car', legs, stops));
      addTaxis(trips, road, legs, stops, from, to);
    }
  }
  addAirTaxis(trips, from, to, endpoints);
  const transit = transitTrip(from, to, walked, endpoints);
  if (transit) trips.push(transit);
  if (includeMonorail) {
    const walkToStations = roadGraph(roads, [from, to, ...stationPositions], false);
    const withMonorail = transitTrip(from, to, walkToStations, endpoints, true);
    if (withMonorail?.legs.some(({ line }) => line === executiveMonorail) &&
        withMonorail.minutes < (transit?.minutes ?? Infinity)) {
      trips.push({ ...withMonorail, requiresMonorail: true });
    }
  }
  return trips;
}
