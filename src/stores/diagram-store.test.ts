import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramState } from "@/types/diagram";
import { backUpDrafts, bindEditorAccount, getLocalDraft, useDiagramStore } from "./diagram-store";

function diagram(id: string, code = "flowchart LR\n    A --> B"): DiagramState {
  return {
    id, code, title: id, revision: "r1", permission: "owner",
    positions: null, styleOverrides: null, folderId: null, createdAt: "", updatedAt: "",
  };
}

const store = useDiagramStore.getState;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  sessionStorage.clear();
  bindEditorAccount("writer");
  useDiagramStore.setState(useDiagramStore.getInitialState(), true);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("editor saves", () => {
  it("refuses ambiguous endpoint overrides while styling a unique edge on the same diagram", async () => {
    const code = [
      "flowchart LR", "A -->|first| B", "A -->|second| B", "B --> C",
      "linkStyle 1 stroke:purple", "%%@ edge A->B color=green",
    ].join("\n");
    fetchMock.mockResolvedValueOnce(Response.json(diagram("parallel", code)));
    await store().loadDiagram("parallel");
    store().setEdgeStyle("A->B", { lineColor: "red" });
    store().setEdgeStyle("A->B", {});
    expect(store().diagram?.code).toBe(code);
    expect(store().isDirty).toBe(false);
    store().setEdgeStyle("B->C", { lineColor: "blue" });
    expect(store().diagram?.code).toContain("%%@ edge B->C color=blue");
    expect(store().diagram?.code).toContain("%%@ edge A->B color=green");
    expect(store().diagram?.code).toContain("linkStyle 1 stroke:purple");
  });
  it("updates and clears only the qualified parallel connection", async () => {
    const code = ["flowchart LR", "A --> B", "A --> B", "%%@ edge A->B#0 color=red", "%%@ edge A->B#1 color=blue"].join("\n");
    fetchMock.mockResolvedValueOnce(Response.json(diagram("qualified", code)));
    await store().loadDiagram("qualified");
    store().setEdgeStyle("A->B#1", { fontSize: 16 });
    expect(store().getCodeStyles().edges).toEqual({ "A->B#0": { lineColor: "red" }, "A->B#1": { fontSize: 16 } });
    store().setEdgeStyle("A->B#1", {});
    expect(store().getCodeStyles().edges).toEqual({ "A->B#0": { lineColor: "red" } });
  });
  it("keeps edits made during a slow save and writes them using the returned revision", async () => {
    const first = diagram("slow");
    let finish!: (response: Response) => void;
    fetchMock.mockResolvedValueOnce(Response.json(first))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ ...first, revision: "r3" }))
      .mockResolvedValueOnce(Response.json([]));
    await store().loadDiagram(first.id);
    store().setTitle("First edit");
    const saving = store().saveDiagram();
    store().setCode("flowchart LR\nB --> C");
    finish(Response.json({ ...first, revision: "r2" }));
    await saving;

    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(writes.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { title: "First edit", code: first.code, baseRevision: "r1" },
      { title: "First edit", code: "flowchart LR\nB --> C", baseRevision: "r2" },
    ]);
    expect(store().isDirty).toBe(false);
    expect(store().diagram?.revision).toBe("r3");
  });

  it("retains a conflicted draft when switching between two diagrams", async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === "PUT") return new Response(null, { status: 409 });
      return Response.json(diagram(String(url).split("/").at(-1)!));
    });
    await store().loadDiagram("a");
    store().setCode("my draft");
    await store().saveDiagram();
    expect(store().isDirty).toBe(true);
    expect(store().saveError).toContain("Changed elsewhere");

    await store().loadDiagram("b");
    await vi.advanceTimersByTimeAsync(1500);
    store().undo();
    expect(store().diagram).toEqual(diagram("b"));
    await store().loadDiagram("a");
    expect(store().diagram?.code).toBe("my draft");
    expect(store().isDirty).toBe(true);
    expect(store().saveError).toContain("Changed elsewhere");
  });

  it("does not autosave on opening a diagram with legacy positions", async () => {
    const data = { ...diagram("legacy"), positions: JSON.stringify({ A: { x: 10, y: 20 } }) };
    fetchMock.mockResolvedValueOnce(Response.json(data));
    await store().loadDiagram(data.id);
    expect(store().diagram?.code).toContain("pos=10,20");
    await vi.advanceTimersByTimeAsync(1500);
    expect(store().isDirty).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    store().setTitle("Edited legacy diagram");
    fetchMock.mockResolvedValueOnce(Response.json({ ...data, positions: null, revision: "r2" }))
      .mockResolvedValueOnce(Response.json([]));
    await store().saveDiagram();
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body).toMatchObject({ baseRevision: "r1", positions: null });
    expect(body.code).toContain("pos=10,20");
    expect(body).not.toHaveProperty("styleOverrides");
  });

  it("recovers unpublished text only for the account that wrote it", async () => {
    const data = diagram("shared");
    fetchMock.mockResolvedValue(Response.json(data));
    await store().loadDiagram(data.id);
    store().setCode("private draft");
    backUpDrafts();
    bindEditorAccount(null);
    bindEditorAccount("writer");
    expect(getLocalDraft(data.id, "writer")?.diagram.code).toBe("private draft");
    // An unavailable server does not prevent downloading the writer's draft.
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(store().loadDiagram(data.id)).rejects.toThrow("404");
    expect(getLocalDraft(data.id, "writer")?.diagram.code).toBe("private draft");
    bindEditorAccount("different-reader");
    expect(getLocalDraft(data.id, "different-reader")).toBeUndefined();
    expect(getLocalDraft(data.id, "writer")).toBeUndefined();
  });
});
