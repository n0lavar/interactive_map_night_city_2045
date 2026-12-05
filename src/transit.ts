import Feature from 'ol/Feature.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import { Stroke, Style } from 'ol/style.js';
import { points } from '../data/locations.json';
import { height, width } from '../data/map.json';
import { bridges, routes, sourceId } from '../data/transit-lines.json';
import { channels, continuations, junctions, terminals } from '../data/water-routes.json';
import { imageToMap } from './coordinates.js';

type Position = number[];
type Anchor = { position: Position; direction?: Position };
type RouteVertex = Position | string | { bridge: string; reverse?: boolean };

function direction(from: Position, to: Position): Position {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

function tangent(positions: Position[], index: number, closed: boolean): Position {
  const point = positions[index];
  const previous = positions[index - 1] ?? (closed ? positions.at(-2)! : point);
  const next = positions[index + 1] ?? (closed ? positions[1] : point);
  const [inX, inY] = direction(previous, point);
  const [outX, outY] = direction(point, next);
  return direction([0, 0], [inX + outX, inY + outY]);
}

function handle([x, y]: Position, [dx, dy]: Position, length: number): Position {
  return [Math.max(0, Math.min(width, x + dx * length)), Math.max(0, Math.min(height, y + dy * length))];
}

function interpolate(anchors: Anchor[]): Position[] {
  const positions = anchors.map(({ position }) => position);
  const closed = positions[0] === positions.at(-1);
  const tangents = anchors.map((anchor, index) => anchor.direction ?? tangent(positions, index, closed));
  const path = [positions[0]];
  for (let i = 1; i < positions.length; i++) {
    const [x0, y0] = positions[i - 1];
    const [x3, y3] = positions[i];
    const distance = Math.hypot(x3 - x0, y3 - y0);
    const length = Math.min(distance / 3, 125);
    const [x1, y1] = handle(positions[i - 1], tangents[i - 1], length);
    const [x2, y2] = handle(positions[i], tangents[i], -length);
    const steps = Math.max(8, Math.ceil(distance / 24));
    for (let step = 1; step < steps; step++) {
      const t = step / steps;
      const u = 1 - t;
      path.push([
        u ** 3 * x0 + 3 * u ** 2 * t * x1 + 3 * u * t ** 2 * x2 + t ** 3 * x3,
        u ** 3 * y0 + 3 * u ** 2 * t * y1 + 3 * u * t ** 2 * y2 + t ** 3 * y3,
      ]);
    }
    path.push(positions[i]);
  }
  return path;
}

function mapPath(path: Position[]) {
  return path.map(([x, y]) => imageToMap(x, y));
}

const transportDash = [5, 6];

function transportStyles(color: string, outline: string) {
  return [
    new Style({ stroke: new Stroke({ color: outline, width: 5 }), zIndex: 0 }),
    new Style({ stroke: new Stroke({ color, width: 3, lineDash: transportDash }), zIndex: 1 }),
  ];
}

export const waterTerminals = new Map<string, Position>(Object.entries(terminals));
export const waterNodes = new Map<string, Position>([...waterTerminals, ...Object.entries(junctions)]);

function roundWaterTurns(positions: Position[]): Position[] {
  const path = [positions[0]];
  for (let i = 1; i < positions.length - 1; i++) {
    const previous = positions[i - 1];
    const [x, y] = positions[i];
    const next = positions[i + 1];
    const offset = Math.min(110, Math.hypot(previous[0] - x, previous[1] - y) / 3,
      Math.hypot(next[0] - x, next[1] - y) / 3);
    const [ax, ay] = handle(positions[i], direction(positions[i], previous), offset);
    const [bx, by] = handle(positions[i], direction(positions[i], next), offset);
    const steps = Math.max(3, Math.ceil(offset / 8));
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const u = 1 - t;
      path.push([u * u * ax + 2 * u * t * x + t * t * bx, u * u * ay + 2 * u * t * y + t * t * by]);
    }
  }
  path.push(positions.at(-1)!);
  return path;
}

