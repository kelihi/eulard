import { z } from "zod";
import type { Annotation } from "@/types/annotations";
import { parseAnnotations, serializeAnnotation, stylesFromCode } from "./annotations";
import { mermaidToGraph } from "./mermaid-to-graph";

interface SidecarInputs {
  code: string;
  positions: string | null;
  styleOverrides: string | null;
}

// Only retire a column when *every* entry can be represented in this version
// of the annotation format. Unknown keys, ambiguous edges or malformed JSON
// leave that column available to the legacy renderer.
const positionSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const color = z.string().min(1).regex(/^[^\s"=]+$/).optional();
const typography = {
  fontColor: color,
  fontFamily: z.string().min(1).regex(/^[^"\r\n\t]+$/).optional(),
  fontSize: z.number().positive().finite().optional(),
};
const nodeStyle = z.object({ ...typography, backgroundColor: color, borderColor: color }).strict();
const edgeStyle = z.object({ ...typography, lineColor: color, lineThickness: z.number().positive().finite().optional() }).strict();
const diagramStyles = z.object({
  globalNode: nodeStyle.optional(),
  globalEdge: edgeStyle.optional(),
  nodes: z.record(nodeStyle).optional(),
  edges: z.record(edgeStyle).optional(),
}).strict();

function readColumn<T>(value: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.parse(JSON.parse(value, (key, entry) => {
      if (key === "__proto__") throw new Error("Unsupported key");
      return entry;
    }));
  } catch {
    return undefined;
  }
}

function missing<T extends object>(legacy: T, current?: T): T | undefined {
  const entries = Object.entries(legacy).filter(([key]) => !current || !Object.hasOwn(current, key));
  return entries.length ? Object.fromEntries(entries) as T : undefined;
}

export function migrateSidecarDraft({ code, positions, styleOverrides }: SidecarInputs) {
  const result = { code, clearPositions: false, clearStyles: false };
  if (positions === null && styleOverrides === null) return result;
  const graph = mermaidToGraph(code);
  if (!graph) return result;

  const ids = new Set(graph.nodes.map(node => node.id));
  const { annotations, malformed } = parseAnnotations(code);
  // A malformed directive might already contain a newer but unreadable value.
  if (malformed.length) return result;
  const additions: Annotation[] = [];
  if (positions !== null) {
    const map = readColumn(positions, z.record(z.unknown()));
    if (map) {
      const positioned = new Set(annotations.flatMap(a => a.kind === "node" && a.position ? [a.id] : []));
      result.clearPositions = true;
      for (const [id, value] of Object.entries(map)) {
        const position = positionSchema.safeParse(value);
        if (!ids.has(id) || !position.success) {
          result.clearPositions = false;
        } else if (!positioned.has(id)) {
          additions.push({ kind: "node", id, position: position.data });
        }
      }
    }
  }

  const legacy = styleOverrides === null ? undefined : readColumn(styleOverrides, diagramStyles);
  if (legacy && Object.keys(legacy.nodes ?? {}).every(id => ids.has(id))) {
    const current = stylesFromCode(code);
    const edgeAnnotations: Annotation[] = [];
    const validEdges = Object.entries(legacy.edges ?? {}).every(([key, legacyStyle]) => {
      const edge = graph.edges.find(e => e.id === key || `${e.source}->${e.target}` === key);
      if (!edge || graph.edges.filter(e => e.source === edge.source && e.target === edge.target).length !== 1) return false;
      const style = missing(legacyStyle, current.edges?.[`${edge.source}->${edge.target}`]);
      if (style) edgeAnnotations.push({ kind: "edge", source: edge.source, target: edge.target, style });
      return true;
    });
    if (validEdges) {
      additions.push(...edgeAnnotations);
      for (const [id, legacyStyle] of Object.entries(legacy.nodes ?? {})) {
        const style = missing(legacyStyle, current.nodes?.[id]);
        if (style) additions.push({ kind: "node", id, style });
      }
      for (const scope of ["node", "edge"] as const) {
        const key = scope === "node" ? "globalNode" : "globalEdge";
        const style = missing(legacy[key] ?? {}, current[key]);
        if (!style) continue;
        const directive = { kind: "defaults", scope, style } as const;
        const header = `%%@ defaults ${scope}`;
        const line = new RegExp(`^([ \\t]*%%@[ \\t]+defaults[ \\t]+${scope}\\b[^\\r\\n]*)`, "m");
        if (line.test(result.code)) {
          const fields = serializeAnnotation(directive).slice(header.length);
          result.code = result.code.replace(line, match => match + fields);
        } else {
          additions.push(directive);
        }
      }
      result.clearStyles = true;
    }
  }

  if (additions.length) {
    const newline = code.includes("\r\n") ? "\r\n" : "\n";
    if (!result.code.endsWith("\n")) result.code += newline;
    result.code += additions.map(a => "    " + serializeAnnotation(a)).join(newline);
  }
  return result;
}

export function migrateSidecarToCode(input: SidecarInputs): string {
  return migrateSidecarDraft(input).code;
}
