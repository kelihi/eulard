import mermaid from "mermaid";
import { getMermaidInitConfig } from "@/lib/mermaid-theme";
import { describe, expect, it } from "vitest";
import { applyStylesToSvg, previewEdgeTopology, stylesFromCodeAndSidecar } from "./mermaid-preview";

it.each([true, false])("joins Mermaid paths and labels to parsed edges with htmlLabels=%s", async (htmlLabels) => {
  // Supply only the SVG measurement missing in jsdom. Mermaid itself parses,
  // lays out and renders this graph, including all path and label identities.
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true, value: () => ({ x: 0, y: 0, width: 80, height: 20 }),
  });
  Object.defineProperty(SVGElement.prototype, "getComputedTextLength", {
    configurable: true, value() { return (this.textContent?.length ?? 0) * 8; },
  });
  try {
    mermaid.initialize({ ...getMermaidInitConfig(), theme: "default" });
    const source = [
      "---", "config:", `  htmlLabels: ${htmlLabels}`, "---",
      "flowchart LR", "A ~~~ B", "A named@-->|named edge| B", "A -->|another edge| B",
      "C --> D", "C --> D", "X_Y --> Z", "X --> Y_Z", "Only --> One",
      "One --> Tail_Node", "One --> 駅", "linkStyle 7 stroke-width:0px",
      "%%@ edge A->B color=ambiguous", "%%@ edge A->B#0 color=absent",
      "%%@ edge A->B#1 color=orange fontColor=green fontSize=18 font=Georgia", "%%@ edge A->B#2 color=teal",
      "%%@ edge C->D#1 color=purple", "%%@ edge X_Y->Z color=collision",
      "%%@ edge X->Y_Z#0 color=collision", "%%@ edge Only->One color=brown",
      "%%@ edge One_Tail->Node color=missing", "%%@ edge A->B#3 color=outside",
      "%%@ edge One->駅 color=blue",
    ].join("\n");
    const { svg: markup, diagramType } = await mermaid.render("edge-identity", source);
    const svg = new DOMParser().parseFromString(markup, "image/svg+xml").querySelector("svg")!;
    const edges = await previewEdgeTopology(mermaid, source, diagramType);

    expect(edges.filter(e => e.start === "A" && e.end === "B").map(e => e.id))
      .toEqual(["L_A_B_0", "named", "L_A_B_3"]);
    expect(edges.filter(e => e.id === "L_X_Y_Z_0")).toHaveLength(2);
    // Some renderers omit invisible paths or collapse duplicate IDs. Neither
    // changes source ordinals or makes an ambiguous annotation safe to apply.
    svg.querySelector("path[id='L_A_B_0']")?.remove();
    applyStylesToSvg(svg, stylesFromCodeAndSidecar(source, null), edges);
    const rules = svg.querySelector("style[data-eulard-styles]")!.textContent!;
    const styledIds = (property: string) => rules.split("\n")
      .filter(rule => rule.includes(property))
      .flatMap(rule => Array.from(svg.querySelectorAll(rule.split("{")[0]), el =>
        el.id || el.closest("[data-id]")?.getAttribute("data-id")));
    expect(styledIds("stroke: orange")).toEqual(["named"]);
    const label = svg.querySelector('.edgeLabel [data-id="named"]')!;
    expect(label.querySelector(htmlLabels ? "span" : "text tspan")).toBeTruthy();
    const nextRender = svg.cloneNode(true) as SVGSVGElement;
    nextRender.removeAttribute("data-eulard-style-scope");
    for (const property of ["color: green", "font-size: 18px", "font-family: Georgia"]) {
      expect([...new Set(styledIds(property))]).toEqual(["named"]);
      const rule = rules.split("\n").find(rule => rule.includes(property))!;
      expect(nextRender.querySelector(rule.split("{")[0])).toBeNull();
    }
    expect(styledIds("stroke: teal")).toEqual(["L_A_B_3"]);
    expect(styledIds("stroke: purple")).toEqual(["L_C_D_2"]);
    expect(styledIds("stroke: brown")).toEqual(["L_Only_One_0"]);
    expect(styledIds("stroke: blue")).toEqual(["L_One_駅_0"]);
    expect(rules).not.toMatch(/ambiguous|absent|collision|missing|outside/);
    const nativeZero = svg.querySelector("path[id='L_Only_One_0']")!;
    expect(nativeZero.hasAttribute("marker-end")).toBe(true);
    expect(nativeZero.hasAttribute("data-eulard-no-markers")).toBe(true);
    // A renderer that duplicated a path cannot safely receive an override,
    // even when the ID occurs only once in FlowDB.
    nativeZero.after(nativeZero.cloneNode(true));
    applyStylesToSvg(svg, stylesFromCodeAndSidecar(source, null), edges);
    expect(svg.querySelector("style[data-eulard-styles]")!.textContent).not.toContain("brown");
  } finally {
    Reflect.deleteProperty(SVGElement.prototype, "getBBox");
    Reflect.deleteProperty(SVGElement.prototype, "getComputedTextLength");
  }
});