export const waterConnections = channels.map(({ from, to, via }) => ({
  from, to, path: roundWaterTurns([waterNodes.get(from)!, ...via, waterNodes.get(to)!]),
}));

function waterFeature() {
  const paths = [
    ...waterConnections.map(({ path }) => path),
    ...continuations.map(({ from, path }) => roundWaterTurns([waterNodes.get(from)!, ...path])),
  ];
  const feature = new Feature(new MultiLineString(paths.map(mapPath)));
  feature.setId('water:fairway');
  feature.setStyle(transportStyles('#a4cfff', '#111d2a'));
  return feature;
}

export type TransitConnection = {
  from: string;
  to: string;
  line: string;
  color: string;
  path: Position[];
};

export const executiveMonorail = 'executive-monorail';

function buildTransitGeometry() {
  const stations = new Map<string, Position>();
  for (const { x, y, locations } of points) {
    for (const reference of locations) stations.set(reference, [x, y]);
  }
  const crossings = new Map(Object.entries(bridges).map(([id, positions]) => [
    id,
    positions.map((position, index) => ({ position, direction: tangent(positions, index, false) })),
  ]));
  const lanes = new Map<string, { color: string; outline: string }[]>();
  const connections: TransitConnection[] = [];

  const features = routes.map(({ id, color, outline, paths }) => {
    const lines = paths.map((path: RouteVertex[]) => {
      const anchors = path.flatMap((vertex): Anchor[] => {
        if (Array.isArray(vertex)) return [{ position: vertex }];
        if (typeof vertex === 'string') return [{ position: stations.get(`${sourceId}:${vertex}`)! }];
        const crossing = crossings.get(vertex.bridge)!;
        const bridgeLanes = lanes.get(vertex.bridge) ?? [];
        bridgeLanes.push({ color, outline });
        lanes.set(vertex.bridge, bridgeLanes);
        // The fixed tangents keep both approaches aligned with the shared crossing.
        return vertex.reverse
          ? crossing.map(({ position, direction: [dx, dy] }) => ({ position, direction: [-dx, -dy] })).reverse()
          : crossing;
      });
      const geometry = interpolate(anchors);
      if (id.startsWith('ncart-') || id === executiveMonorail) {
        let previous: { reference: string; index: number } | undefined;
        for (const vertex of path) {
          if (typeof vertex !== 'string') continue;
          const reference = `${sourceId}:${vertex}`;
          const index = geometry.indexOf(stations.get(reference)!, (previous?.index ?? -1) + 1);
          if (previous) {
            connections.push({ from: previous.reference, to: reference, line: id, color,
              path: geometry.slice(previous.index, index + 1) });
          }
          previous = { reference, index };
        }
      }
      return mapPath(geometry);
    });
    const geometry = new MultiLineString(lines);
    const feature = new Feature(geometry);
    feature.setId(id);
    feature.setStyle(transportStyles(color, outline));
    return feature;
  });

  for (const [id, bridgeLanes] of lanes) {
    const feature = new Feature(new MultiLineString([mapPath(interpolate(crossings.get(id)!))]));
    feature.setId(`bridge:${id}`);
    const laneWidth = 2;
    feature.setStyle([
      new Style({
        stroke: new Stroke({ color: '#11111e', width: bridgeLanes.length * laneWidth + 1.4 }),
        zIndex: 2,
      }),
      ...bridgeLanes.flatMap(({ color, outline }, index) => {
        const offset = (index - (bridgeLanes.length - 1) / 2) * laneWidth;
        return [
          new Style({ stroke: new Stroke({ color: outline, width: laneWidth, offset }), zIndex: 3 }),
          new Style({ stroke: new Stroke({ color, width: 1.5, offset, lineDash: transportDash }), zIndex: 4 }),
        ];
      }),
    ]);
    features.push(feature);
  }

  return { features, connections };
}

const transitGeometry = buildTransitGeometry();
export const transitConnections = transitGeometry.connections;

export function createTransitLayer() {
  return new VectorLayer({
    source: new VectorSource({ features: [...transitGeometry.features, waterFeature()] }),
    visible: false,
  });
}
