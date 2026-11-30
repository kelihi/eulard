import { describe, it, expect } from "vitest";
import { migrateSidecarDraft, migrateSidecarToCode } from "./migrate-sidecar";
import { stylesFromCode } from "./annotations";

describe("migrateSidecarToCode", () => {
  it("returns code unchanged when sidecars are empty", () => {
    const code = `flowchart TB
    A --> B`;
    expect(migrateSidecarToCode({ code, positions: null, styleOverrides: null })).toBe(code);
  });

  it("bakes positions JSON into %%@ annotations", () => {
    const code = `flowchart TB
    A --> B`;
    const out = migrateSidecarToCode({
      code,
      positions: JSON.stringify({ A: { x: 10, y: 20 }, B: { x: 30, y: 40 } }),
      styleOverrides: null,
    });
    expect(out).toContain("%%@ node A pos=10,20");
    expect(out).toContain("%%@ node B pos=30,40");
  });

  it("bakes per-node style overrides into annotations", () => {
    const code = `flowchart TB
    A --> B`;
    const out = migrateSidecarToCode({
      code,
      positions: null,
      styleOverrides: JSON.stringify({
        nodes: { A: { backgroundColor: "#fee", fontColor: "#333" } },
      }),
    });
    expect(out).toContain("%%@ node A fill=#fee color=#333");
  });

  it("bakes global defaults into a defaults directive", () => {
    const code = `flowchart TB
    A --> B`;
    const out = migrateSidecarToCode({
      code,
      positions: null,
      styleOverrides: JSON.stringify({
        globalNode: { fontFamily: "Arial", fontSize: 14 },
        globalEdge: { lineColor: "#888" },
      }),
    });
    expect(out).toContain("%%@ defaults node font=Arial size=14");
    expect(out).toContain("%%@ defaults edge lineColor=#888");
  });

  it("is idempotent — re-running on already-migrated code is a no-op", () => {
    const code = `flowchart TB
    A --> B`;
    const once = migrateSidecarToCode({
      code,
      positions: JSON.stringify({ A: { x: 10, y: 20 } }),
      styleOverrides: null,
    });
    const twice = migrateSidecarToCode({ code: once, positions: JSON.stringify({ A: { x: 10, y: 20 } }), styleOverrides: null });
    expect(twice).toBe(once);
  });

  it("retains source and newer explicit values while importing only missing properties", () => {
    const source = "flowchart LR\r\n  A[Start] --> B[End]:::urgent\r\n  classDef urgent fill:red\r\n";
    const code = source + "  %%@ node A pos=0,0 fill=#00f\r\n  %%@ defaults node fill=#fff future=keep";
    const sidecars = {
      positions: JSON.stringify({ A: { x: 10, y: 20 } }),
      styleOverrides: JSON.stringify({
        nodes: { A: { backgroundColor: "#f00", borderColor: "#444" } },
        globalNode: { backgroundColor: "#000", fontSize: 18 },
        edges: { e0: { lineThickness: 4 } },
      }),
    };
    const result = migrateSidecarDraft({ code, ...sidecars });
    expect(result.clearPositions && result.clearStyles).toBe(true);
    expect(result.code.startsWith(code)).toBe(true);
    expect(result.code).not.toContain("pos=10,20");
    expect(stylesFromCode(result.code)).toEqual({
      globalNode: { backgroundColor: "#fff", fontSize: 18 },
      nodes: { A: { backgroundColor: "#00f", borderColor: "#444" } },
      edges: { "A->B": { lineThickness: 4 } },
    });
    expect(migrateSidecarDraft({ code: result.code, ...sidecars })).toEqual(result);
  });

  it.each([
    '{"globalNode":{"newSetting":true}}',
    '{"nodes":{"deleted":{"fontSize":12}}}',
    '{"edges":{"e0":{"lineThickness":2}}}',
    '{"globalNode":{"fontFamily":"broken\\nline"}}',
    'invalid',
  ])("keeps unreadable or ambiguous styles independently of safe positions", styleOverrides => {
    const code = "flowchart TB\n  A --> B\n  A --> B";
    const result = migrateSidecarDraft({ code, styleOverrides, positions: '{"B":{"x":6,"y":7}}' });
    expect(result).toEqual({ code: code + "\n    %%@ node B pos=6,7", clearStyles: false, clearPositions: true });
  });

  it("keeps unresolved positions and migrates safe styles independently", () => {
    const code = "flowchart TB\n  A --> B";
    const result = migrateSidecarDraft({ code, styleOverrides: '{"nodes":{"A":{"fontSize":20}}}', positions: '{"C":{"x":6,"y":7}}' });
    expect(result).toEqual({ code: code + "\n    %%@ node A fontSize=20", clearStyles: true, clearPositions: false });
  });

  it("recovers existing nodes' positions even when another entry cannot be retired", () => {
    const code = "flowchart LR\nA --> B";
    const sidecars = { styleOverrides: null, positions: '{"A":{"x":20,"y":10},"absent":{"x":90,"y":4},"B":null}' };
    const result = migrateSidecarDraft({ code, ...sidecars });
    expect(result).toEqual({ code: code + "\n    %%@ node A pos=20,10", clearStyles: false, clearPositions: false });
    expect(migrateSidecarDraft({ code: result.code, ...sidecars })).toEqual(result);
  });
});
