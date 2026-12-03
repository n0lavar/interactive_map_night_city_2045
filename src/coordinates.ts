import type { Coordinate } from 'ol/coordinate.js';
import { height } from '../data/map.json';

export function imageToMap(x: number, y: number): Coordinate {
  return [x, height - y];
}
