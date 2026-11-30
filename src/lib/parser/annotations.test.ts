import { describe, it, expect } from "vitest";
import { parseAnnotations, serializeAnnotation, stylesFromCode, upsertDefaultsAnnotation } from "./annotations";

describe("parseAnnotations — happy path", () => {
  it("parses a node directive with pos and size", () => {
    const code = `flowchart TB
    A[Start]
    %%@ node A pos=120,40 size=180x60 fill=#e0f2fe stroke=#0ea5e9
    A --> B`;
    const result = parseAnnotations(code);
    expect(result.malformed).toEqual([]);
    expect(result.annotations).toHaveLength(1);
    expect(result.annotations[0]).toEqual({
      kind: "node",
      id: "A",
      position: { x: 120, y: 40 },
      size: { width: 180, height: 60 },
      style: { backgroundColor: "#e0f2fe", borderColor: "#0ea5e9" },
    });
  });

  it("parses edge directive with color and width", () => {
    const code = `flowchart TB
    A --> B
    %%@ edge A->B color=#10b981 width=3`;
    const result = parseAnnotations(code);
    expect(result.annotations).toEqual([
      {
        kind: "edge",
        source: "A",
        target: "B",
        style: { lineColor: "#10b981", lineThickness: 3 },
      },
    ]);
  });

  it("parses defaults directive", () => {
    const code = `flowchart TB
    %%@ defaults node font="Times New Roman" size=14`;
    const result = parseAnnotations(code);
    expect(result.annotations).toEqual([
      {
        kind: "defaults",
        scope: "node",
        style: { fontFamily: "Times New Roman", fontSize: 14 },
      },
    ]);
  });

  it("returns empty annotations array when code has none", () => {
    const code = `flowchart TB
    A[Start] --> B[End]`;
    expect(parseAnnotations(code).annotations).toEqual([]);
  });
});

describe("parseAnnotations — error handling", () => {
  it.each([
    ["pos", "12"], ["size", "200"],
    ["pos", ",4"], ["size", "200x"],
    ["pos", "1,2,3"], ["size", "2x3x4"],
    ["pos", "Infinity,1"], ["size", "1x1e999"],
    ["pos", "1, "], ["size", "badx4"],
  ])("reports malformed node geometry %s=%s and continues parsing", (key, value) => {
    const raw = `    %%@ node A ${key}="${value}" fill=#abc`;
    const code = ["flowchart TB", raw, "%%@ node B pos=-2.5,0 size=10.5x20 fill=#abc"].join("\n");
    expect(parseAnnotations(code)).toEqual({
      malformed: [{ lineNumber: 2, raw, reason: `invalid ${key} "${value}"` }],
      annotations: [{
        kind: "node", id: "B", position: { x: -2.5, y: 0 },
        size: { width: 10.5, height: 20 }, style: { backgroundColor: "#abc" },
      }],
    });
  });

  it("records malformed lines without throwing", () => {
    const code = `flowchart TB
    A[Start]
    %%@ node
    %%@ edge A->`;
    const result = parseAnnotations(code);
    expect(result.annotations).toEqual([]);
    expect(result.malformed).toHaveLength(2);
    expect(result.malformed[0].lineNumber).toBe(3);
  });

  it("preserves unknown keys as extra", () => {
    const code = `%%@ node A weight=99 priority=high`;
    const [ann] = parseAnnotations(code).annotations;
    expect(ann.kind === "node" && ann.extra).toEqual({
      weight: "99",
      priority: "high",
    });
  });

  it("ignores `%%` non-directive comments", () => {
    const code = `flowchart TB
    %% just a comment
    A[Start]`;
    expect(parseAnnotations(code).annotations).toEqual([]);
  });

  it("supports quoted values with spaces", () => {
    const code = `%%@ node A font="Helvetica Neue"`;
    const [ann] = parseAnnotations(code).annotations;
    expect(ann.kind === "node" && ann.style?.fontFamily).toBe("Helvetica Neue");
  });
});


