import { describe, expect, it } from "vitest";
import { applyStylesToSvg, stylesFromCodeAndSidecar } from "./mermaid-preview";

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
  it("targets the path of a unique hidden link while ignoring ambiguous endpoint overrides", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = ["L_A_B_0", "L_A_B_2", "L_B_C_3", "L_B_CD_4"].map(id =>
      `<path id="${id}" class="flowchart-link"/>`).join("");
    applyStylesToSvg(svg, { edges: { "A->B": { lineColor: "red" }, "B->C": { lineThickness: 0 } } });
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
    } });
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
