const ns = "http://www.w3.org/2000/svg";

function svgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
) {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

/** Use the mounted diagram's actual routes, shape bounds and label line breaks.
 * Screen rectangles must be mapped back through React Flow's pan and zoom. */
export function canvasSvg(root: HTMLElement): SVGSVGElement {
  const viewport = root.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport || !viewport.querySelector("[data-export-node-label], [data-export-group]")) {
    throw new Error("Wait for the canvas to render before exporting.");
  }
  const origin = viewport.getBoundingClientRect();
  const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a;
  const svg = svgElement("svg");
  const markers = new Map<string, string>();
  const defs = svgElement("defs");
  for (const original of root.querySelectorAll<SVGMarkerElement>("marker.react-flow__arrowhead")) {
    const marker = original.cloneNode(true) as SVGMarkerElement;
    marker.id = `arrowhead-${markers.size}`;
    const symbol = original.querySelector("polyline");
    const copy = marker.querySelector("polyline");
    if (symbol && copy) {
      const css = getComputedStyle(symbol);
      copy.style.fill = css.fill;
      copy.style.stroke = css.stroke;
    }
    markers.set(original.id, marker.id);
    defs.append(marker);
  }
  svg.append(defs);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function bounds(rect: DOMRect) {
    const x = (rect.left - origin.left) / zoom;
    const y = (rect.top - origin.top) / zoom;
    const width = rect.width / zoom;
    const height = rect.height / zoom;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
    return { x, y, width, height };
  }

  function roundedBox(element: HTMLElement) {
    const box = bounds(element.getBoundingClientRect());
    const css = getComputedStyle(element);
    const radius = css.borderTopLeftRadius;
    const percent = radius.endsWith("%");
    const pxRadius = Math.min(parseFloat(radius), box.width / 2, box.height / 2);
    const rx = percent ? box.width * parseFloat(radius) / 100 : pxRadius;
    const ry = percent ? box.height * parseFloat(radius) / 100 : pxRadius;
    const border = parseFloat(css.borderTopWidth);
    const attrs = { fill: css.backgroundColor, stroke: css.borderTopColor };
    const draw = (inset: number, stroke: number) => svg.append(svgElement("rect", {
      ...attrs, x: box.x + inset, y: box.y + inset,
      width: Math.max(0, box.width - 2 * inset), height: Math.max(0, box.height - 2 * inset),
      rx, ry, "stroke-width": stroke,
      ...(css.borderTopStyle === "dashed" ? { "stroke-dasharray": `${3 * stroke} ${2 * stroke}` } : {}),
    }));
    if (css.borderTopStyle === "double") {
      draw(border / 6, border / 3);
      draw(border * 5 / 6, border / 3);
    } else {
      draw(border / 2, border);
    }
  }

  function label(element: HTMLElement) {
    const text = element.firstChild;
    if (!(text instanceof Text)) return;
    const css = getComputedStyle(element);
    const range = document.createRange();
    // Locate each rendered line, including soft wrapping inside long labels.
    let start = 0;
    while (start < text.length) {
      if (text.data[start] === "\n") { start++; continue; }
      const newline = text.data.indexOf("\n", start);
      let high = newline < 0 ? text.length : newline;
      let low = start + 1;
      range.setStart(text, start);
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        range.setEnd(text, mid);
        if (range.getClientRects().length <= 1) low = mid;
        else high = mid - 1;
      }
      range.setEnd(text, low);
      const box = bounds(range.getBoundingClientRect());
      const line = svgElement("text", {
        x: box.x + box.width / 2, y: box.y + box.height / 2,
        "text-anchor": "middle", "dominant-baseline": "central",
        "font-family": css.fontFamily + ", sans-serif", "font-size": css.fontSize,
        "font-style": css.fontStyle, "font-weight": css.fontWeight, fill: css.color,
      });
      line.textContent = text.substringData(start, low - start);
      svg.append(line);
      start = low;
    }
  }

  // Draw outer and nested groups beneath their routes and child shapes.
  for (const group of viewport.querySelectorAll<HTMLElement>("[data-export-group]")) {
    roundedBox(group);
    const title = group.querySelector<HTMLElement>("[data-export-group-label]");
    if (title) label(title);
  }
  for (const path of viewport.querySelectorAll<SVGPathElement>(".react-flow__edge-path")) {
    bounds(path.getBoundingClientRect());
    const css = getComputedStyle(path);
    const markerId = path.getAttribute("marker-end")?.match(/^url\(['"]?#(.+?)['"]?\)$/)?.[1];
    const marker = markerId && markers.get(markerId);
    svg.append(svgElement("path", {
      d: path.getAttribute("d") ?? "", fill: "none",
      stroke: path.dataset.exportStroke || css.stroke,
      "stroke-width": path.dataset.exportWidth || css.strokeWidth,
      "stroke-dasharray": css.strokeDasharray,
      ...(marker ? { "marker-end": `url(#${marker})` } : {}),
    }));
  }
  for (const node of viewport.querySelectorAll<HTMLElement>(".react-flow__node")) {
    if (node.querySelector("[data-export-group]")) continue;
    const name = node.querySelector<HTMLElement>("[data-export-node-label]");
    if (!name?.parentElement) throw new Error("Finish editing the node label before exporting.");
    // React Flow paints the outer wrapper as well as the inner custom shape.
    // Its bounds are also where the edge handles meet the node.
    roundedBox(node);
    const polygon = node.querySelector("polygon");
    if (polygon?.ownerSVGElement) {
      const shape = polygon.ownerSVGElement;
      const shapeSvg = svgElement("svg", {
        ...bounds(shape.getBoundingClientRect()),
        viewBox: shape.getAttribute("viewBox")!, preserveAspectRatio: "none",
      });
      const css = getComputedStyle(polygon);
      shapeSvg.append(svgElement("polygon", {
        points: polygon.getAttribute("points")!, fill: css.fill, stroke: css.stroke,
        "stroke-width": css.strokeWidth, "vector-effect": "non-scaling-stroke",
      }));
      svg.append(shapeSvg);
    } else {
      roundedBox(name.parentElement);
    }
    label(name);
  }
  for (const edgeLabel of viewport.querySelectorAll<HTMLElement>("[data-export-edge-label]")) {
    roundedBox(edgeLabel);
    label(edgeLabel);
  }
  const width = Math.ceil(right - left + 32), height = Math.ceil(bottom - top + 32);
  svg.setAttribute("viewBox", [left - 16, top - 16, width, height].join(" "));
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  return svg;
}
