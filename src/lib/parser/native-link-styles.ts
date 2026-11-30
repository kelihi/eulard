import type { EdgeStyleOverride, FlowchartGraph } from "@/types/graph";

export function isLineColor(value: string): boolean {
  return /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|[a-z]+|(?:rgb|hsl)a?\([\d.%+\-,/\s]+\))$/i.test(value);
}

// Only paint literals and finite, nonnegative pixel widths enter canvas styles.
// Other Mermaid declarations stay in the original source for the preview.
type NativePaint = { normal: EdgeStyleOverride; important: EdgeStyleOverride };

function nativeLineStyle(declarations: string): NativePaint {
  const paint: NativePaint = { normal: {}, important: {} };
  for (const part of declarations.split(/,(?=\s*[a-z-]+\s*:)/i)) {
    const declaration = part.trim().replace(/\s*!\s*important$/i, "");
    const style = declaration === part.trim() ? paint.normal : paint.important;
    const color = /^stroke\s*:\s*(.+)$/i.exec(declaration)?.[1].trim().replace(/\\,/g, ",");
    if (color && isLineColor(color)) {
      style.lineColor = color;
    }
    const width = /^stroke-width\s*:\s*(\d+(?:\.\d+)?|\.\d+)(?:px)?$/i.exec(declaration);
    if (width && Number.isFinite(Number(width[1]))) style.lineThickness = Number(width[1]);
  }
  return paint;
}

export function nativeLinkStyles(graph: FlowchartGraph): Map<string, EdgeStyleOverride> {
  const perEdge = new Map<string, NativePaint>();
  let defaults: NativePaint | undefined;
  const order = graph.linkStyleEdgeOrder ?? graph.edges.map((edge) => edge.id);
  for (const line of graph.passthrough ?? []) {
    const directive = /^\s*linkStyle\s+(default|\d+(?:\s*,\s*\d+)*)\s+(?:interpolate\s+[\w-]+\s+)?(.+?)\s*;?\s*$/.exec(line);
    if (!directive || /^interpolate\s+[\w-]+$/.test(directive[2])) continue;
    const style = nativeLineStyle(directive[2]);
    // Mermaid replaces earlier declarations for the same selector, then
    // layers the last per-link declaration over the last default declaration.
    if (directive[1] === "default") {
      defaults = style;
    } else {
      for (const index of directive[1].split(",")) {
        const id = order[Number(index)];
        if (id !== undefined) perEdge.set(id, style);
      }
    }
  }
  const styles = new Map<string, EdgeStyleOverride>();
  for (const edge of graph.edges) {
    const own = perEdge.get(edge.id);
    styles.set(edge.id, { ...defaults?.normal, ...own?.normal, ...defaults?.important, ...own?.important });
  }
  return styles;
}
