import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDiagramStore } from "@/stores/diagram-store";
import { StylePanel } from "./style-panel";

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useDiagramStore.setState(useDiagramStore.getInitialState(), true);
});

it("shows the selected parallel edge's native index and leaves unrelated edges editable", () => {
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  const code = "flowchart LR\nA -->|first| B\nA -->|second| B\nB -->|unique| C\n%%@ edge A->B color=green";
  useDiagramStore.setState({ diagram: {
    id: "parallel", title: "Parallel edges", code, revision: "1", permission: "owner",
    positions: null, styleOverrides: null, folderId: null, createdAt: "", updatedAt: "",
  } });
  const panel = render(<StylePanel selectedEdgeId="e1" />);
  expect(screen.getByRole("status").textContent).toContain("linkStyle 1");
  expect(screen.queryByRole("button", { name: /Edge: (first|second)/ })).toBeNull();
  expect(screen.queryByTitle("Remove style override")).toBeNull();
  expect(useDiagramStore.getState().diagram?.code).toBe(code);

  panel.rerender(<StylePanel selectedEdgeId="e2" />);
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: '+ Style edge "unique"' }));
  const edgeControls = screen.getByRole("button", { name: "Edge: unique" }).parentElement!.parentElement!;
  fireEvent.change(within(edgeControls).getAllByRole("combobox")[0], { target: { value: "4" } });
  expect(useDiagramStore.getState().diagram?.code).toContain("%%@ edge B->C width=4");
  expect(useDiagramStore.getState().diagram?.code).toContain("%%@ edge A->B color=green");
  panel.unmount();
});
