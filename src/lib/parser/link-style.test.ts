import { expect, it } from "vitest";
import { applyRemoveEdges, applyRemoveNodes } from "../graph-operations";
import { graphToMermaid } from "./graph-to-mermaid";
import { mermaidToGraph } from "./mermaid-to-graph";
import { graphToReactFlow } from "./graph-to-reactflow";

const source = [
  "flowchart LR",
  "A --> B --> C",
  "C --> D",
  "A -->|retry| B",
  "  linkStyle default stroke:gray;",
  "  linkStyle 1,3 stroke:blue,stroke-width:3px;",
  "  linkStyle 0,2 interpolate basis stroke:red;",
  "  linkStyle 1 stroke:green;",
].join("\n");

it("keeps native style targets through chain expansion and individual parallel-edge deletion", () => {
  const graph = mermaidToGraph(source)!;
  expect(graphToMermaid(graph).split("  linkStyle")[1]).toBe(" default stroke:gray;\n");
  const edited = graphToMermaid({ ...graph, edges: graph.edges.slice(1) });
  expect(edited).toContain("  linkStyle 0,2 stroke:blue,stroke-width:3px;");
  expect(edited).toContain("  linkStyle 1 interpolate basis stroke:red;");
  expect(edited).toContain("  linkStyle 0 stroke:green;");
  expect(graphToMermaid(mermaidToGraph(edited)!)).toBe(edited);
});

it("drops only the deleted targets from native directives on explicit and implicit deletes", () => {
  const graph = mermaidToGraph(source)!;
  const removeLink = applyRemoveEdges(graph, [{ source: "B", target: "C" }]);
  if (!removeLink.ok) throw new Error(removeLink.error);
  const explicit = graphToMermaid(removeLink.graph);
  expect(explicit).toContain("linkStyle 2 stroke:blue,stroke-width:3px;");
  expect(explicit).not.toContain("stroke:green");
  const removeNode = applyRemoveNodes(graph, ["B"]);
  if (!removeNode.ok) throw new Error(removeNode.error);
  expect(graphToMermaid(removeNode.graph).split("\n").filter(line => line.includes("linkStyle"))).toEqual([
    "  linkStyle default stroke:gray;",
    "  linkStyle 0 interpolate basis stroke:red;",
  ]);
});

it("keeps previously ambiguous paint inactive when one parallel link survives", () => {
  const graph = mermaidToGraph("flowchart LR\nA --> B\nA -->|retry| B\n%%@ edge A->B width=7 color=red\nlinkStyle 1 stroke:purple,stroke-width:3px")!;
  const edited = graphToMermaid({ ...graph, edges: graph.edges.slice(1) });
  expect(edited).toContain("%% %%@ edge A->B width=7 color=red");
  const reloaded = mermaidToGraph(edited)!;
  expect(graphToReactFlow(reloaded).edges[0].style).toEqual({ stroke: "purple", strokeWidth: 3 });
  expect(graphToMermaid(reloaded)).toBe(edited);
});