it("leaves non-flowchart diagrams alone when given flowchart edge annotations", async () => {
  const source = "sequenceDiagram\nAlice->>Bob: hello";
  const parsed = await mermaid.parse(source);
  expect(parsed && await previewEdgeTopology(mermaid, source, parsed.diagramType)).toEqual([]);
});

it("expands the exported viewBox around styled native labels and restores it on reset", async () => {
  const root = document.createElement("div");
  root.dataset.exportPreview = "source";
  root.innerHTML = '<svg viewBox="-10 -10 100 80"><g class="edgeLabel"><text>wide label</text></g></svg>';
  document.body.append(root);
  const svg = root.querySelector("svg")!;
  Object.defineProperty(svg, "getBBox", { value: () => ({ x: -35, y: -15, width: 180, height: 60 }) });
  Object.defineProperty(svg, "viewBox", { get() {
    const [x, y, width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    return { baseVal: { x, y, width, height } };
  } });
  try {
    applyStylesToSvg(svg, { globalEdge: { fontSize: 40 } });
    const box = svg.viewBox.baseVal;
    expect(box.x).toBeLessThanOrEqual(-35);
    expect(box.y).toBeLessThanOrEqual(-15);
    expect(box.x + box.width).toBeGreaterThanOrEqual(145);
    expect(box.y + box.height).toBeGreaterThanOrEqual(70);
    const { exportAsSvg } = await import("@/lib/export");
    const clone = new DOMParser().parseFromString(await exportAsSvg("source"), "image/svg+xml").documentElement;
    expect(clone.getAttribute("viewBox")).toBe(svg.getAttribute("viewBox"));
    expect(clone.getAttribute("width")).toBe(String(Math.ceil(box.width)));
    applyStylesToSvg(svg, {});
    expect(svg.getAttribute("viewBox")).toBe("-10 -10 100 80");
  } finally {
    root.remove();
  }
});

it("targets only missing native properties with preview defaults", () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = `<path id="L_A_B_0" class="flowchart-link" />
    <path id="L_A_B_2" class="flowchart-link" style="stroke:purple;stroke-width:5px" />
    <path class="flowchart-link" style="stroke-width:4px" />
    <marker><path stroke="purple" fill="purple"/></marker>`;
  applyStylesToSvg(svg, { globalEdge: { lineColor: " red ", lineThickness: 2 } });
  const rules = svg.querySelector("style")!.textContent!;
  expect(rules).toContain("stroke: red !important");
  const matching = (property: string) => {
    const selector = rules.split("\n").find((line) => line.startsWith("[") && line.includes(`{ ${property}: `))!.split("{")[0];
    return Array.from(svg.querySelectorAll(selector), (path) => path.id);
  };
  expect(matching("stroke")).toEqual(["L_A_B_0", ""]);
  expect(matching("stroke-width")).toEqual(["L_A_B_0"]);
  expect(svg.querySelector("marker path")!.matches("marker path:not([stroke])")).toBe(false);
});

