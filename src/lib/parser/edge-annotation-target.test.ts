import { expect, it } from "vitest";
import { applyAddEdges, applyRemoveEdges, type GraphResult } from "../graph-operations";
import { removeEdgesSchema } from "../ai/tools";
import { parseAnnotations, stylesFromCode } from "./annotations";
import { graphToMermaid } from "./graph-to-mermaid";
import { graphToReactFlow } from "./graph-to-reactflow";
import { mermaidToGraph } from "./mermaid-to-graph";

function success(result: GraphResult) {
  if (!result.ok) throw Error(result.error);
  return result.graph;
}

const source = [
  "flowchart LR", "X --> A -->|original| B",
  '%%@ edge A->B color=teal width=4 font="Courier New" fontSize=15 fontColor=navy custom=tag',
  "linkStyle 1 stroke-dasharray:2",
].join("\n");
const added = { source: "A", target: "B", label: "added" };
const style = { lineColor: "teal", lineThickness: 4, fontFamily: "Courier New", fontSize: 15, fontColor: "navy" };

it("keeps the complete style attached through add, reorder, targeted removal and reload", () => {
  // Chat addEdges and Canvas connect both run this operation and serialize it.
  const code = graphToMermaid(success(applyAddEdges(mermaidToGraph(source)!, [added])));
  expect(stylesFromCode(code).edges).toEqual({ "A->B#0": style });
  const graph = mermaidToGraph(code)!;
  expect(graph.edges.map(edge => [edge.label, edge.style])).toEqual([
    [undefined, undefined], ["original", style], ["added", undefined],
  ]);
  const addedId = graph.edges.find(edge => edge.label === "added")!.id;
  const afterDelete = graphToMermaid({ ...graph, edges: graph.edges.filter(edge => edge.id !== addedId) });
  expect(stylesFromCode(afterDelete).edges).toEqual({ "A->B": style });
  const reversed = graphToMermaid({ ...graph, edges: [...graph.edges].reverse() });
  expect(stylesFromCode(reversed).edges).toEqual({ "A->B#1": style });
  expect(reversed).toContain('fontColor=navy custom=tag');
  const reloaded = mermaidToGraph(reversed)!;
  expect(graphToReactFlow(reloaded).edges.map(e => e.style)).toEqual([
    {}, { stroke: "teal", strokeWidth: 4, fontFamily: "Courier New", fontSize: "15px", color: "navy" }, {},
  ]);
  const remove = removeEdgesSchema.parse({ edges: [{ ...added, ordinal: 0 }] });
  const remaining = graphToMermaid(success(applyRemoveEdges(reloaded, remove.edges)));
  expect(stylesFromCode(remaining).edges).toEqual({ "A->B": style });
  expect(mermaidToGraph(remaining)!.edges[0]).toMatchObject({ label: "original", style, annotationExtra: { custom: "tag" } });
  // Canvas deletes by the selected edge ID. Removing the styled edge must
  // leave the added edge unstyled too.
  const selected = reloaded.edges.find(edge => edge.label === "original")!;
  const afterCanvasDelete = graphToMermaid({ ...reloaded, edges: reloaded.edges.filter(edge => edge.id !== selected.id) });
  expect(mermaidToGraph(afterCanvasDelete)!.edges[0]).toMatchObject({ label: "added" });
  expect(stylesFromCode(afterCanvasDelete).edges).toBeUndefined();
});

it("keeps ambiguous and out-of-range source dormant when topology changes", () => {
  const code = ["flowchart LR", "A --> B", "A --> B", "%%@ edge A->B fontColor=red",
    "%%@ edge A->B#2 color=blue", "%%@ edge A->B#1 width=0"].join("\n");
  const graph = mermaidToGraph(code)!;
  expect(graph.edges.map(e => e.style)).toEqual([undefined, { lineThickness: 0 }]);
  const withThird = graphToMermaid(success(applyAddEdges(graph, [added])));
  expect(withThird).toContain("%% %%@ edge A->B#2 color=blue");
  expect(mermaidToGraph(withThird)!.edges[2].style).toBeUndefined();
  const single = graphToMermaid({ ...graph, edges: graph.edges.slice(1) });
  expect(single).toContain("%% %%@ edge A->B fontColor=red");
  expect(mermaidToGraph(single)!.edges[0].style).toEqual({ lineThickness: 0 });
  expect(graphToMermaid(mermaidToGraph(single)!)).toBe(single);
  expect(parseAnnotations("%%@ edge A->B#-1 color=red").malformed).toHaveLength(1);
});
