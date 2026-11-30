"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useDiagramStore } from "@/stores/diagram-store";
import { getMermaidInitConfig } from "@/lib/mermaid-theme";
import type { FlowDB } from "mermaid/dist/diagrams/flowchart/flowDb.js";
import type { FlowEdge } from "mermaid/dist/diagrams/flowchart/types.js";
import type { DiagramStyles } from "@/types/graph";
import { edgeAnnotationKey, parseAnnotations, stylesFromCode } from "@/lib/parser/annotations";
import { isLineColor } from "@/lib/parser/native-link-styles";
import { parseMermaidSource } from "@/lib/parser/parse-mermaid-source";
import {
  ZoomIn,
  ZoomOut,
  Maximize,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  AlertCircle,
} from "lucide-react";

let mermaidInstance: typeof import("mermaid") | null = null;
let renderCounter = 0;
let styleScopeCounter = 0;
const originalViewBoxes = new WeakMap<SVGSVGElement, string>();

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.25;

async function getMermaid() {
  if (!mermaidInstance) {
    mermaidInstance = await import("mermaid");
    mermaidInstance.default.initialize({
      ...getMermaidInitConfig(),
      theme: "default",
    });
  }
  return mermaidInstance.default;
}

interface SubgraphSection {
  id: string;
  label: string;
  visible: boolean;
}

/** Parse subgraph blocks from mermaid code */
function parseSubgraphs(code: string): SubgraphSection[] {
  const sections: SubgraphSection[] = [];
  const regex = /^\s*subgraph\s+(\S+?)(?:\s*\[(.+?)\])?\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(code)) !== null) {
    const id = match[1];
    const label = match[2] || id;
    sections.push({ id, label, visible: true });
  }
  return sections;
}

