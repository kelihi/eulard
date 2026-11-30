import { describe, expect, it } from "vitest";
import { mermaidToGraph } from "./mermaid-to-graph";
import { graphToMermaid } from "./graph-to-mermaid";
import { graphToReactFlow } from "./graph-to-reactflow";
import { writeCanvasGeometry } from "./reactflow-to-graph";
import { migrateSidecarToCode } from "./migrate-sidecar";

describe("canvas editing", () => {
  it("preserves every segment, each label and disconnected nodes", () => {
    const code = "flowchart LR\nOrder --> Review{Review} ==>|yes| Ship\nDraft";
    const graph = mermaidToGraph(code)!;
    const reloaded = mermaidToGraph(graphToMermaid(graph))!;
    expect(reloaded.nodes.map((n) => n.id).sort()).toEqual(["Draft", "Order", "Review", "Ship"]);
    expect(reloaded.nodes.find((n) => n.id === "Review")?.type).toBe("decision");
    expect(reloaded.edges).toEqual([
      { id: "e0", source: "Order", target: "Review", type: "arrow" },
      { id: "e1", source: "Review", target: "Ship", type: "thick", label: "yes" },
    ]);
  });

  it.each([
    "A --> B & C",
    "A --> B:::",
    "A --> B; C --> D",
    "class A active; X --> Y",
    "A --- B",
    "subgraph Group\nA --> B",
    "subgraph Group\nA --> B\nend\nGroup --> C",
    "subgraph Group\nA\nend\nsubgraph Nested\nA\nend",
    "subgraph Outer\nsubgraph Outer\nA\nend\nend",
  ])("refuses an incomplete or ambiguous graph: %s", (body) => {
    expect(mermaidToGraph("flowchart LR\n" + body)).toBeNull();
  });

  it("preserves authored text, styles and both levels of group offsets when moving or resizing", () => {
    const code = [
      "graph LR", "  subgraph order[Order Tracking]", "    subgraph review",
      "      A --> B --> Ship", "    end", "  end", "  %% original comment",
      "  %%@ node A pos=200,300 size=90x60 fill=#fd0 custom=hello",
      "  %%@ node B pos=400,300", "  %%@ node Ship pos=600,300",
    ].join("\r\n");
    const nodes = graphToReactFlow(mermaidToGraph(code)!).nodes;
    expect(nodes.slice(0, 2).map((n) => n.id)).toEqual(["order", "review"]);
    expect(nodes.find((n) => n.id === "review")?.parentId).toBe("order");
    const group = nodes[0];
    group.position = { x: group.position.x + 150, y: group.position.y - 70 };
    const member = nodes.find((n) => n.id === "A")!;
    expect(member.parentId).toBe("review");
    member.position = { x: member.position.x + 10, y: member.position.y };
    member.width = 160;
    const resized = new Set(["A"]);
    const next = writeCanvasGeometry(code, nodes, resized);
    expect(next.split("  %%@")[0]).toBe(code.split("  %%@")[0]);
    expect(next).toContain("  %%@ node A pos=360,230 size=160x60 fill=#fd0 custom=hello");
    expect(next).toContain("  %%@ node Ship pos=750,230");
    expect(next).not.toContain("%%@ node order");
    expect((next.match(/%%@ node A /g) ?? []).length).toBe(1);
    expect(writeCanvasGeometry(next, graphToReactFlow(mermaidToGraph(next)!).nodes, resized)).toBe(next);
  });

  it("retains unknown annotation fields, orphan annotations and directive-prefixed IDs", () => {
    const code = "flowchart TB\nclassDefining --> B\n%%@ node classDefining fill=red future=42\n%%@ edge classDefining->B custom=true\n%%@ node Dormant pos=0,0";
    const graph = mermaidToGraph(code)!;
    expect(graph.edges).toHaveLength(1);
    const result = graphToMermaid(graph);
    expect(result).toContain("%%@ node classDefining future=42");
    expect(result).toContain("%%@ edge classDefining->B custom=true");
    expect(result).toContain("%%@ node Dormant pos=0,0");
    expect(graphToMermaid(mermaidToGraph(result)!)).toBe(result);
  });

  it("updates the intended line of a mixed-ending document without touching adjacent edges", () => {
    const code = "flowchart LR\r\n  %%@ node A pos=10,20\n  A --> B\r\n  C";
    const nodes = graphToReactFlow(mermaidToGraph(code)!).nodes;
    nodes.find((n) => n.id === "A")!.position = { x: 50, y: 40 };
    expect(writeCanvasGeometry(code, nodes, new Set())).toContain(code.replace("10,20", "50,40"));
  });

  it("preserves class membership on nodes inside an edge chain", () => {
    const code = "flowchart LR\n  A --> B[End]:::urgent --> Ship\n  classDef urgent fill:red";
    const graph = mermaidToGraph(code)!;
    expect(graph.edges).toHaveLength(2);
    expect(graphToMermaid(graph)).toContain("class B urgent");
  });

  it("keeps a group editable and movable after its last child is deleted", () => {
    const graph = mermaidToGraph("flowchart TB\nsubgraph Department\nOnly\nend\nOutside")!;
    const original = graphToReactFlow(graph).nodes.find((node) => node.id === "Department")!;
    graph.subgraphs[0].position = original.position;
    graph.nodes = graph.nodes.filter((node) => node.id !== "Only");
    const code = graphToMermaid(graph);
    const nodes = graphToReactFlow(mermaidToGraph(code)!).nodes;
    const group = nodes.find((n) => n.id === "Department")!;
    expect(group.data.empty).toBe(true);
    expect(group.position).toEqual(original.position);
    group.position = { x: 80, y: 120 };
    const edited = writeCanvasGeometry(code, nodes, new Set());
    const reloaded = graphToReactFlow(mermaidToGraph(edited)!).nodes;
    expect(reloaded.find((n) => n.id === "Department")?.position).toEqual(group.position);
  });

  it("maps historical numeric edge styles to their original source line after a chain", () => {
    const code = "flowchart LR\nA --> B --> C\nD --> E";
    const migrated = migrateSidecarToCode({
      code, positions: null, styleOverrides: JSON.stringify({ edges: { e1: { lineColor: "red" } } }),
    });
    expect(migrated).toContain("%%@ edge D->E color=red");
    expect(migrated).not.toContain("%%@ edge B->C");
  });

  it("migrates legacy data once and preserves newer authored values and source", () => {
    const code = "graph LR\n  Order --> Review --> Ship\n  %%@ node Order pos=0,0\n  %%@ defaults node fill=red";
    const sidecars = {
      positions: JSON.stringify({ Order: { x: 99, y: 99 }, Ship: { x: 12, y: 42 } }),
      styleOverrides: JSON.stringify({ globalNode: { backgroundColor: "blue", fontSize: 18 } }),
    };
    const migrated = migrateSidecarToCode({ code, ...sidecars });
    expect(migrated.startsWith(code)).toBe(true);
    expect(migrated).toContain("%%@ node Ship pos=12,42");
    expect(mermaidToGraph(migrated)?.globalNodeStyle).toEqual({ backgroundColor: "red", fontSize: 18 });
    expect(migrateSidecarToCode({ code: migrated, ...sidecars })).toBe(migrated);
  });
});
