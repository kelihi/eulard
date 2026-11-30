import type { Node } from "@xyflow/react";
import type { NodeAnnotation } from "@/types/annotations";
import { parseAnnotations, serializeAnnotation } from "./annotations";

/** A geometry gesture edits annotations only. Keep the authored Mermaid intact. */
export function writeCanvasGeometry(code: string, nodes: Node[], resizedIds: Set<string>): string {
  const newline = code.includes("\r\n") ? "\r\n" : "\n";
  // Retain the separator of each line, including mixed CRLF and LF documents.
  const lines = code.split(/(\r?\n)/);
  const existing = new Map<string, { index: number; annotation: NodeAnnotation }>();
  lines.forEach((line, index) => {
    if (!line.trimStart().startsWith("%%@")) return;
    const annotation = parseAnnotations(line).annotations[0];
    if (annotation?.kind === "node") existing.set(annotation.id, { index, annotation });
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.type === "subgraph" && !node.data.empty) continue;
    const position = { ...node.position };
    let parentId = node.parentId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent) break;
      position.x += parent.position.x;
      position.y += parent.position.y;
      parentId = parent.parentId;
    }
    const entry = existing.get(node.id);
    const annotation: NodeAnnotation = {
      ...entry?.annotation,
      kind: "node",
      id: node.id,
      position,
    };
    if (resizedIds.has(node.id) && node.width !== undefined && node.height !== undefined) {
      annotation.size = { width: node.width, height: node.height };
    }
    const directive = serializeAnnotation(annotation);
    if (entry) {
      lines[entry.index] = lines[entry.index].replace(/\S.*$/, () => directive);
    } else {
      lines.push(newline, `    ${directive}`);
    }
  }
  return lines.join("");
}
