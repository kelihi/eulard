import { mermaidToGraph } from "./mermaid-to-graph";
import { parseAnnotations, serializeAnnotation, stylesFromCode } from "./annotations";
import type { Annotation } from "@/types/annotations";
import type { DiagramStyles } from "@/types/graph";

interface SidecarInputs {
  code: string;
  positions: string | null;
  styleOverrides: string | null;
}

function parseSidecar<T>(json: string | null): T | null {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

function missingStyle<T extends object>(legacy?: T, current?: T): T | undefined {
  const missing = Object.entries(legacy ?? {}).filter(([key]) => !(key in (current ?? {})));
  return missing.length ? Object.fromEntries(missing) as T : undefined;
}

export function migrateSidecarToCode({ code, positions, styleOverrides }: SidecarInputs): string {
  if (!positions && !styleOverrides) return code;
  const graph = mermaidToGraph(code);
  if (!graph) return code;

  const coords = parseSidecar<Record<string, { x: number; y: number }>>(positions);
  const legacy = parseSidecar<DiagramStyles>(styleOverrides);
  const current = stylesFromCode(code);
  const { annotations } = parseAnnotations(code);
  const positioned = new Set(annotations.flatMap((ann) =>
    ann.kind === "node" && ann.position ? [ann.id] : []
  ));
  const additions: Annotation[] = [];
  for (const { id } of graph.nodes) {
    const point = coords?.[id];
    const position = point && Number.isFinite(point.x) && Number.isFinite(point.y) && !positioned.has(id)
      ? point : undefined;
    const style = missingStyle(legacy?.nodes?.[id], current.nodes?.[id]);
    if (position || style) additions.push({ kind: "node", id, position, style });
  }
  for (const { id, source, target } of graph.edges) {
    const edgeKey = `${source}->${target}`;
    const style = missingStyle(legacy?.edges?.[edgeKey] ?? legacy?.edges?.[id], current.edges?.[edgeKey]);
    if (style) additions.push({ kind: "edge", source, target, style });
  }
  const nodeDefaults = missingStyle(legacy?.globalNode, current.globalNode);
  if (nodeDefaults) additions.push({ kind: "defaults", scope: "node", style: nodeDefaults });
  const edgeDefaults = missingStyle(legacy?.globalEdge, current.globalEdge);
  if (edgeDefaults) additions.push({ kind: "defaults", scope: "edge", style: edgeDefaults });

  if (!additions.length) return code;
  const newline = code.includes("\r\n") ? "\r\n" : "\n";
  return code + newline + additions.map((ann) => `    ${serializeAnnotation(ann)}`).join(newline);
}
