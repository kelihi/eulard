import type {
  FlowchartGraph,
  GraphNode,
  GraphEdge,
  GraphSubgraph,
  NodeStyleOverride,
  EdgeStyleOverride,
} from "@/types/graph";
import { parseAnnotations, serializeAnnotation } from "./annotations";
import type { NodeAnnotation, EdgeAnnotation } from "@/types/annotations";

/**
 * Serialize a flowchart graph model back to mermaid code.
 */
export function graphToMermaid(graph: FlowchartGraph): string {
  const lines: string[] = [];
  const explicitPositions = graph.nodes.some((node) => node.hasExplicitPosition);
  const emitPositions = !explicitPositions && graph.nodes.some(
    (n) => n.position.x !== 0 || n.position.y !== 0
  );

  lines.push(`flowchart ${graph.direction}`);

  const nodesInSubgraphs = new Set<string>();
  for (const sg of graph.subgraphs) {
    for (const nid of sg.nodeIds) {
      nodesInSubgraphs.add(nid);
    }
  }

  const connected = new Set(graph.edges.flatMap((edge) => [edge.source, edge.target]));
  for (const node of graph.nodes) {
    if (nodesInSubgraphs.has(node.id)) continue;
    const def = nodeToMermaid(node);
    if (def !== node.id || !connected.has(node.id)) {
      lines.push(`    ${def}`);
    }
  }

  const emittedSubgraphs = new Set<string>();
  function emitSubgraph(sg: GraphSubgraph, indent: string) {
    if (emittedSubgraphs.has(sg.id)) return;
    emittedSubgraphs.add(sg.id);

    const label = sg.label !== sg.id ? `${sg.id}[${sg.label}]` : sg.id;
    lines.push(`${indent}subgraph ${label}`);

    for (const child of graph.subgraphs) {
      if (child.parentSubgraph === sg.id) {
        emitSubgraph(child, indent + "    ");
      }
    }

    const sgNodeSet = new Set(sg.nodeIds);
    for (const node of graph.nodes) {
      if (!sgNodeSet.has(node.id)) continue;
      const def = nodeToMermaid(node);
      // A bare member can be connected by an edge declared outside this group.
      lines.push(`${indent}    ${def}`);
    }

    lines.push(`${indent}end`);
  }

  for (const sg of graph.subgraphs) {
    if (!sg.parentSubgraph) {
      emitSubgraph(sg, "    ");
    }
  }

  // The emitted order here determines Mermaid's zero-based linkStyle indices.
  for (const edge of graph.edges) lines.push(`    ${edgeToMermaid(edge)}`);

  const annotationLines: string[] = [];
  for (const node of graph.nodes) {
    const ann = nodeAnnotation(node, !!node.hasExplicitPosition || emitPositions);
    if (ann) annotationLines.push(`    ${serializeAnnotation(ann)}`);
  }
  for (const edge of graph.edges) {
    const ann = edgeAnnotation(edge);
    if (ann) annotationLines.push(`    ${serializeAnnotation(ann)}`);
  }
  if (annotationLines.length > 0) {
    lines.push(...annotationLines);
  }

  if (graph.passthrough?.length) {
    const original = graph.linkStyleEdgeOrder;
    const indices = new Map(graph.edges.map((edge, index) => [edge.id, index]));
    const endpointCounts = new Map<string, number>();
    for (const edge of graph.edges) {
      const key = `${edge.source}->${edge.target}`;
      endpointCounts.set(key, (endpointCounts.get(key) ?? 0) + 1);
    }
    for (const line of graph.passthrough) {
      // A retained style had no unique target when parsed. After a deletion
      // or insertion, preserve the text without activating it on a new target.
      if (/^\s*%%@\s+edge\s/.test(line)) {
        const ann = parseAnnotations(line).annotations[0];
        if (ann?.kind === "edge" && ann.style && endpointCounts.get(`${ann.source}->${ann.target}`) === 1) {
          lines.push(line.replace("%%@", "%% %%@"));
          continue;
        }
      }
      const selector = original && /^(\s*linkStyle\s+)(\d+(?:[ \t]*,[ \t]*\d+)*)(?=[\s;]|$)/.exec(line);
      if (!selector || !original) {
        lines.push(line);
        continue;
      }
      const targets = selector[2].split(",").map(Number);
      const remaining = targets.map((index) => indices.get(original[index]))
        .filter((index): index is number => index !== undefined);
      if (!remaining.length) continue;
      if (remaining.length === targets.length && remaining.every((index, i) => index === targets[i])) {
        lines.push(line);
      } else {
        lines.push(selector[1] + remaining.join(",") + line.slice(selector[0].length));
      }
    }
  }

  for (const group of graph.subgraphs) {
    if (group.position) {
      lines.push("    " + serializeAnnotation({ kind: "node", id: group.id, position: group.position }));
    }
  }

  return lines.join("\n");
}

function nodeToMermaid(node: GraphNode): string {
  const { id, label, type } = node;

  switch (type) {
    case "decision":
      return `${id}{${label}}`;
    case "stadium":
      return `${id}(${label})`;
    case "subroutine":
      return `${id}[[${label}]]`;
    case "cylinder":
      return `${id}[(${label})]`;
    case "circle":
      return `${id}((${label}))`;
    case "hexagon":
      return `${id}{{${label}}}`;
    case "parallelogram":
      return `${id}[/${label}/]`;
    case "trapezoid":
      return `${id}[/${label}\\]`;
    case "default":
    default:
      return label !== id ? `${id}[${label}]` : id;
  }
}

function edgeToMermaid(edge: GraphEdge): string {
  const arrow = edgeArrow(edge.type);

  if (edge.label) {
    return `${edge.source} ${arrow}|${edge.label}| ${edge.target}`;
  }
  return `${edge.source} ${arrow} ${edge.target}`;
}

function edgeArrow(type: GraphEdge["type"]): string {
  switch (type) {
    case "dotted":
      return "-.->";
    case "thick":
      return "==>";
    case "arrow":
    default:
      return "-->";
  }
}

function nodeAnnotation(
  node: GraphNode,
  emitPositions: boolean
): NodeAnnotation | null {
  const hasSize = !!node.size;
  const hasStyle = !!node.style && Object.values(node.style).some((v) => v != null && v !== "");

  if (!emitPositions && !hasSize && !hasStyle) return null;

  const ann: NodeAnnotation = { kind: "node", id: node.id };
  if (emitPositions) ann.position = node.position;
  if (hasSize) ann.size = node.size;
  if (hasStyle) ann.style = node.style as NodeStyleOverride;
  return ann;
}

function edgeAnnotation(edge: GraphEdge): EdgeAnnotation | null {
  if (!edge.style) return null;
  const hasStyle = Object.values(edge.style).some((v) => v != null && v !== "");
  if (!hasStyle) return null;
  return {
    kind: "edge",
    source: edge.source,
    target: edge.target,
    style: edge.style as EdgeStyleOverride,
  };
}
