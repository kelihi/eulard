import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDiagramStore } from "@/stores/diagram-store";
import { StylePanel } from "./style-panel";

const source = "flowchart LR\n    A --> B";
const store = useDiagramStore.getState;

beforeEach(() => {
  vi.useFakeTimers();
  useDiagramStore.setState({
    ...useDiagramStore.getInitialState(),
    diagram: {
      id: "test", title: "Test", code: source, permission: "owner", revision: "r1",
      positions: null, styleOverrides: null, createdAt: "", updatedAt: "", folderId: null,
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("opening a unique link's controls with defaults preserves its native paint and source", () => {
  const code = source + "\n%%@ defaults edge lineColor=red lineWidth=2\nlinkStyle 0 stroke:blue,stroke-width:5px";
  useDiagramStore.setState({ diagram: { ...store().diagram!, code } });
  render(<StylePanel selectedEdgeId="e0" />);
  fireEvent.click(screen.getByRole("button", { name: "Object Overrides" }));
  fireEvent.click(screen.getByRole("button", { name: '+ Style edge "A → B"' }));
  expect(store().diagram?.code).toBe(code);
  expect(store().isDirty).toBe(false);
  expect(screen.getByTitle("Remove style override")).toBeTruthy();
});

it.each([
  { kind: "node", selection: { selectedNodeId: "A" }, add: '+ Style "A"', field: "Border" },
  { kind: "edge", selection: { selectedEdgeId: "e0" }, add: '+ Style edge "A → B"', field: "Line Color" },
])("opens a $kind override without defaults and keeps the field through typing and clearing", ({ kind, selection, add, field }) => {
  const { unmount } = render(<StylePanel {...selection} />);
  fireEvent.click(screen.getByRole("button", { name: "Object Overrides" }));
  fireEvent.click(screen.getByRole("button", { name: add }));
  expect(store().diagram?.code).toBe(source);
  expect(store().isDirty).toBe(false);

  const overrideField = () => {
    // The object section follows the global controls for the same field.
    const label = screen.getAllByText(field, { exact: true }).at(-1)!;
    return label.parentElement!.querySelector<HTMLInputElement>('input[type=text]')!;
  };
  expect(screen.getByTitle("Remove style override")).toBeTruthy();
  const input = overrideField();
  for (const value of ["r", "re", "red", "", "blue"]) {
    fireEvent.change(input, { target: { value } });
    expect(overrideField()).toBe(input);
    expect(input.value).toBe(value);
    const styles = store().getCodeStyles();
    expect(kind === "node" ? styles.nodes?.A?.borderColor : styles.edges?.["A->B"]?.lineColor)
      .toBe(value || undefined);
  }

  unmount();
  render(<StylePanel {...selection} />);
  expect(overrideField().value).toBe("blue");
  fireEvent.click(screen.getByTitle("Remove style override"));
  expect(screen.getByRole("button", { name: add })).toBeTruthy();
  expect(store().getCodeStyles()).toEqual({});
});