describe("stylesFromCodeAndSidecar", () => {
  it("preserves legacy width when a unique link's code only overrides color", () => {
    const edges = [{ start: "A", end: "B", id: "express" }];
    const source = "flowchart LR\nA express@--> B\n%%@ edge A->B#0 color=teal";
    const sidecar = JSON.stringify({ edges: { "A->B": { lineThickness: 0, lineColor: "red" } } });
    const styles = stylesFromCodeAndSidecar(source, sidecar, edges);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = '<path class="flowchart-link" id="express" marker-end="url(#point)"/>';
    applyStylesToSvg(svg, styles, edges);
    expect(svg.querySelector("path")!.hasAttribute("data-eulard-no-markers")).toBe(true);
    expect(styles.edges?.["A->B"]).toEqual({ lineThickness: 0, lineColor: "teal" });
  });

  it("applies unique-edge aliases in source order before resolving the visible width and markers", () => {
    const edges = [{ start: "A", end: "B", id: "express" }];
    const source = ["flowchart LR", "A express@--> B", "%%@ edge A->B#0 width=2 color=teal",
      "%%@ edge A->B width=4 fontColor=navy", "%%@ edge A->B#0 width=0"].join("\n");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = '<path class="flowchart-link" id="express" marker-end="url(#point)"/>';
    const styles = stylesFromCodeAndSidecar(source, null, edges);
    applyStylesToSvg(svg, styles, edges);
    expect(svg.querySelector("path")!.hasAttribute("data-eulard-no-markers")).toBe(true);
    expect(styles.edges).toEqual({ "A->B": { lineColor: "teal", fontColor: "navy", lineThickness: 0 } });
  });

  it("targets the path of a unique hidden link while ignoring ambiguous endpoint overrides", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = ["L_A_B_0", "L_A_B_2", "L_B_C_3", "L_B_CD_4"].map(id =>
      `<path id="${id}" class="flowchart-link"/>`).join("");
    applyStylesToSvg(svg, { edges: { "A->B": { lineColor: "red" }, "B->C": { lineThickness: 0 } } }, [
      { start: "A", end: "B", id: "L_A_B_0" }, { start: "A", end: "B", id: "L_A_B_2" },
      { start: "B", end: "C", id: "L_B_C_3" }, { start: "B", end: "CD", id: "L_B_CD_4" },
    ]);
    const rules = svg.querySelector("style")!.textContent!;
    expect(rules).not.toContain("red");
    expect(rules).toContain("stroke-width: 0px !important");
    expect(Array.from(svg.querySelectorAll(rules.split("{")[0]), path => path.id)).toEqual(["L_B_C_3"]);
  });
  it("keeps code annotations authoritative over legacy sidecar styles", () => {
    const code = `flowchart TB
    A[Start]
    %%@ defaults node fill=#e0f2fe stroke=#0ea5e9
    %%@ node A fill=#fef3c7 color=#111827`;

    const styles = stylesFromCodeAndSidecar(
      code,
      JSON.stringify({
        globalNode: {
          backgroundColor: "#fff7ed",
          borderColor: "#fb923c",
        },
        nodes: {
          A: {
            backgroundColor: "#ddd6fe",
            fontColor: "#7c3aed",
          },
        },
      })
    );

    expect(styles.globalNode).toEqual({
      backgroundColor: "#e0f2fe",
      borderColor: "#0ea5e9",
    });
    expect(styles.nodes?.A).toEqual({
      backgroundColor: "#fef3c7",
      fontColor: "#111827",
    });
  });
});

it("suppresses only the markers of links whose winning width is zero, including in the standalone export", async () => {
  const root = document.createElement("div");
  root.dataset.exportPreview = "source";
  root.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><defs><marker id="shared"><path /></marker></defs>
    <path class="flowchart-link" id="L_A_B_0" marker-start="url(#shared)" marker-end="url(#shared)" />
    <path class="flowchart-link" id="L_B_C_0" marker-end="url(#shared)" style="stroke-width:4px" />
    <path class="flowchart-link" id="L_C_D_0" marker-end="url(#shared)" style="stroke-width:0px" />
    <path class="flowchart-link" id="L_D_E_0" marker-end="url(#shared)" style="stroke-width:4px !important" /></svg>`;
  document.body.append(root);
  const svg = root.querySelector("svg")!;
  const hidden = (el: Element) => Array.from(el.querySelectorAll("[data-eulard-no-markers]"), p => p.id);
  try {
    applyStylesToSvg(svg, { globalEdge: { lineThickness: 0 } });
    expect(hidden(svg)).toEqual(["L_A_B_0", "L_C_D_0"]);
    applyStylesToSvg(svg, { globalEdge: { lineThickness: 0 }, edges: {
      "A->B": { lineThickness: 3 }, "B->C": { lineThickness: 0 }, "D->E": { lineThickness: 0 },
    } }, [
      { start: "A", end: "B", id: "L_A_B_0" }, { start: "B", end: "C", id: "L_B_C_0" },
      { start: "D", end: "E", id: "L_D_E_0" },
    ]);
    expect(hidden(svg)).toEqual(["L_B_C_0", "L_C_D_0"]);
    // jsdom does not expose SVGAnimatedRect.
    Object.defineProperty(svg, "viewBox", { value: { baseVal: { width: 120, height: 60 } } });
    const { exportAsSvg } = await import("@/lib/export");
    const exported = new DOMParser().parseFromString(await exportAsSvg("source"), "image/svg+xml").documentElement;
    expect(hidden(exported)).toEqual(hidden(svg));
    expect(exported.querySelector("style")?.textContent).toMatch(/marker-start: none.*marker-end: none/);
    applyStylesToSvg(svg, {});
    expect(hidden(svg)).toEqual(["L_C_D_0"]);
    expect(svg.querySelector("#L_B_C_0")?.getAttribute("marker-end")).toBe("url(#shared)");
  } finally {
    root.remove();
  }
});