/** Sanitize a string for safe use as a CSS property value */
function sanitizeCssValue(value: string): string {
  return value.replace(/[;{}\\<>"'()]/g, "");
}

/** Sanitize a string for safe use in a CSS selector (e.g. inside [id*="..."] ) */
function sanitizeCssSelector(value: string): string {
  return value.replace(/[\\"'\[\]{}();:]/g, "");
}

type PreviewEdge = Pick<FlowEdge, "id" | "start" | "end">;

export async function previewEdgeTopology(
  mermaid: typeof import("mermaid").default,
  source: string,
  diagramType: string,
): Promise<PreviewEdge[]> {
  if (!["flowchart", "flowchart-v2", "flowchart-elk"].includes(diagramType)) return [];
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
  if (diagram.type !== diagramType) return [];
  return (diagram.db as FlowDB).getEdges();
}

function annotationPaths(svg: SVGSVGElement, edges: PreviewEdge[]) {
  const pathsById = new Map<string, SVGPathElement | null>();
  for (const path of svg.querySelectorAll<SVGPathElement>("path.flowchart-link[id]")) {
    pathsById.set(path.id, pathsById.has(path.id) ? null : path);
  }
  const pairs = new Map<string, PreviewEdge[]>();
  const seenIds = new Set<string>();
  for (const edge of edges) {
    const pair = `${edge.start}->${edge.end}`;
    if (!pairs.has(pair)) pairs.set(pair, []);
    pairs.get(pair)!.push(edge);
    // Distinct endpoint pairs can generate the same DOM ID, even if only one
    // path is painted. A duplicate parsed or rendered ID cannot identify a link.
    if (edge.id) {
      if (seenIds.has(edge.id)) pathsById.set(edge.id, null);
      seenIds.add(edge.id);
    }
  }
  const targets = new Map<string, SVGPathElement>();
  for (const [pair, links] of pairs) {
    links.forEach(({ id }, ordinal) => {
      const path = id && pathsById.get(id);
      if (!path) return;
      targets.set(id, path);
      targets.set(`${pair}#${ordinal}`, path);
      if (links.length === 1) targets.set(pair, path);
    });
  }
  return targets;
}

/** Build CSS rules from diagram styles and inject into SVG */
export function applyStylesToSvg(svgEl: SVGSVGElement, styles: DiagramStyles, edges: PreviewEdge[] = []): void {
  // Remove any previously injected style element
  const existingStyle = svgEl.querySelector("style[data-eulard-styles]");
  if (existingStyle) existingStyle.remove();
  const originalBox = originalViewBoxes.get(svgEl);
  if (originalBox !== undefined) {
    svgEl.setAttribute("viewBox", originalBox);
    originalViewBoxes.delete(svgEl);
  }

  // Preview and Mermaid's temporary measuring SVG share a document. Scope
  // each selector independently so standalone SVG readers can use plain CSS.
  const scope = String(++styleScopeCounter);
  const scoped = (...selectors: string[]) =>
    selectors.map(selector => `[data-eulard-style-scope="${scope}"] ${selector}`).join(", ");
  const children = (parent: string, ...selectors: string[]) =>
    scoped(...selectors.map(selector => `${parent} ${selector}`));
  const rules: string[] = [];
  const paths = Array.from(svgEl.querySelectorAll<SVGPathElement>(".edgePath path, path.flowchart-link"));
  const localWidths = new Map<SVGPathElement, number>();
  const gNode = styles.globalNode;
  const gEdge = styles.globalEdge;

  // Global node styles - target Mermaid's node containers
  if (gNode) {
    const nodeRectRules: string[] = [];
    const nodeLabelRules: string[] = [];

    if (gNode.backgroundColor)
      nodeRectRules.push(`fill: ${sanitizeCssValue(gNode.backgroundColor)} !important`);
    if (gNode.borderColor)
      nodeRectRules.push(`stroke: ${sanitizeCssValue(gNode.borderColor)} !important`);
    if (nodeRectRules.length > 0) {
      rules.push(
        `${children(".node", "rect", "polygon", "circle", "ellipse", "path")} { ${nodeRectRules.join("; ")} }`
      );
    }

    if (gNode.fontFamily)
      nodeLabelRules.push(`font-family: ${sanitizeCssValue(gNode.fontFamily)} !important`);
    if (gNode.fontSize)
      nodeLabelRules.push(`font-size: ${sanitizeCssValue(String(gNode.fontSize))}px !important`);
    if (gNode.fontColor)
      nodeLabelRules.push(`color: ${sanitizeCssValue(gNode.fontColor)} !important; fill: ${sanitizeCssValue(gNode.fontColor)} !important`);
    if (nodeLabelRules.length > 0) {
      rules.push(
        `${children(".node", ".nodeLabel", ".label")} { ${nodeLabelRules.join("; ")} }`
      );
    }
  }

  // Global edge styles
  if (gEdge) {
    const edgeLabelRules: string[] = [];

    // Mermaid emits native linkStyle properties inline on the exact edge.
    // Apply each default independently so a native width can inherit color.
    for (const path of paths) {
      path.toggleAttribute("data-default-stroke", !path.style.getPropertyValue("stroke"));
      path.toggleAttribute("data-default-width", !path.style.getPropertyValue("stroke-width"));
    }
    const color = gEdge.lineColor?.trim();
    if (color && isLineColor(color)) {
      rules.push(
        `${scoped("[data-default-stroke]")} { stroke: ${color} !important }`,
        `${scoped("marker path:not([fill])", ".arrowheadPath:not([fill])")} { fill: ${color} !important }`,
        `${scoped("marker path:not([stroke])", ".arrowheadPath:not([stroke])")} { stroke: ${color} !important }`
      );
    }
    if (gEdge.lineThickness != null) {
      rules.push(`${scoped("[data-default-width]")} { stroke-width: ${sanitizeCssValue(String(gEdge.lineThickness))}px !important }`);
    }

    if (gEdge.fontFamily)
      edgeLabelRules.push(`font-family: ${sanitizeCssValue(gEdge.fontFamily)} !important`);
    if (gEdge.fontSize)
      edgeLabelRules.push(`font-size: ${sanitizeCssValue(String(gEdge.fontSize))}px !important`);
    if (gEdge.fontColor)
      edgeLabelRules.push(`color: ${sanitizeCssValue(gEdge.fontColor)} !important; fill: ${sanitizeCssValue(gEdge.fontColor)} !important`);
    if (edgeLabelRules.length > 0) {
      rules.push(
        `${scoped(".edgeLabel", ".edgeLabel .label", ".edgeLabel span", ".edgeLabel text", ".edgeLabel tspan")} { ${edgeLabelRules.join("; ")} }`
      );
    }
  }

  // Per-node overrides
  if (styles.nodes) {
    for (const [nodeId, ns] of Object.entries(styles.nodes)) {
      const safeNodeId = sanitizeCssSelector(nodeId);
      const group = `g[id*="flowchart-${safeNodeId}-"]`;
      const rectRules: string[] = [];
      const labelRules: string[] = [];

      if (ns.backgroundColor)
        rectRules.push(`fill: ${sanitizeCssValue(ns.backgroundColor)} !important`);
      if (ns.borderColor)
        rectRules.push(`stroke: ${sanitizeCssValue(ns.borderColor)} !important`);
      if (rectRules.length > 0) {
        rules.push(
          `${children(group, "rect", "polygon", "circle", "ellipse")} { ${rectRules.join("; ")} }`
        );
      }

      if (ns.fontFamily)
        labelRules.push(`font-family: ${sanitizeCssValue(ns.fontFamily)} !important`);
      if (ns.fontSize)
        labelRules.push(`font-size: ${sanitizeCssValue(String(ns.fontSize))}px !important`);
      if (ns.fontColor)
        labelRules.push(`color: ${sanitizeCssValue(ns.fontColor)} !important; fill: ${sanitizeCssValue(ns.fontColor)} !important`);
      if (labelRules.length > 0) {
        rules.push(
          `${children(group, ".nodeLabel", ".label")} { ${labelRules.join("; ")} }`
        );
      }
    }
  }

  // Per-edge overrides
  if (styles.edges && edges.length) {
    const targets = annotationPaths(svgEl, edges);
    for (const [edgeKey, es] of Object.entries(styles.edges)) {
      const path = targets.get(edgeKey);
      if (!path) continue;
      // The ID is authored Mermaid text. CSS hex escapes also preserve Unicode
      // and punctuation in IDs inside the standalone SVG's quoted selectors.
      const id = path.id.replace(/[^\w-]/gu, char => `\\${char.codePointAt(0)!.toString(16)} `);
      const pathRules: string[] = [];
      const labelRules: string[] = [];

      if (es.lineColor)
        pathRules.push(`stroke: ${sanitizeCssValue(es.lineColor)} !important`);
      if (es.lineThickness != null) {
        localWidths.set(path, es.lineThickness);
        pathRules.push(`stroke-width: ${sanitizeCssValue(String(es.lineThickness))}px !important`);
      }
      if (pathRules.length > 0) {
        rules.push(
          `${scoped(`path.flowchart-link[id="${id}"]`)} { ${pathRules.join("; ")} }`
        );
      }

      if (es.fontFamily)
        labelRules.push(`font-family: ${sanitizeCssValue(es.fontFamily)} !important`);
      if (es.fontSize)
        labelRules.push(`font-size: ${sanitizeCssValue(String(es.fontSize))}px !important`);
      if (es.fontColor)
        labelRules.push(`color: ${sanitizeCssValue(es.fontColor)} !important; fill: ${sanitizeCssValue(es.fontColor)} !important`);
      if (labelRules.length > 0) {
        rules.push(
          `${children(`.edgeLabel [data-id="${id}"]`, "span", "text", "tspan")} { ${labelRules.join("; ")} }`
        );
      }
    }
  }

  // Mermaid arrowheads can use user-space units: a zero-width stroke can still
  // paint its markers. Follow the same width cascade without editing shared defs.
  for (const path of paths) {
    const native = path.style.getPropertyValue("stroke-width");
    const local = localWidths.get(path);
    const width = local != null && !path.style.getPropertyPriority("stroke-width")
      ? local : native || gEdge?.lineThickness;
    path.toggleAttribute("data-eulard-no-markers", width != null && parseFloat(String(width)) === 0);
  }
  if (svgEl.querySelector("[data-eulard-no-markers]")) {
    rules.push(`${scoped("[data-eulard-no-markers]")} { marker-start: none !important; marker-mid: none !important; marker-end: none !important }`);
  }

  if (rules.length === 0) return;

  const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
  styleEl.setAttribute("data-eulard-styles", "true");
  svgEl.setAttribute("data-eulard-style-scope", scope);
  styleEl.textContent = rules.join("\n");
  svgEl.prepend(styleEl);

  // Mermaid sizes the viewport before Eulard applies the requested typeface.
  // Root-local geometry includes the transforms of all nested edge labels.
  const labelMetricsChanged = gEdge?.fontFamily || gEdge?.fontSize ||
    Object.values(styles.edges ?? {}).some(style => style.fontFamily || style.fontSize);
  if (labelMetricsChanged && svgEl.isConnected && svgEl.ownerDocument.defaultView && svgEl.querySelector(".edgeLabel text")) {
    const original = svgEl.getAttribute("viewBox");
    if (!original) return;
    const box = svgEl.viewBox.baseVal;
    const content = svgEl.getBBox();
    if (!content.width || !content.height) return;
    const left = Math.min(box.x, content.x);
    const top = Math.min(box.y, content.y);
    const right = Math.max(box.x + box.width, content.x + content.width);
    const bottom = Math.max(box.y + box.height, content.y + content.height);
    if (left !== box.x || top !== box.y || right !== box.x + box.width || bottom !== box.y + box.height) {
      originalViewBoxes.set(svgEl, original);
      svgEl.setAttribute("viewBox", `${left} ${top} ${right - left} ${bottom - top}`);
    }
  }
}

export function MermaidPreview() {
  const code = useDiagramStore((s) => s.diagram?.code ?? "");
  const styleOverridesJson = useDiagramStore((s) => s.diagram?.styleOverrides ?? null);
  const setError = useDiagramStore((s) => s.setError);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const { annotations, malformed: malformedAnnotations } = useMemo(() => parseAnnotations(code), [code]);
  const generationRef = useRef(0);
  const mountedEdges = useRef<PreviewEdge[] | null>(null);

  // Zoom/pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0 });
  const panOffset = useRef({ x: 0, y: 0 });

  // Section toggle state
  const [sections, setSections] = useState<SubgraphSection[]>([]);
  const [sectionPanelOpen, setSectionPanelOpen] = useState(false);

  // Parse subgraphs whenever code changes
  const parsedSections = useMemo(() => parseSubgraphs(code), [code]);

  useEffect(() => {
    setSections((prev) => {
      return parsedSections.map((s) => {
        const existing = prev.find((p) => p.id === s.id);
        return existing ? { ...s, visible: existing.visible } : s;
      });
    });
  }, [parsedSections]);

  // Apply section visibility to SVG
  useEffect(() => {
    if (!containerRef.current) return;
    const svgEl = containerRef.current.querySelector("svg");
    if (!svgEl) return;

    for (const section of sections) {
      // Mermaid renders subgraphs as <g> with class "cluster" and an id containing the subgraph id
      const groups = svgEl.querySelectorAll<SVGGElement>("g.cluster");
      for (const g of groups) {
        const gId = g.getAttribute("id") ?? "";
        const labelEl = g.querySelector(".cluster-label, .nodeLabel");
        const labelText = labelEl?.textContent?.trim() ?? "";
        if (
          gId.includes(section.id) ||
          labelText === section.label ||
          labelText === section.id
        ) {
          g.style.display = section.visible ? "" : "none";
        }
      }

      // Also hide individual nodes within hidden subgraphs by matching ids
      const nodeGroups = svgEl.querySelectorAll<SVGGElement>(
        `g[id*="${section.id}"]`
      );
      for (const ng of nodeGroups) {
        if (!ng.classList.contains("cluster")) {
          ng.style.display = section.visible ? "" : "none";
        }
      }
    }
  }, [sections]);

  // Mermaid render effect
  useEffect(() => {
    const generation = ++generationRef.current;
    const needsEdges = !!styleOverridesJson || annotations.some(ann => ann.kind === "edge" && ann.style);
    function applyStyles(svg: SVGSVGElement, edges: PreviewEdge[] | null) {
      const topology = edges ?? [];
      applyStylesToSvg(svg, stylesFromCodeAndSidecar(code, styleOverridesJson, topology), topology);
    }
    const mounted = containerRef.current;
    const svg = mounted?.querySelector("svg");
    if (svg && mounted?.dataset.exportPreview === code && (mountedEdges.current || !needsEdges)) {
      applyStyles(svg, mountedEdges.current);
      setParseError(null);
      setError(null);
      return;
    }

    const timer = setTimeout(async () => {
      if (!code.trim() || !containerRef.current) return;
      if (generation !== generationRef.current) return;

      try {
        const mermaid = await getMermaid();
        const renderCode = await parseMermaidSource(mermaid, code);

        if (generation !== generationRef.current) return;

        const id = `mermaid-${++renderCounter}`;
        const { svg, diagramType } = await mermaid.render(id, renderCode);
        const edges = needsEdges
          ? await previewEdgeTopology(mermaid, renderCode, diagramType)
          : null;

        if (generation !== generationRef.current) return;

        // Sanitize SVG -- DOMPurify loaded dynamically (client-only)
        const DOMPurify = (await import("dompurify")).default;
        const clean = DOMPurify.sanitize(svg, {
          USE_PROFILES: { svg: true, svgFilters: true, html: true },
          ADD_TAGS: ["foreignObject", "style"],
          HTML_INTEGRATION_POINTS: { foreignobject: true },
          FORBID_TAGS: ["script", "iframe"],
          FORBID_ATTR: [
            "onclick",
            "onload",
            "onerror",
            "onmouseover",
            "onfocus",
            "onblur",
          ],
        });

        if (containerRef.current && generation === generationRef.current) {
          containerRef.current.innerHTML = clean;

          // Apply style overrides to the rendered SVG (sidecar JSON + code annotations)
          const svgEl = containerRef.current.querySelector("svg");
          if (svgEl) {
            mountedEdges.current = edges;
            applyStyles(svgEl, edges);
            containerRef.current.dataset.exportPreview = code;
          }

          setParseError(null);
          setError(null);
        }
      } catch (err) {
        if (generation !== generationRef.current) return;
        const message =
          err instanceof Error ? err.message : "Invalid mermaid syntax";
        setParseError(message);
        setError(message);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [code, styleOverridesJson, annotations, setError]);

  // Zoom helpers
  const clampZoom = useCallback((z: number) => {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((z) => clampZoom(z + ZOOM_STEP));
  }, [clampZoom]);

  const handleZoomOut = useCallback(() => {
    setZoom((z) => clampZoom(z - ZOOM_STEP));
  }, [clampZoom]);

  const handleResetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleFitToView = useCallback(() => {
    if (!containerRef.current || !viewportRef.current) return;
    const svg = containerRef.current.querySelector("svg");
    if (!svg) return;

    const viewportRect = viewportRef.current.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();

    // Use natural size (at zoom=1)
    const naturalWidth = svgRect.width / zoom;
    const naturalHeight = svgRect.height / zoom;

    if (naturalWidth === 0 || naturalHeight === 0) return;

    const padding = 32;
    const scaleX = (viewportRect.width - padding) / naturalWidth;
    const scaleY = (viewportRect.height - padding) / naturalHeight;
    const fitZoom = clampZoom(Math.min(scaleX, scaleY));

    setZoom(fitZoom);
    setPan({ x: 0, y: 0 });
  }, [zoom, clampZoom]);

  // Mouse wheel zoom
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
        setZoom((z) => clampZoom(z + delta));
      }
    },
    [clampZoom]
  );

  // Pan handlers
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button === 1 || (e.button === 0 && zoom > 1)) {
        e.preventDefault();
        isPanning.current = true;
        panStart.current = { x: e.clientX, y: e.clientY };
        panOffset.current = { ...pan };
      }
    },
    [zoom, pan]
  );

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isPanning.current) return;
    const dx = e.clientX - panStart.current.x;
    const dy = e.clientY - panStart.current.y;
    setPan({
      x: panOffset.current.x + dx,
      y: panOffset.current.y + dy,
    });
  }, []);

  const handleMouseUp = useCallback(() => {
    isPanning.current = false;
  }, []);

  // Toggle section visibility
  const toggleSection = useCallback((sectionId: string) => {
    setSections((prev) =>
      prev.map((s) =>
        s.id === sectionId ? { ...s, visible: !s.visible } : s
      )
    );
  }, []);

  const toggleAllSections = useCallback((visible: boolean) => {
    setSections((prev) => prev.map((s) => ({ ...s, visible })));
  }, []);

  const zoomPercent = Math.round(zoom * 100);

  return (
    <div className="h-full flex flex-col relative">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-2 py-1 border-b border-[var(--border)] bg-[var(--muted)] shrink-0">
        <div className="flex items-center gap-1">
          <button
            onClick={handleZoomOut}
            className="p-1 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="text-xs text-[var(--muted-foreground)] min-w-[3rem] text-center tabular-nums select-none">
            {zoomPercent}%
          </span>
          <button
            onClick={handleZoomIn}
            className="p-1 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <div className="w-px h-4 bg-[var(--border)] mx-1" />
          <button
            onClick={handleFitToView}
            className="p-1 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            title="Fit to view"
          >
            <Maximize size={14} />
          </button>
          <button
            onClick={handleResetZoom}
            className="p-1 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            title="Reset zoom"
          >
            <RotateCcw size={14} />
          </button>
        </div>

        {sections.length > 0 && (
          <button
            onClick={() => setSectionPanelOpen(!sectionPanelOpen)}
            className="flex items-center gap-1 px-1.5 py-0.5 text-xs rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            title="Toggle sections"
          >
            {sectionPanelOpen ? (
              <ChevronDown size={12} />
            ) : (
              <ChevronRight size={12} />
            )}
            Sections ({sections.length})
          </button>
        )}
      </div>

      {/* Section toggle panel */}
      {sectionPanelOpen && sections.length > 0 && (
        <div className="border-b border-[var(--border)] bg-[var(--muted)] px-2 py-1.5 shrink-0">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-medium text-[var(--muted-foreground)]">
              Subgraph Sections
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => toggleAllSections(true)}
                className="text-xs px-1.5 py-0.5 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
              >
                Show all
              </button>
              <button
                onClick={() => toggleAllSections(false)}
                className="text-xs px-1.5 py-0.5 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
              >
                Hide all
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {sections.map((section) => (
              <button
                key={section.id}
                onClick={() => toggleSection(section.id)}
                className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded border transition-colors ${
                  section.visible
                    ? "border-[var(--primary)] bg-[var(--accent)] text-[var(--foreground)]"
                    : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] opacity-60"
                }`}
              >
                {section.visible ? <Eye size={10} /> : <EyeOff size={10} />}
                {section.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Error display */}
      {parseError && (
        <div className="px-3 py-2 text-sm bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 border-b border-red-200 dark:border-red-900 shrink-0">
          {parseError}
        </div>
      )}

      {!parseError && malformedAnnotations.length > 0 && (
        <div
          className="px-3 py-1.5 text-xs bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-b border-amber-200 dark:border-amber-900 shrink-0 flex items-center gap-1"
          title={malformedAnnotations
            .map((entry) => `Line ${entry.lineNumber}: ${entry.reason}`)
            .join("\n")}
        >
          <AlertCircle size={12} />
          {malformedAnnotations.length} malformed annotation{malformedAnnotations.length === 1 ? "" : "s"}
        </div>
      )}

      {/* Zoomable/pannable viewport */}
      <div
        ref={viewportRef}
        className="flex-1 overflow-hidden relative"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        style={{
          cursor:
            zoom > 1
              ? isPanning.current
                ? "grabbing"
                : "grab"
              : "default",
        }}
      >
        <div
          ref={containerRef}
          data-export-preview=""
          className="mermaid-preview p-4 flex items-start justify-center origin-center"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "center top",
            transition: isPanning.current
              ? "none"
              : "transform 0.15s ease-out",
            minHeight: "100%",
          }}
        />
      </div>

      {/* Zoom hint */}
      {zoom === 1 && (
        <div className="absolute bottom-2 right-2 text-[10px] text-[var(--muted-foreground)] opacity-50 pointer-events-none select-none">
          Ctrl + scroll to zoom
        </div>
      )}
    </div>
  );
}

function mergeObjectStyles<T extends object>(
  legacy: Record<string, T> = {}, fromCode: Record<string, T> = {}
): Record<string, T> {
  const merged = new Map(Object.entries(legacy));
  for (const [key, fields] of Object.entries(fromCode)) {
    const inherited = merged.get(key);
    // Apply code after every legacy key, including another name for the same link.
    merged.delete(key);
    merged.set(key, { ...inherited, ...fields });
  }
  return Object.fromEntries(merged);
}

/**
 * Build a DiagramStyles view from legacy sidecar JSON, then layer code
 * annotations on top.
 */
export function stylesFromCodeAndSidecar(
  code: string,
  styleOverridesJson: string | null,
  edges: readonly PreviewEdge[] = []
): DiagramStyles {
  const result: DiagramStyles = {};
  if (styleOverridesJson) {
    try {
      const parsed = JSON.parse(styleOverridesJson) as DiagramStyles;
      result.globalNode = { ...parsed.globalNode };
      result.globalEdge = { ...parsed.globalEdge };
      result.nodes = { ...parsed.nodes };
      result.edges = { ...parsed.edges };
    } catch {
      // ignore invalid JSON
    }
  }

  const codeStyles = stylesFromCode(code, edges.map(edge => edgeAnnotationKey(edge.start, edge.end)));
  return {
    globalNode: { ...result.globalNode, ...codeStyles.globalNode },
    globalEdge: { ...result.globalEdge, ...codeStyles.globalEdge },
    nodes: mergeObjectStyles(result.nodes, codeStyles.nodes),
    edges: mergeObjectStyles(result.edges, codeStyles.edges),
  };
}
