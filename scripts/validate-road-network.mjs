export function validateRoadNetwork(network, { mapId, isPosition, streetIds }) {
  const { schemaVersion, mapId: graphMapId, nodes, edges } = network;
  if (schemaVersion !== 1 || graphMapId !== mapId ||
      !Array.isArray(nodes) || !nodes.length || !Array.isArray(edges) || !edges.length) {
    throw new Error('The road graph requires schema version 1, the current map, nodes, and edges.');
  }

  const positions = new Set();
  for (const [index, node] of nodes.entries()) {
    if (!isPosition(node) || positions.has(node.join(','))) {
      throw new Error(`Invalid or duplicate road node ${index}.`);
    }
    positions.add(node.join(','));
  }

  const used = new Set();
  const paths = new Set();
  const isNode = (index) => Number.isInteger(index) && index >= 0 && index < nodes.length;
  for (const [index, edge] of edges.entries()) {
    if (!edge || !isNode(edge.from) || !isNode(edge.to) ||
        !Array.isArray(edge.shape) || !edge.shape.every(isPosition) ||
        !['intact', 'damaged'].includes(edge.condition) ||
        !(edge.access === undefined || edge.access === 'controlled') ||
        !(edge.structure === undefined || edge.structure === 'tunnel') ||
        !(edge.streetId === undefined || streetIds.has(edge.streetId))) {
      throw new Error(`Invalid road edge ${index}.`);
    }

    const path = [nodes[edge.from], ...edge.shape, nodes[edge.to]].map((point) => point.join(','));
    const forward = path.join(';');
    const reverse = [...path].reverse().join(';');
    const key = forward < reverse ? forward : reverse;
    if (path.slice(1).some((point, pointIndex) => point === path[pointIndex]) || paths.has(key)) {
      throw new Error(`Degenerate or duplicate road geometry for edge ${index}.`);
    }
    paths.add(key);
    used.add(edge.from);
    used.add(edge.to);
  }

  if (used.size !== nodes.length) {
    throw new Error('Every road node must be used by at least one edge.');
  }
}
