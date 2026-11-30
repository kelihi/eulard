import { expect, it } from "vitest";
import { applyUpdateNodes } from "./graph-operations";
import { mermaidToGraph } from "./parser/mermaid-to-graph";
import { graphToMermaid } from "./parser/graph-to-mermaid";

it("keeps an existing node's position and other styling across a partial update and round trip", () => {
  const graph = mermaidToGraph("flowchart LR\nA --> B\n%%@ node A pos=10,20 fill=#abc stroke=#def")!;
  const result = applyUpdateNodes(graph, [{ id: "A", style: { fontSize: 24 } }]);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error);
  const readback = mermaidToGraph(graphToMermaid(result.graph))!;
  expect(readback.nodes[0]).toMatchObject({
    position: { x: 10, y: 20 }, style: { backgroundColor: "#abc", borderColor: "#def", fontSize: 24 },
  });
});
