import React from "react";
import { createPortal } from "react-dom";
import { fireEvent, render } from "@testing-library/react";
import { Position } from "@xyflow/react";
import { afterEach, expect, it, vi } from "vitest";
import { canvasSvg } from "@/lib/canvas-export";
import { graphToReactFlow } from "@/lib/parser/graph-to-reactflow";
import { mermaidToGraph } from "@/lib/parser/mermaid-to-graph";
import { customEdgeTypes } from "./custom-edges";

vi.mock("@xyflow/react", async (load) => ({
  ...await load<typeof import("@xyflow/react")>(),
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) =>
    createPortal(children, document.querySelector(".react-flow__viewport")!),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it.each([[240, 0], [0, 180], [0, -180]])("renders and exports separate parallel routes to (%i, %i)", (x, y) => {
  vi.stubGlobal("React", React);
  const root = document.createElement("div");
  root.innerHTML = '<div class="react-flow__viewport"><div data-export-group></div></div>';
  document.body.append(root);
  const viewport = root.firstElementChild!;
  const graph = mermaidToGraph([
    "flowchart TB", "A -->|first| B", "A -->|second| B",
    "%%@ defaults edge lineColor=red lineWidth=2", "linkStyle 1 stroke:purple,stroke-width:5px",
  ].join("\n"))!;
  const edges = graphToReactFlow(graph).edges;
  const onSelect = vi.fn();
  const Edge = customEdgeTypes.custom;
  const view = render(<svg>{edges.map((edge) => (
    <g key={edge.id} onClick={() => onSelect(edge.id)}>
      <Edge id={edge.id} source={edge.source} target={edge.target}
        sourceX={0} sourceY={0} targetX={x} targetY={y}
        sourcePosition={Position.Bottom} targetPosition={Position.Top}
        data={edge.data} style={edge.style} selected={edge.id === "e1"}
        animated={false} selectable={true} deletable={true} />
    </g>
  ))}</svg>, { container: viewport.appendChild(document.createElement("div")) });
  const paths = Array.from(viewport.querySelectorAll<SVGPathElement>(".react-flow__edge-path"));
  const hits = Array.from(viewport.querySelectorAll(".react-flow__edge-interaction"));
  const labels = Array.from(viewport.querySelectorAll<HTMLElement>("[data-export-edge-label]"));
  expect(paths[0].getAttribute("d")).not.toBe(paths[1].getAttribute("d"));
  expect(labels[0].parentElement!.style.transform).not.toBe(labels[1].parentElement!.style.transform);
  for (const [i, hit] of hits.entries()) {
    expect(hit.getAttribute("d")).toBe(paths[i].getAttribute("d"));
    fireEvent.click(hit);
    fireEvent.click(labels[i]);
  }
  expect(onSelect.mock.calls.flat()).toEqual(["e0", "e0", "e1", "e1"]);
  expect(paths[1].style.stroke).toBe("purple");
  expect(paths[1].style.strokeWidth).toBe("5");

  // jsdom has no layout engine. Supply just the measurements the exporter
  // requests and check the actual path geometry, paint and text it emits.
  vi.stubGlobal("DOMMatrixReadOnly", class { a = 1; });
  const range = document.createRange();
  Object.assign(range, {
    getClientRects: () => [],
    getBoundingClientRect: () => root.getBoundingClientRect(),
  });
  vi.spyOn(document, "createRange").mockReturnValue(range);
  const svg = canvasSvg(root);
  expect(Array.from(svg.querySelectorAll("path"), (p) =>
    [p.getAttribute("d"), p.getAttribute("stroke"), p.getAttribute("stroke-width")]
  )).toEqual([[paths[0].getAttribute("d"), "red", "2"], [paths[1].getAttribute("d"), "purple", "5"]]);
  expect(Array.from(svg.querySelectorAll("text"), (el) => el.textContent)).toEqual(["first", "second"]);
  view.unmount();
});
