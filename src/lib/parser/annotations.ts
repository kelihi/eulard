import type {
  Annotation,
  NodeAnnotation,
  EdgeAnnotation,
  DefaultsAnnotation,
  AnnotationParseResult,
} from "@/types/annotations";
import type {
  NodeStyleOverride,
  EdgeStyleOverride,
  DiagramStyles,
  GraphEdge,
} from "@/types/graph";

const DIRECTIVE_RE = /^\s*%%@\s+(.+?)\s*$/;

export function edgeAnnotationKey(source: string, target: string, ordinal?: number): string {
  return ordinal === undefined ? `${source}->${target}` : `${source}->${target}#${ordinal}`;
}

export function parseEdgeAnnotationKey(key: string) {
  const parts = key.split("->");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return;
  const [source, endpoint] = parts;
  const match = /^([^#]+)(?:#(\d+))?$/.exec(endpoint);
  if (!match) return;
  const target = match[1];
  if (match[2] === undefined) return { source, target };
  const ordinal = Number(match[2]);
  if (Number.isSafeInteger(ordinal)) return { source, target, ordinal };
}

export function edgesByEndpoint(edges: GraphEdge[]) {
  const pairs = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const key = edgeAnnotationKey(edge.source, edge.target);
    const pair = pairs.get(key);
    if (pair) pair.push(edge);
    else pairs.set(key, [edge]);
  }
  return pairs;
}

export function resolveEdgeAnnotation(
  pairs: Map<string, GraphEdge[]>,
  { source, target, ordinal }: Pick<EdgeAnnotation, "source" | "target" | "ordinal">,
) {
  const pair = pairs.get(edgeAnnotationKey(source, target));
  if (ordinal !== undefined) return pair?.[ordinal];
  return pair?.length === 1 ? pair[0] : undefined;
}

// Mermaid frontmatter can contain directive-looking text in YAML block scalars.
function diagramStartLine(lines: string[]): number {
  const first = lines.findIndex(line => line.trim() !== "");
  if (first < 0 || lines[first].trim() !== "---") return 0;
  const end = lines.findIndex((line, i) => i > first && line.trimEnd() === "---");
  return end === -1 ? lines.length : end + 1;
}

export function parseAnnotations(code: string): AnnotationParseResult {
  const annotations: Annotation[] = [];
  const malformed: AnnotationParseResult["malformed"] = [];
  const lines = code.split("\n");

  const start = diagramStartLine(lines);
  lines.forEach((line, idx) => {
    if (idx < start) return;
    const m = line.match(DIRECTIVE_RE);
    if (!m) return;
    const body = m[1];
    try {
      annotations.push(parseDirectiveBody(body));
    } catch (err) {
      malformed.push({
        lineNumber: idx + 1,
        raw: line,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  });

  return { annotations, malformed };
}

function parseDirectiveBody(body: string): Annotation {
  const tokens = tokenize(body);
  if (tokens.length === 0) throw new Error("empty directive");

  const kind = tokens[0];
  switch (kind) {
    case "node": {
      if (tokens.length < 2) throw new Error("node directive needs id");
      const id = tokens[1];
      const attrs = tokensToAttrs(tokens.slice(2));
      return buildNodeAnnotation(id, attrs);
    }
    case "edge": {
      if (tokens.length < 2) throw new Error("edge directive needs source->target");
      const selector = parseEdgeAnnotationKey(tokens[1]);
      if (!selector) throw new Error("edge id must be source->target or source->target#ordinal");
      const attrs = tokensToAttrs(tokens.slice(2));
      return buildEdgeAnnotation(selector, attrs);
    }
    case "defaults": {
      if (tokens.length < 2 || (tokens[1] !== "node" && tokens[1] !== "edge"))
        throw new Error("defaults directive needs scope (node|edge)");
      const scope = tokens[1] as "node" | "edge";
      const attrs = tokensToAttrs(tokens.slice(2));
      return buildDefaultsAnnotation(scope, attrs);
    }
    default:
      throw new Error(`unknown directive kind "${kind}"`);
  }
}

/** Split body into tokens, respecting `"quoted strings"`. */
function tokenize(body: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < body.length) {
    while (i < body.length && (body[i] === " " || body[i] === "\t")) i++;
    if (i >= body.length) break;
    if (body[i] === '"') {
      const end = body.indexOf('"', i + 1);
      if (end === -1) throw new Error("unterminated quoted value");
      tokens.push(body.slice(i + 1, end));
      i = end + 1;
    } else {
      let buf = "";
      while (i < body.length && body[i] !== " " && body[i] !== "\t") {
        if (body[i] === '"') {
          const end = body.indexOf('"', i + 1);
          if (end === -1) throw new Error("unterminated quoted value");
          buf += body.slice(i + 1, end);
          i = end + 1;
        } else {
          buf += body[i];
          i++;
        }
      }
      tokens.push(buf);
    }
  }
  return tokens;
}

function tokensToAttrs(tokens: string[]): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const t of tokens) {
    const eq = t.indexOf("=");
    if (eq === -1) throw new Error(`token "${t}" is not key=value`);
    attrs[t.slice(0, eq)] = t.slice(eq + 1);
  }
  return attrs;
}

function parseGeometryPair(key: "pos" | "size", value: string): [number, number] {
  const parts = value.split(key === "pos" ? "," : "x");
  const [first, second] = parts.map(part => part.trim() === "" ? NaN : Number(part));
  if (parts.length !== 2 || !Number.isFinite(first) || !Number.isFinite(second)) {
    throw new Error(`invalid ${key} "${value}"`);
  }
  return [first, second];
}

function buildNodeAnnotation(id: string, attrs: Record<string, string>): NodeAnnotation {
  const ann: NodeAnnotation = { kind: "node", id };
  const extra: Record<string, string> = {};

  for (const [key, value] of Object.entries(attrs)) {
    switch (key) {
      case "pos": {
        const [x, y] = parseGeometryPair(key, value);
        ann.position = { x, y };
        break;
      }
      case "size": {
        const [width, height] = parseGeometryPair(key, value);
        ann.size = { width, height };
        break;
      }
      case "shape":
        ann.shape = value;
        break;
      case "fill":
        ann.style = { ...ann.style, backgroundColor: value };
        break;
      case "stroke":
        ann.style = { ...ann.style, borderColor: value };
        break;
      case "color":
        ann.style = { ...ann.style, fontColor: value };
        break;
      case "font":
        ann.style = { ...ann.style, fontFamily: value };
        break;
      case "fontSize":
        ann.style = { ...ann.style, fontSize: Number(value) };
        break;
      default:
        extra[key] = value;
    }
  }

  if (Object.keys(extra).length > 0) ann.extra = extra;
  return ann;
}

function buildEdgeAnnotation(
  selector: Pick<EdgeAnnotation, "source" | "target" | "ordinal">,
  attrs: Record<string, string>
): EdgeAnnotation {
  const ann: EdgeAnnotation = { kind: "edge", ...selector };
  const extra: Record<string, string> = {};

  for (const [key, value] of Object.entries(attrs)) {
    switch (key) {
      case "color":
        ann.style = { ...ann.style, lineColor: value };
        break;
      case "width":
        ann.style = { ...ann.style, lineThickness: Number(value) };
        break;
      case "font":
        ann.style = { ...ann.style, fontFamily: value };
        break;
      case "fontSize":
        ann.style = { ...ann.style, fontSize: Number(value) };
        break;
      case "fontColor":
        ann.style = { ...ann.style, fontColor: value };
        break;
      default:
        extra[key] = value;
    }
  }

  if (Object.keys(extra).length > 0) ann.extra = extra;
  return ann;
}

function buildDefaultsAnnotation(
  scope: "node" | "edge",
  attrs: Record<string, string>
): DefaultsAnnotation {
  const style: NodeStyleOverride & EdgeStyleOverride = {};
  const extra: Record<string, string> = {};

  for (const [key, value] of Object.entries(attrs)) {
    switch (key) {
      case "font":
        style.fontFamily = value;
        break;
      case "size":
        style.fontSize = Number(value);
        break;
      case "color":
        style.fontColor = value;
        break;
      case "fill":
        if (scope === "node") (style as NodeStyleOverride).backgroundColor = value;
        else extra[key] = value;
        break;
      case "stroke":
        if (scope === "node") (style as NodeStyleOverride).borderColor = value;
        else extra[key] = value;
        break;
      case "lineColor":
        if (scope === "edge") (style as EdgeStyleOverride).lineColor = value;
        else extra[key] = value;
        break;
      case "lineWidth":
        if (scope === "edge") (style as EdgeStyleOverride).lineThickness = Number(value);
        else extra[key] = value;
        break;
      default:
        extra[key] = value;
    }
  }

  const ann: DefaultsAnnotation = { kind: "defaults", scope, style };
  if (Object.keys(extra).length > 0) ann.extra = extra;
  return ann;
}

export function serializeAnnotation(ann: Annotation): string {
  switch (ann.kind) {
    case "node":
      return serializeNodeAnnotation(ann);
    case "edge":
      return serializeEdgeAnnotation(ann);
    case "defaults":
      return serializeDefaultsAnnotation(ann);
  }
}

function serializeNodeAnnotation(ann: NodeAnnotation): string {
  const parts: string[] = ["%%@", "node", ann.id];
  if (ann.position) parts.push(`pos=${ann.position.x},${ann.position.y}`);
  if (ann.size) parts.push(`size=${ann.size.width}x${ann.size.height}`);
  if (ann.shape) parts.push(`shape=${quoteIfNeeded(ann.shape)}`);
  if (ann.style?.backgroundColor) parts.push(`fill=${quoteIfNeeded(ann.style.backgroundColor)}`);
  if (ann.style?.borderColor) parts.push(`stroke=${quoteIfNeeded(ann.style.borderColor)}`);
  if (ann.style?.fontColor) parts.push(`color=${quoteIfNeeded(ann.style.fontColor)}`);
  if (ann.style?.fontFamily) parts.push(`font=${quoteIfNeeded(ann.style.fontFamily)}`);
  if (ann.style?.fontSize) parts.push(`fontSize=${ann.style.fontSize}`);
  for (const [k, v] of Object.entries(ann.extra ?? {})) parts.push(`${k}=${quoteIfNeeded(v)}`);
  return parts.join(" ");
}

function serializeEdgeAnnotation(ann: EdgeAnnotation): string {
  const parts: string[] = ["%%@", "edge", edgeAnnotationKey(ann.source, ann.target, ann.ordinal)];
  if (ann.style?.lineColor) parts.push(`color=${quoteIfNeeded(ann.style.lineColor)}`);
  if (Number.isFinite(ann.style?.lineThickness)) parts.push(`width=${ann.style!.lineThickness}`);
  if (ann.style?.fontFamily) parts.push(`font=${quoteIfNeeded(ann.style.fontFamily)}`);
  if (Number.isFinite(ann.style?.fontSize)) parts.push(`fontSize=${ann.style!.fontSize}`);
  if (ann.style?.fontColor) parts.push(`fontColor=${quoteIfNeeded(ann.style.fontColor)}`);
  for (const [k, v] of Object.entries(ann.extra ?? {})) parts.push(`${k}=${quoteIfNeeded(v)}`);
  return parts.join(" ");
}

function defaultsFields(scope: DefaultsAnnotation["scope"], style: NodeStyleOverride & EdgeStyleOverride) {
  const fields: Record<string, string | number | undefined> = {
    font: style.fontFamily, size: style.fontSize, color: style.fontColor,
  };
  if (scope === "node") {
    fields.fill = style.backgroundColor;
    fields.stroke = style.borderColor;
  } else {
    fields.lineColor = style.lineColor;
    fields.lineWidth = style.lineThickness;
  }
  return fields;
}

function serializeDefaultsAnnotation(ann: DefaultsAnnotation): string {
  const parts = ["%%@", "defaults", ann.scope];
  for (const [key, value] of Object.entries(defaultsFields(ann.scope, ann.style))) {
    if (hasFieldValue(value)) parts.push(`${key}=${quoteIfNeeded(String(value))}`);
  }
  for (const [k, v] of Object.entries(ann.extra ?? {})) parts.push(`${k}=${quoteIfNeeded(v)}`);
  return parts.join(" ");
}

function hasFieldValue(value: string | number | undefined): boolean {
  return typeof value === "number" ? Number.isFinite(value) : !!value;
}

/** Edit the effective value of each field, retaining the surrounding authored source. */
export function upsertDefaultsAnnotation(code: string, scope: DefaultsAnnotation["scope"], style: DefaultsAnnotation["style"]): string {
  const lines = code.split(/(?<=\n)/);
  const start = diagramStartLine(lines);
  if (start === lines.length) return code;
  const desired = defaultsFields(scope, style);
  const seen = new Set<string>();

  // The last occurrence wins. Removing a field must remove its shadowed values too.
  for (let i = lines.length - 1; i >= start; i--) {
    if (!lines[i].trimStart().startsWith("%%@")) continue;
    const ann = parseAnnotations(lines[i]).annotations[0];
    if (ann?.kind !== "defaults" || ann.scope !== scope) continue;
    const current = defaultsFields(scope, ann.style);
    const updated = lines[i].replace(/([ \t]+)((?:[^ \t\r\n"]+|"[^"\r\n]*")+)/g, (raw, space, token: string) => {
      const key = token.replaceAll('"', "").split("=", 1)[0];
      if (!token.includes("=") || !Object.hasOwn(desired, key)) return raw;
      const value = desired[key];
      if (!hasFieldValue(value)) return "";
      if (seen.has(key) || current[key] === value) return raw;
      return space + key + "=" + quoteIfNeeded(String(value));
    });
    for (const key of Object.keys(current)) {
      if (current[key] !== undefined) seen.add(key);
    }
    if (updated !== lines[i] && /^\s*%%@\s+defaults\s+(?:node|edge)\s*$/.test(updated)) {
      if (i > 0 && !lines[i].endsWith("\n")) lines[i - 1] = lines[i - 1].replace(/\r?\n$/, "");
      lines[i] = "";
    } else {
      lines[i] = updated;
    }
  }

  const additions = Object.entries(desired)
    .filter(([key, value]) => hasFieldValue(value) && !seen.has(key))
    .map(([key, value]) => `${key}=${quoteIfNeeded(String(value))}`);
  const result = lines.join("");
  if (!additions.length) return result;
  // Append in the diagram body without assuming a header type, line number or line ending.
  const newline = code.match(/\r?\n/)?.[0] ?? "\n";
  const directive = `    %%@ defaults ${scope} ${additions.join(" ")}`;
  if (!result) return directive;
  return result.endsWith("\n") ? result + directive + newline : result + newline + directive;
}

function quoteIfNeeded(value: string): string {
  return /\s/.test(value) ? `"${value}"` : value;
}

/**
 * Build a DiagramStyles view by parsing only the `%%@` annotations in `code`.
 * Mirrors the annotation-layering logic from `stylesFromCodeAndSidecar` in
 * mermaid-preview, but without the legacy sidecar input — used by the style
 * panel to read the current per-object and global styles directly from code.
 */
export function stylesFromCode(code: string, edgePairs: readonly string[] = []): DiagramStyles {
  const result: DiagramStyles = {};
  const { annotations } = parseAnnotations(code);
  const counts = new Map<string, number>();
  for (const pair of edgePairs) counts.set(pair, (counts.get(pair) ?? 0) + 1);
  for (const ann of annotations) {
    if (ann.kind === "defaults" && ann.scope === "node") {
      result.globalNode = {
        ...result.globalNode,
        ...(ann.style as NodeStyleOverride),
      };
    } else if (ann.kind === "defaults" && ann.scope === "edge") {
      result.globalEdge = {
        ...result.globalEdge,
        ...(ann.style as EdgeStyleOverride),
      };
    } else if (ann.kind === "node" && ann.style) {
      result.nodes = {
        ...result.nodes,
        [ann.id]: { ...result.nodes?.[ann.id], ...ann.style },
      };
    } else if (ann.kind === "edge" && ann.style) {
      const pair = edgeAnnotationKey(ann.source, ann.target);
      // A unique connection and its zeroth occurrence are the same object.
      // Merge its fields in directive order, before grouping them by key.
      const edgeKey = ann.ordinal === 0 && counts.get(pair) === 1
        ? pair : edgeAnnotationKey(ann.source, ann.target, ann.ordinal);
      result.edges = {
        ...result.edges,
        [edgeKey]: { ...result.edges?.[edgeKey], ...ann.style },
      };
    }
  }
  return result;
}
