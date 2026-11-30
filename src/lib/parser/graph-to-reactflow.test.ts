import { describe, expect, it } from "vitest";
import { graphToReactFlow } from "./graph-to-reactflow";
import { mermaidToGraph } from "./mermaid-to-graph";
import { graphToMermaid } from "./graph-to-mermaid";
import type { FlowchartGraph } from "@/types/graph";

describe("graphToReactFlow", () => {
  it("preserves an ambiguous endpoint annotation as source and paints the indexed links independently", () => {
    const ambiguous = "  %%@ edge A->B color=red width=8";
    const graph = mermaidToGraph(["flowchart LR", "A --> B", "A --> B", ambiguous,
      "linkStyle 0 stroke:teal", "linkStyle 1 stroke:purple"].join("\n"))!;
    expect(graphToReactFlow(graph).edges.map(edge => edge.style)).toEqual([
      { stroke: "teal" }, { stroke: "purple" },
    ]);
    expect(graphToMermaid(graph).split("\n").filter(line => line.includes("%%@ edge A->B"))).toEqual([ambiguous]);
  });
  it("paints native selectors on their chain and parallel edges above annotation defaults", () => {
    const graph = mermaidToGraph([
      "flowchart LR", "A --> B --> C", "A -->|retry| B", "C --> D",
      "%%@ defaults edge lineColor=gray lineWidth=2",
      "linkStyle 1,2 interpolate basis stroke:purple,stroke-width:4.5px;",
      "linkStyle default stroke:green;",
      "linkStyle 3 stroke-width:0;",
    ].join("\n"))!;
    const { edges } = graphToReactFlow(graph);
    expect(edges.map((e) => [e.style?.stroke, e.style?.strokeWidth])).toEqual([
      ["green", 2], ["purple", 4.5], ["purple", 4.5], ["green", 0],
    ]);
    expect(edges[2].markerEnd).toMatchObject({ color: "purple" });
    expect(graph.edges[2].style).toBeUndefined();
  });

  it("ignores unsupported native paints and widths and honors later replacement declarations", () => {
    const graph = mermaidToGraph([
      "flowchart TB", "A --> B", "B --> C", "%%@ defaults edge lineColor=gray lineWidth=2",
      "linkStyle 0,1 stroke:red,stroke-width:5px", "linkStyle 0 stroke:url(#paint),stroke-width:calc(3px)",
      "linkStyle 1 stroke:rgb(10 20 30),color:red",
    ].join("\n"))!;
    expect(graphToReactFlow(graph).edges.map((e) => e.style)).toEqual([
      { stroke: "gray", strokeWidth: 2 }, { stroke: "rgb(10 20 30)", strokeWidth: 2 },
    ]);
  });

  it("respects native CSS priority per property before resolving link specificity", () => {
    const graph = mermaidToGraph([
      "flowchart LR", "A --> B --> C",
      "linkStyle default stroke-width:7px !important,stroke:teal",
      "linkStyle 0 stroke-width:2px,stroke:blue !important,stroke:gray",
      "linkStyle 1 stroke-width:4px !important",
    ].join("\n"))!;
    expect(graphToReactFlow(graph).edges.map((e) => e.style)).toEqual([
      { stroke: "blue", strokeWidth: 7 }, { stroke: "teal", strokeWidth: 4 },
    ]);
  });

  it("layers global defaults beneath per-node and per-edge styles", () => {
    const graph: FlowchartGraph = {
      diagramType: "flowchart",
      direction: "TB",
      subgraphs: [],
      globalNodeStyle: {
        backgroundColor: "#e0f2fe",
        borderColor: "#0ea5e9",
        fontColor: "#075985",
      },
      globalEdgeStyle: {
        lineColor: "#10b981",
      },
      nodes: [
        {
          id: "A",
          label: "Start",
          type: "default",
          position: { x: 0, y: 0 },
          style: { borderColor: "#f59e0b" },
        },
      ],
      edges: [
        {
          id: "e-thick",
          source: "A",
          target: "A",
          type: "thick",
        },
        {
          id: "e0",
          source: "A",
          target: "A",
          type: "arrow",
          style: { lineThickness: 5 },
        },
      ],
    };

    const { nodes, edges } = graphToReactFlow(graph);

    expect(nodes[0].data.style).toEqual({
      backgroundColor: "#e0f2fe",
      borderColor: "#f59e0b",
      fontColor: "#075985",
    });
    expect(nodes[0].style).toMatchObject({
      backgroundColor: "#e0f2fe",
      borderColor: "#f59e0b",
      color: "#075985",
    });
    expect(edges[0].style).toMatchObject({
      strokeWidth: 3,
    });
    expect(edges[1].style).toMatchObject({
      stroke: "#10b981",
      strokeWidth: 5,
    });
  });

  it("lets explicit thick-edge thickness override the default", () => {
    const graph: FlowchartGraph = {
      diagramType: "flowchart",
      direction: "TB",
      subgraphs: [],
      nodes: [
        { id: "A", label: "A", type: "default", position: { x: 0, y: 0 } },
        { id: "B", label: "B", type: "default", position: { x: 0, y: 0 } },
      ],
      edges: [
        {
          id: "e0",
          source: "A",
          target: "B",
          type: "thick",
          style: { lineThickness: 6 },
        },
      ],
    };

    const { edges } = graphToReactFlow(graph);
    expect(edges[0].style).toMatchObject({ strokeWidth: 6 });
  });
});
