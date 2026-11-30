import type {
  FlowchartGraph,
  FlowchartDirection,
  GraphNode,
  GraphEdge,
  GraphSubgraph,
  MermaidNodeType,
  MermaidEdgeType,
} from "@/types/graph";
import { parseAnnotations, serializeAnnotation } from "./annotations";
import type { NodeAnnotation, EdgeAnnotation } from "@/types/annotations";

/**
 * Parse mermaid flowchart code into a graph model.
 * Only supports flowchart/graph diagram type.
 * Returns null if any topology statement cannot be represented in full.
 */
export function mermaidToGraph(code: string): FlowchartGraph | null {
  const rawLines = code.trimStart().split(/\r?\n/);
  const dirMatch = rawLines[0].trim().match(
    /^(?:flowchart|graph)\s+(TB|BT|LR|RL|TD)\s*$/i
  );
  if (!dirMatch) return null;

  const rawDir = dirMatch[1].toUpperCase();
  const direction: FlowchartDirection = rawDir === "TD" ? "TB" : (rawDir as FlowchartDirection);

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const subgraphs: GraphSubgraph[] = [];
  const groupIds = new Set<string>();
  const parents = new Map<string, string>();
  const passthrough: string[] = [];
  const objectAnnotations: { raw: string; ann: NodeAnnotation | EdgeAnnotation }[] = [];
  let globalNodeStyle: FlowchartGraph["globalNodeStyle"];
  let globalEdgeStyle: FlowchartGraph["globalEdgeStyle"];
  let edgeCounter = 0;

  const subgraphStack: {
    id: string;
    label: string;
    nodeIds: string[];
    parentId?: string;
  }[] = [];

  for (let i = 1; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const line = rawLine.trim();
    if (!line) continue;

    const subgraphMatch = line.match(/^subgraph\s+([\w-]+)(?:\s*\[([^\]]+)\])?$/);
    if (subgraphMatch) {
      const sgId = subgraphMatch[1];
      if (groupIds.has(sgId) || nodes.has(sgId)) return null;
      groupIds.add(sgId);
      const sgLabel = subgraphMatch[2] ?? sgId;
      const parentId = subgraphStack.length > 0
        ? subgraphStack[subgraphStack.length - 1].id
        : undefined;
      subgraphStack.push({ id: sgId, label: sgLabel, nodeIds: [], parentId });
      continue;
    }

    if (line === "end") {
      const completed = subgraphStack.pop();
      if (!completed) return null;
      subgraphs.push({
        id: completed.id,
        label: completed.label,
        nodeIds: completed.nodeIds,
        parentSubgraph: completed.parentId,
      });
      continue;
    }

    if (line.startsWith("%%@")) {
      const ann = parseAnnotations(rawLine).annotations[0];
      if (ann?.kind === "node" || ann?.kind === "edge") {
        objectAnnotations.push({ raw: rawLine, ann });
        continue;
      }
      if (ann?.kind === "defaults") {
        if (ann.scope === "node") globalNodeStyle = { ...globalNodeStyle, ...ann.style };
        else globalEdgeStyle = { ...globalEdgeStyle, ...ann.style };
      }
      passthrough.push(rawLine);
      continue;
    }

    if (line.startsWith("%%") || /^(?:classDef|class|style|click|linkStyle)\s/.test(line)) {
      // A second semicolon-delimited statement can introduce more topology.
      if (!line.startsWith("%%") && /;\s*\S/.test(line)) return null;
      passthrough.push(rawLine);
      continue;
    }

    let current = extractNode(line);
    if (!current) return null;
    const group = subgraphStack.at(-1);
    // Historical sidecar IDs count one edge per line. Keep those IDs on
    // the first segment and reserve a distinct namespace for extra links.
    const legacyEdge = !current.rest.startsWith(":::");
    let segment = 0;
    let lineEdgeId = `line${i}`;
    while (true) {
      ensureNode(nodes, current.node);
      const id = current.node.id;
      if (groupIds.has(id)) return null;
      const inlineClass = current.rest.match(/^:::([\w-]+)/);
      if (inlineClass) {
        passthrough.push(`    class ${id} ${inlineClass[1]}`);
        current.rest = current.rest.slice(inlineClass[0].length).trimStart();
      }
      if (group && parents.get(id) !== group.id) {
        if (parents.has(id)) return null;
        group.nodeIds.push(id);
        parents.set(id, group.id);
      }
      if (!current.rest) break;
      const edge = parseEdgeTarget(current.rest);
      if (!edge) return null;
      if (segment === 0 && legacyEdge) lineEdgeId = `e${edgeCounter++}`;
      edges.push({
        id: segment === 0 ? lineEdgeId : `${lineEdgeId}_${segment}`,
        source: current.node.id,
        target: edge.target.node.id,
        type: edge.edgeType,
        label: edge.label,
      });
      current = edge.target;
      segment++;
    }
  }

  if (subgraphStack.length) return null;
  // An endpoint annotation identifies a connection only when that pair is unique.
  const uniqueEdges = new Map<string, GraphEdge | undefined>();
  for (const edge of edges) {
    const key = `${edge.source}->${edge.target}`;
    uniqueEdges.set(key, uniqueEdges.has(key) ? undefined : edge);
  }
  applyAnnotations(nodes, uniqueEdges, objectAnnotations.map(({ ann }) => ann));
  // Keep metadata outside the graph model, including future annotation fields.
  for (const { raw, ann } of objectAnnotations) {
    if (ann.kind === "node" && nodes.has(ann.id)) {
      const shape = ann.shape && !isMermaidNodeType(ann.shape) ? ann.shape : undefined;
      if (shape || ann.extra) passthrough.push("    " + serializeAnnotation({
        kind: "node", id: ann.id, shape, extra: ann.extra,
      }));
    } else if (ann.kind === "edge" && uniqueEdges.get(`${ann.source}->${ann.target}`)) {
      if (ann.extra) passthrough.push("    " + serializeAnnotation({
        kind: "edge", source: ann.source, target: ann.target, extra: ann.extra,
      }));
    } else if (ann.kind === "node" && ann.position && groupIds.has(ann.id)) {
      subgraphs.find((group) => group.id === ann.id)!.position = ann.position;
      if (ann.size || ann.shape || ann.style || ann.extra) {
        passthrough.push("    " + serializeAnnotation({ ...ann, position: undefined }));
      }
    } else {
      passthrough.push(raw);
    }
  }

  return {
    diagramType: "flowchart",
    direction,
    nodes: Array.from(nodes.values()),
    edges,
    subgraphs,
    passthrough,
    ...(passthrough.some((line) => /^\s*linkStyle\s+\d/.test(line))
      ? { linkStyleEdgeOrder: edges.map((edge) => edge.id) }
      : {}),
    globalNodeStyle,
    globalEdgeStyle,
  };
}

