import type mermaid from "mermaid";

/** Return the source accepted by the renderer, leaving the editable document intact. */
export async function parseMermaidSource(parser: Pick<typeof mermaid, "parse">, source: string) {
  try {
    await parser.parse(source);
    return source;
  } catch (error) {
    // Mermaid 11 reads a hex color adjacent to a semicolon as a character entity.
    // Whitespace before the statement terminator disambiguates a linkStyle color.
    const spaced = source.replace(
      /^([ \t]*linkStyle[ \t]+(?:default|\d+(?:[ \t]*,[ \t]*\d+)*)[ \t]+[^;\r\n]*:[ \t]*#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8}));/gim,
      "$1 ;",
    );
    if (spaced === source) throw error;
    await parser.parse(spaced);
    return spaced;
  }
}
