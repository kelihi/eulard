import { expect, it } from "vitest";
import mermaid from "mermaid";
import { parseMermaidSource } from "./parse-mermaid-source";

it("renders a terminated linkStyle hex color while keeping already valid Mermaid source exact", async () => {
  const source = "flowchart LR\nA --> B\nlinkStyle 0 stroke:#d946ef;\nB --> C";
  const accepted = await parseMermaidSource(mermaid, source);
  expect(await mermaid.parse(accepted)).toBeTruthy();
  const valid = source.replace("ef;", "ef ;");
  expect(await parseMermaidSource(mermaid, valid)).toBe(valid);
});