function applyAnnotations(
  nodes: Map<string, GraphNode>,
  uniqueEdges: Map<string, GraphEdge | undefined>,
  annotations: ReturnType<typeof parseAnnotations>["annotations"]
) {
  for (const ann of annotations) {
    if (ann.kind === "node") {
      const node = nodes.get(ann.id);
      if (!node) continue;
      if (ann.position) {
        node.position = ann.position;
        node.hasExplicitPosition = true;
      }
      if (ann.size) node.size = ann.size;
      if (ann.style) node.style = { ...node.style, ...ann.style };
      if (ann.shape && isMermaidNodeType(ann.shape)) node.type = ann.shape;
    } else if (ann.kind === "edge") {
      const edge = uniqueEdges.get(`${ann.source}->${ann.target}`);
      if (!edge) continue;
      if (ann.style) edge.style = { ...edge.style, ...ann.style };
    }
  }
}

const VALID_SHAPES: ReadonlySet<string> = new Set([
  "default",
  "decision",
  "stadium",
  "subroutine",
  "cylinder",
  "circle",
  "hexagon",
  "parallelogram",
  "trapezoid",
]);

function isMermaidNodeType(value: string): value is MermaidNodeType {
  return VALID_SHAPES.has(value);
}

interface ParsedNodeDef {
  id: string;
  label: string;
  type: MermaidNodeType;
}

function ensureNode(nodes: Map<string, GraphNode>, def: ParsedNodeDef) {
  if (!nodes.has(def.id) || def.label !== def.id || def.type !== "default") {
    nodes.set(def.id, { ...def, position: { x: 0, y: 0 } });
  }
}

function extractNode(text: string): { node: ParsedNodeDef; rest: string } | null {
  text = text.trim();

  const patterns: Array<{
    regex: RegExp;
    type: MermaidNodeType;
  }> = [
    { regex: /^(\w+)\{\{(.+?)\}\}/, type: "hexagon" },
    { regex: /^(\w+)\[\/(.+?)\/\]/, type: "parallelogram" },
    { regex: /^(\w+)\[\/(.+?)\\\]/, type: "trapezoid" },
    { regex: /^(\w+)\[\[(.+?)\]\]/, type: "subroutine" },
    { regex: /^(\w+)\[\((.+?)\)\]/, type: "cylinder" },
    { regex: /^(\w+)\(\((.+?)\)\)/, type: "circle" },
    { regex: /^(\w+)\((.+?)\)/, type: "stadium" },
    { regex: /^(\w+)\{(.+?)\}/, type: "decision" },
    { regex: /^(\w+)\[(.+?)\]/, type: "default" },
  ];

  for (const { regex, type } of patterns) {
    const m = text.match(regex);
    if (m) {
      return {
        node: { id: m[1], label: m[2].trim(), type },
        rest: text.slice(m[0].length).trim(),
      };
    }
  }

  const plainMatch = text.match(/^(\w+)/);
  if (plainMatch) {
    return {
      node: { id: plainMatch[1], label: plainMatch[1], type: "default" },
      rest: text.slice(plainMatch[0].length).trim(),
    };
  }

  return null;
}

function parseEdgeTarget(rest: string) {
  // Longer/undirected connectors have distinct Mermaid semantics and need a
  // read-only preview until the graph model can represent them.
  const textLink = rest.match(/^(--|==|-\.)\s+(.+?)\s+(-->|==>|\.->)\s*/);
  const link = textLink ?? rest.match(/^(-->|==>|-\.->)\s*(?:\|([^|]+)\|)?\s*/);
  if (!link) return null;
  const edgeType: MermaidEdgeType = link[1].startsWith("=") ? "thick"
    : link[1].startsWith("-.") ? "dotted" : "arrow";
  const target = extractNode(rest.slice(link[0].length));
  return target ? { target, edgeType, label: link[2] } : null;
}
