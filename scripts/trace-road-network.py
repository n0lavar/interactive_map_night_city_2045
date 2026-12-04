"""Extract a navigable centerline graph from the street artwork.

Run from the repository root with opencv-python-headless and scikit-image.
The generated graph is checked in so the site build requires only Node.js.
"""
from collections import Counter, defaultdict
import heapq
import json
import math
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial import cKDTree
from skimage.morphology import skeletonize


SCALE = 2
MIN_COMPONENT_PIXELS = 16
MIN_SPUR_LENGTH = 15
ROAD_MATCH_DISTANCE = 22
ARTWORK = Path("assets/source/night-city-2045-clean.png")
CATALOG = Path("data/streets.json")
OUTPUT = Path("data/road-network.json")


def repair_boundary_occlusions(major, local, symbols):
    # Erase each red ring from the topology by interpolating like-colored road
    # ink across its entire footprint, including the dark center of the ring.
    contours, _ = cv2.findContours(symbols, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    directional = []
    for angle in np.linspace(0, np.pi, 12, endpoint=False):
        step = np.round(7 * np.array((np.cos(angle), np.sin(angle)))).astype(int)
        kernel = np.zeros((15, 15), dtype=np.uint8)
        cv2.line(kernel, tuple(7 - step), tuple(7 + step), 1, 1)
        directional.append(kernel)

    for contour in contours:
        (x, y), radius = cv2.minEnclosingCircle(contour)
        if not 2 <= radius <= 7:
            continue
        x, y = round(x), round(y)
        patch_radius = 16
        if not (patch_radius <= x < symbols.shape[1] - patch_radius and
                patch_radius <= y < symbols.shape[0] - patch_radius):
            continue
        patch = np.s_[y-patch_radius:y+patch_radius+1, x-patch_radius:x+patch_radius+1]
        footprint = np.zeros((2 * patch_radius + 1, 2 * patch_radius + 1), dtype=np.uint8)
        cv2.circle(footprint, (patch_radius, patch_radius), int(np.ceil(radius)) + 1, 1, -1)
        for layer in (major, local):
            samples = layer[patch]
            if not np.any(samples):
                continue
            repairs = np.zeros_like(samples)
            for kernel in directional:
                repairs |= cv2.morphologyEx(samples, cv2.MORPH_CLOSE, kernel)
            samples |= repairs & footprint


def separate_bridge_decks(mask):
    # Restore the water gap between the Coronado Bay spans all the way to each
    # landing. Their centerlines only meet where the painted approaches join.
    gap = np.array([(2877, 3737), (2805, 4013)], dtype=np.float64)
    start, end = np.rint(gap / SCALE).astype(int)
    cv2.line(mask, tuple(start), tuple(end), 0, 4)


def interpret_ginza_entrance(mask):
    # Trace a continuous seed through the dashed entrance to locate its approaches.
    # The final tunnel and surface roundabout are split after skeletonization.
    for start, end in ((4490, 4528), (4588, 4616)):
        mask[3968//SCALE:4001//SCALE, start//SCALE:end//SCALE] = 0
    cv2.line(mask, (4475//SCALE, 3985//SCALE), (4630//SCALE, 3985//SCALE), 1, 5)


def road_mask(artwork):
    """Isolate the yellow and neutral road inks from water and district boundaries."""
    blue, green, red = np.moveaxis(artwork.astype(np.int16), -1, 0)
    major = (red > 140) & (green > 140) & (green - blue > 60)
    local = (
        (red > 81) & (green > 88) & (blue > 91)
        & (green - red < 24) & (green - red > -9)
        & (blue - green < 17) & (blue - green > -12)
    )
    local |= (red > 117) & (green > 114) & (np.abs(green - red) < 12) & (blue - green < 24) & (blue - green > 10)
    symbols = ((red > 117) & (red - green > 64) & (red - blue > 53))
    width, height = artwork.shape[1::-1]

    def downsample(layer):
        coverage = cv2.resize(layer.astype(np.float32), (width // SCALE, height // SCALE),
                              interpolation=cv2.INTER_AREA)
        return (coverage >= 0.42).astype(np.uint8)

    # The title, credit line and Morro Rock seawall sit outside the road artwork.
    for layer in (major, local, symbols):
        layer[:1200] = 0
        layer[:, :1100] = 0
        layer[9700:, 4720:] = 0
        layer[:4350, :1350] = 0
    major, local, symbols = map(downsample, (major, local, symbols))
    repair_boundary_occlusions(major, local, symbols)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    closed = cv2.morphologyEx(major | local, cv2.MORPH_CLOSE, kernel)
    separate_bridge_decks(closed)
    interpret_ginza_entrance(closed)
    _, labels, sizes, _ = cv2.connectedComponentsWithStats(closed)
    include = sizes[:, cv2.CC_STAT_AREA] >= MIN_COMPONENT_PIXELS
    include[0] = False
    return include[labels]


def pixel_neighbors(mask):
    rows, columns = np.nonzero(skeletonize(mask))
    pixels = {(int(x), int(y)) for x, y in zip(columns, rows)}
    neighbors = {}
    for x, y in pixels:
        adjacent = []
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
            point = (x + dx, y + dy)
            if point in pixels:
                adjacent.append(point)
        for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            point = (x + dx, y + dy)
            # An orthogonal step already represents this corner when both exist.
            if point in pixels and (x + dx, y) not in pixels and (x, y + dy) not in pixels:
                adjacent.append(point)
        neighbors[x, y] = adjacent
    return neighbors


def collapse_junction_pixels(neighbors):
    pixel_node = {}
    nodes = []
    pending = {pixel for pixel, nearby in neighbors.items() if len(nearby) > 2}
    for seed in sorted(pending):
        if seed not in pending:
            continue
        cluster = [seed]
        pending.remove(seed)
        for vertex in cluster:
            for nearby in neighbors[vertex]:
                if nearby in pending:
                    pending.remove(nearby)
                    cluster.append(nearby)
        center = np.mean(cluster, axis=0)
        representative = min(cluster, key=lambda point: (np.linalg.norm(point - center), point))
        for vertex in cluster:
            pixel_node[vertex] = len(nodes)
        nodes.append(representative)

    for vertex, nearby in sorted(neighbors.items()):
        if len(nearby) == 1:
            pixel_node[vertex] = len(nodes)
            nodes.append(vertex)
    return pixel_node, nodes


def skeleton_graph(mask):
    neighbors = pixel_neighbors(mask)
    pixel_node, nodes = collapse_junction_pixels(neighbors)
    visited = set()
    edges = []

    def walk(first, second):
        path = [first]
        previous, current = first, second
        while True:
            visited.add((previous, current))
            visited.add((current, previous))
            path.append(current)
            if current in pixel_node:
                break
            following = next(vertex for vertex in neighbors[current] if vertex != previous)
            previous, current = current, following
        return path

    for first, start in sorted(pixel_node.items()):
        for second in neighbors[first]:
            if pixel_node.get(second) == start or (first, second) in visited:
                continue
            path = walk(first, second)
            end = pixel_node[path[-1]]
            edges.append((start, end, [nodes[start], *path[1:-1], nodes[end]]))

    # A completely isolated loop has no natural start junction.
    for first, nearby in sorted(neighbors.items()):
        if first in pixel_node or len(nearby) != 2 or (first, nearby[0]) in visited:
            continue
        pixel_node[first] = len(nodes)
        nodes.append(first)
        edges.append((len(nodes) - 1, len(nodes) - 1, walk(first, nearby[0])))
    return nodes, edges


def length(path):
    return float(np.linalg.norm(np.diff(path, axis=0), axis=1).sum())


def reduce_graph(nodes, edges):
    # Remove short skeleton spurs on the rims of junctions before consolidating any
    # remaining degree-two vertices. Keep genuine endpoints, including map borders.
    degrees = Counter(node for start, end, _ in edges for node in (start, end))
    kept = {}
    incident = defaultdict(set)
    for index, (start, end, path) in enumerate(edges):
        is_spur = degrees[start] == 1 or degrees[end] == 1
        distance = length(path) * SCALE
        if (start == end and distance < 27) or (is_spur and distance < MIN_SPUR_LENGTH):
            continue
        kept[index] = (start, end, path)
        incident[start].add(index)
        incident[end].add(index)

    for node in range(len(nodes)):
        if len(incident[node]) != 2:
            continue
        first_id, second_id = sorted(incident[node])
        first_start, first_end, first_path = kept[first_id]
        second_start, second_end, second_path = kept[second_id]
        if first_start == first_end or second_start == second_end:
            continue
        if first_start == node:
            first_start, first_end = first_end, first_start
            first_path = first_path[::-1]
        if second_end == node:
            second_start, second_end = second_end, second_start
            second_path = second_path[::-1]
        incident[node].clear()
        incident[second_end].remove(second_id)
        incident[second_end].add(first_id)
        del kept[second_id]
        kept[first_id] = (first_start, second_end, first_path + second_path[1:])

    used = sorted({node for start, end, _ in kept.values() for node in (start, end)}, key=nodes.__getitem__)
    ids = {original: index for index, original in enumerate(used)}
    output_nodes = [[x * SCALE, y * SCALE] for x, y in (nodes[index] for index in used)]
    output_edges = []
    for start, end, path in kept.values():
        path = np.array(path, dtype=np.int32) * SCALE
        if start == end:
            midpoint = len(path) // 2
            first = cv2.approxPolyDP(path[:midpoint + 1], 2.35, False).reshape(-1, 2).tolist()
            second = cv2.approxPolyDP(path[midpoint:], 2.35, False).reshape(-1, 2).tolist()
            points = first + second[1:]
        else:
            points = cv2.approxPolyDP(path, 2.35, False).reshape(-1, 2).tolist()
        points[0], points[-1] = output_nodes[ids[start]], output_nodes[ids[end]]
        if len(points) < 2 or len(set(map(tuple, points))) < 2:
            continue
        if ids[start] > ids[end]:
            start, end, points = end, start, points[::-1]
        output_edges.append((ids[start], ids[end], points))
    return output_nodes, sorted(output_edges)


def samples(path, step):
    points = np.array(path, dtype=float)
    deltas = points[1:] - points[:-1]
    distances = np.linalg.norm(deltas, axis=1)
    for point, delta, distance in zip(points, deltas, distances):
        if distance == 0:
            continue
        count = max(1, round(distance / step))
        for fraction in (np.arange(count) + 0.5) / count:
            yield point + fraction * delta, delta / distance, distance / count


def reference_index(streets):
    coordinates, tangents, refs = [], [], []
    for street in streets:
        for segment in street["segments"]:
            for point, tangent, _ in samples(segment["path"], 6):
                coordinates.append(point)
                tangents.append(tangent)
                refs.append((street["id"], segment["condition"]))
    return cKDTree(coordinates), np.array(tangents), refs


def match_street(path, index):
    tree, tangents, references = index
    votes = defaultdict(float)
    coverage = 0
    for point, direction, weight in samples(path, 7):
        coverage += weight
        nearby = tree.query_ball_point(point, ROAD_MATCH_DISTANCE)
        if not nearby:
            continue
        delta = tree.data[nearby] - point
        offset = np.linalg.norm(delta, axis=1)
        alignment = np.abs(tangents[nearby] @ direction)
        score = (1 - offset / ROAD_MATCH_DISTANCE) * np.maximum(0, (alignment - 0.75) / 0.25)
        best = int(np.argmax(score))
        if score[best] > 0.12:
            votes[references[nearby[best]]] += float(score[best] * weight)

    if not votes:
        return None, "intact"
    result, vote = max(votes.items(), key=lambda item: (item[1], item[0]))
    if vote < coverage * 0.30:
        return None, "intact"
    return result


def node_near(nodes, position, tolerance=8):
    distances = np.linalg.norm(np.array(nodes) - position, axis=1)
    nearest = int(np.argmin(distances))
    if distances[nearest] > tolerance:
        raise ValueError(f"No graph node near atlas position {position}")
    return nearest


def consolidate_morro_rock_blvd(nodes, edges, street):
    """Follow the painted boulevard through every junction from end to end."""
    guide = street["segments"][0]["path"]
    start = node_near(nodes, guide[0], 16)
    end = node_near(nodes, guide[-1], 16)
    reference = cKDTree([point for point, _, _ in samples(guide, 5)])
    links = defaultdict(list)
    for index, edge in enumerate(edges):
        a, b = edge["from"], edge["to"]
        path = [nodes[a], *edge["shape"], nodes[b]]
        offsets, _ = reference.query([point for point, _, _ in samples(path, 5)])
        if np.max(offsets) <= 30:
            cost = length(path) * (1 + np.mean(offsets) / 20)
            links[a].append((b, index, cost))
            links[b].append((a, index, cost))
        if edge.get("streetId") == street["id"]:
            del edge["streetId"]
    queue = [(0, start)]
    costs = {start: 0}
    previous = {}
    while queue:
        cost, node = heapq.heappop(queue)
        if node == end:
            break
        if cost > costs[node]:
            continue
        for other, edge, distance in links[node]:
            candidate = cost + distance
            if candidate < costs.get(other, float("inf")):
                costs[other] = candidate
                previous[other] = (node, edge)
                heapq.heappush(queue, (candidate, other))
    if end not in previous:
        raise ValueError("Morro Rock Boulevard is disconnected in the traced road graph")
    node = end
    while node != start:
        node, edge = previous[node]
        edges[edge]["streetId"] = street["id"]


def mark_ruined_fragments(nodes, edges):
    neighbors = defaultdict(set)
    for edge in edges:
        a, b = edge["from"], edge["to"]
        neighbors[a].add(b)
        neighbors[b].add(a)
    connected = {node_near(nodes, (2266, 4380))}
    pending = list(connected)
    for node in pending:
        for other in neighbors[node] - connected:
            connected.add(other)
            pending.append(other)
    for edge in edges:
        a, b = edge["from"], edge["to"]
        x, y = nodes[a]
        in_ruins = 3080 <= x <= 3720 and 6600 <= y <= 7550
        in_combat_zone = ((3370 <= x <= 3540 and 5500 <= y <= 5600)
                          or (3300 <= x <= 3400 and 5650 <= y <= 5720))
        in_waterfront_break = 3230 <= x <= 3250 and 5960 <= y <= 5985
        if a not in connected and (in_ruins or in_combat_zone or in_waterfront_break):
            edge["condition"] = "damaged"


def compact_network(nodes, edges):
    used = sorted({edge[endpoint] for edge in edges for endpoint in ("from", "to")})
    indexes = {old: new for new, old in enumerate(used)}
    for edge in edges:
        edge["from"] = indexes[edge["from"]]
        edge["to"] = indexes[edge["to"]]
    return [nodes[index] for index in used]


def separate_ginza_tunnel(nodes, edges):
    """Replace ambiguous ink at the Ginza gate with grade-separated geometry."""
    def inside(point):
        x, y = point
        return 4528 <= x <= 4608 and 3936 <= y <= 4001

    approaches = {}
    remaining = []
    for edge in edges:
        start, end = edge["from"], edge["to"]
        start_inside, end_inside = inside(nodes[start]), inside(nodes[end])
        if not start_inside and not end_inside:
            remaining.append(edge)
            continue
        if start_inside and end_inside:
            continue
        shape = edge["shape"]
        if start_inside:
            start, shape = end, shape[::-1]
        # Retain the traced approach up to the boundary of the replacement.
        cutoff = next((i for i, point in enumerate(shape) if inside(point)), len(shape))
        shape = shape[:cutoff]
        x, y = (shape or [nodes[start]])[-1]
        if edge.get("access") == "controlled":
            name = "east portal"
        elif nodes[start][0] < 4528 and abs(nodes[start][1] - 3986) <= 12:
            name = "west portal"
        elif y > 4001:
            name = "south"
        else:
            name = "northwest" if x < 4560 else "northeast"
        if name in approaches:
            raise ValueError(f"Multiple traced approaches to the Ginza gate at {name}")
        approaches[name] = {**edge, "from": start, "shape": shape}

    if set(approaches) != {"northeast", "south", "northwest", "west portal", "east portal"}:
        raise ValueError(f"Missing traced approaches to the Ginza gate: {sorted(approaches)}")

    # The center and radius follow the middle of the painted surface ring.
    def ring_point(degrees):
        angle = math.radians(degrees)
        return [round(4560 + 28 * math.cos(angle), 2), round(3962 + 28 * math.sin(angle), 2)]

    ring = (("northeast", -45), ("south", 87), ("northwest", 241))
    ring_nodes = []
    for name, angle in ring:
        node = len(nodes)
        ring_nodes.append(node)
        nodes.append(ring_point(angle))
        remaining.append({**approaches[name], "to": node})

    for i, (_, start_angle) in enumerate(ring):
        next_index = (i + 1) % len(ring)
        end_angle = ring[next_index][1] + (360 if next_index == 0 else 0)
        steps = math.ceil((end_angle - start_angle) / 10)
        shape = [ring_point(start_angle + (end_angle - start_angle) * j / steps)
                 for j in range(1, steps)]
        remaining.append({"from": ring_nodes[i], "to": ring_nodes[next_index],
                          "shape": shape, "condition": "intact"})

    # The dashed tunnel projects across the ring with no shared junction.
    west = approaches["west portal"]["from"]
    east = approaches["east portal"]["from"]
    for node in (west, east):
        nodes[node] = [nodes[node][0], 3986]
    remaining.append({"from": west, "to": east,
                      "shape": [], "condition": "intact",
                      "streetId": "lincoln-blvd", "access": "controlled", "structure": "tunnel"})
    return remaining


def write_network(map_id, nodes, edges):
    rows = [json.dumps(edge, separators=(",", ":")) for edge in edges]
    node_rows = [json.dumps(node, separators=(",", ":")) for node in nodes]
    OUTPUT.write_text(
        '{\n  "schemaVersion": 1,\n  "mapId": ' + json.dumps(map_id)
        + ',\n  "nodes": [\n    ' + ",\n    ".join(node_rows)
        + '\n  ],\n  "edges": [\n    ' + ",\n    ".join(rows) + "\n  ]\n}\n",
        encoding="utf-8",
    )


def main():
    street_catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    artwork = cv2.imread(str(ARTWORK), cv2.IMREAD_COLOR)
    if artwork is None:
        raise ValueError(f"Could not read {ARTWORK}")
    nodes, edges = reduce_graph(*skeleton_graph(road_mask(artwork)))
    references = reference_index(street_catalog["streets"])
    output = []
    for start, end, path in edges:
        street_id, condition = match_street(path, references)
        edge = {"from": start, "to": end, "shape": path[1:-1], "condition": condition}
        if street_id is not None:
            edge["streetId"] = street_id
        if any(abs(x - 4600) <= 5 and abs(y - 3985) <= 8 for (x, y), _, _ in samples(path, 5)):
            edge["access"] = "controlled"
            edge["streetId"] = "lincoln-blvd"
        output.append(edge)
    output = separate_ginza_tunnel(nodes, output)
    morro_rock = next(street for street in street_catalog["streets"] if street["id"] == "morro-rock-blvd")
    consolidate_morro_rock_blvd(nodes, output, morro_rock)
    mark_ruined_fragments(nodes, output)
    nodes = compact_network(nodes, output)
    write_network(street_catalog["mapId"], nodes, output)
    print(f"Traced {len(output)} road edges and {len(nodes)} nodes.")


if __name__ == "__main__":
    main()