describe("serializeAnnotation — round trip", () => {
  it("serializes a node annotation back to its source form", () => {
    const ann = {
      kind: "node" as const,
      id: "A",
      position: { x: 120, y: 40 },
      size: { width: 180, height: 60 },
      style: { backgroundColor: "#e0f2fe", borderColor: "#0ea5e9" },
    };
    const line = serializeAnnotation(ann);
    expect(line).toBe(
      "%%@ node A pos=120,40 size=180x60 fill=#e0f2fe stroke=#0ea5e9"
    );
  });

  it("serializes an edge annotation", () => {
    const ann = {
      kind: "edge" as const,
      source: "A",
      target: "B",
      style: { lineColor: "#10b981", lineThickness: 3 },
    };
    expect(serializeAnnotation(ann)).toBe(
      "%%@ edge A->B color=#10b981 width=3"
    );
  });

  it("re-parses serialized output identically (round trip)", () => {
    const code = `flowchart TB
    A[Start]
    %%@ node A pos=120,40 size=180x60 fill=#e0f2fe
    A --> B
    %%@ edge A->B color=#10b981 width=3`;
    const parsed = parseAnnotations(code).annotations;
    const reSerialized = parsed.map(serializeAnnotation).join("\n");
    const reParsed = parseAnnotations(reSerialized).annotations;
    expect(reParsed).toEqual(parsed);
  });

  it("quotes values that contain spaces", () => {
    const ann = {
      kind: "node" as const,
      id: "A",
      style: { fontFamily: "Helvetica Neue" },
    };
    expect(serializeAnnotation(ann)).toBe(`%%@ node A font="Helvetica Neue"`);
  });

  it("preserves extra keys", () => {
    const ann = {
      kind: "node" as const,
      id: "A",
      extra: { weight: "99" },
    };
    expect(serializeAnnotation(ann)).toBe("%%@ node A weight=99");
  });

  it.each([
    '%%@ node Dept pos=20,30 fill="rgb(1, 2, 3)" future=42',
    '%%@ edge A->B color="rgb(1, 2, 3)"',
    '%%@ defaults node stroke="rgb(1, 2, 3)"',
  ])("keeps a quoted color valid on round trip: %s", (directive) => {
    const original = parseAnnotations(directive);
    expect(original.malformed).toEqual([]);
    expect(parseAnnotations(serializeAnnotation(original.annotations[0]))).toEqual(original);
  });
});

describe("editing defaults in authored Mermaid", () => {
  it.each(["\n", "\r\n"])("leaves frontmatter and the original diagram intact (%j)", (newline) => {
    const source = ["---", "title: |", "  %%@ defaults node fill=yellow", "---", "sequenceDiagram", "    A->>B: Hi"].join(newline);
    const edited = upsertDefaultsAnnotation(source, "node", { backgroundColor: "blue" });
    expect(edited).toBe(source + newline + "    %%@ defaults node fill=blue");
    expect(stylesFromCode(edited).globalNode).toEqual({ backgroundColor: "blue" });
    expect(upsertDefaultsAnnotation(edited, "node", {})).toBe(source);
    expect(stylesFromCode(source).globalNode).toBeUndefined();
  });

  it("edits the winning field and resets every copy without changing unrelated text", () => {
    const source = "flowchart LR\r\nA --> B\n  %%@ defaults node  fill=red   keep=\"fill=green in text\"\r\n" +
      "\t%%@ defaults edge lineWidth=2\n  %%@ defaults node\tfill=blue   size=014  \r\n%% note\n";
    const edit = upsertDefaultsAnnotation(source, "node", { backgroundColor: "purple", fontSize: 14 });
    expect(edit).toBe(source.replace("fill=blue", "fill=purple"));
    const partial = upsertDefaultsAnnotation(edit, "node", { fontSize: 14 });
    expect(partial).toBe(source.replace("  fill=red", "").replace("\tfill=blue", ""));
    const reset = upsertDefaultsAnnotation(partial, "node", {});
    expect(reset).toContain('  %%@ defaults node   keep="fill=green in text"\r\n');
    expect(reset).not.toContain("size=014");
    expect(stylesFromCode(reset).globalEdge).toEqual({ lineThickness: 2 });
    expect(stylesFromCode(reset).globalNode).toEqual({});
    expect(upsertDefaultsAnnotation(reset, "node", {})).toBe(reset);
  });

  it("adds and clears repeated edge defaults independently of node styles", () => {
    const source = "graph TB\nA --> B\n%%@ defaults node fill=red\n";
    const repeated = source + "%%@ defaults edge lineWidth=1\n%%@ defaults edge lineWidth=3\n";
    const edit = upsertDefaultsAnnotation(repeated, "edge", { lineColor: "rgb(1, 2, 3)", lineThickness: 4 });
    expect(stylesFromCode(edit).globalEdge).toEqual({ lineColor: "rgb(1, 2, 3)", lineThickness: 4 });
    expect(upsertDefaultsAnnotation(edit, "edge", {})).toBe(source);
  });

  it("sets, preserves, serializes and clears a zero line width", () => {
    const source = "flowchart LR\nA --> B";
    const hidden = upsertDefaultsAnnotation(source, "edge", { lineThickness: 0 });
    const edited = upsertDefaultsAnnotation(hidden, "edge", { lineThickness: 0, lineColor: "blue" });
    expect(stylesFromCode(edited).globalEdge).toEqual({ lineThickness: 0, lineColor: "blue" });
    expect(upsertDefaultsAnnotation(edited, "edge", {})).toBe(source);
    for (const line of ["%%@ defaults edge lineWidth=0", "%%@ edge A->B width=0"]) {
      expect(serializeAnnotation(parseAnnotations(line).annotations[0])).toBe(line);
    }
  });
});
