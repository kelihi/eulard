import type { CSSProperties } from "react";
import type { Node, Edge } from "@xyflow/react";
import { MarkerType } from "@xyflow/react";
import { nativeLinkStyles } from "./native-link-styles";
import type { FlowchartGraph, NodeStyleOverride, EdgeStyleOverride } from "@/types/graph";

/**
 * Split a label on <br/>, <br>, or <br /> tags and return an array of lines.
 */
function splitLabel(label: string): string[] {
  return label.split(/<br\s*\/?>/gi);
}

/**
 * Estimate node dimensions based on label text.
 */
export function estimateNodeSize(label: string): { width: number; height: number } {
  const lines = splitLabel(label);
  const longestLine = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const width = Math.max(100, longestLine * 10 + 48);
  const height = Math.max(40, lines.length * 24 + 20);
  return { width, height };
}

export interface FlowNodeData {
  label: string;
  mermaidType: string;
  style?: NodeStyleOverride;
  onRenameNode?: (nodeId: string, newLabel: string) => void;
  isLocked?: boolean;
  [key: string]: unknown;
}

export interface FlowEdgeData {
  edgeLabel: string;
  edgeId: string;
  mermaidEdgeType: string;
  lane?: { index: number; labelSpacing: number; nodeHalfWidth: number };
  onRenameEdge?: (edgeId: string, newLabel: string) => void;
  [key: string]: unknown;
}

function nodeStyleToCss(style?: NodeStyleOverride): CSSProperties {
  if (!style) return {};
  const css: CSSProperties = {};
  if (style.backgroundColor) css.backgroundColor = style.backgroundColor;
  if (style.borderColor) css.borderColor = style.borderColor;
  if (style.fontFamily) css.fontFamily = style.fontFamily;
  if (style.fontSize) css.fontSize = `${style.fontSize}px`;
  if (style.fontColor) css.color = style.fontColor;
  return css;
}

function edgeStyleToCss(style?: EdgeStyleOverride): CSSProperties {
  if (!style) return {};
  const css: CSSProperties = {};
  if (style.lineColor) css.stroke = style.lineColor;
  if (style.lineThickness !== undefined) css.strokeWidth = style.lineThickness;
  if (style.fontFamily) css.fontFamily = style.fontFamily;
  if (style.fontSize) css.fontSize = `${style.fontSize}px`;
  if (style.fontColor) css.color = style.fontColor;
  return css;
}

/**
 * Convert a flowchart graph to React Flow nodes and edges.
 */
export function graphToReactFlow(
  graph: FlowchartGraph,
  onRenameNode?: (nodeId: string, newLabel: string) => void,
  isLocked?: boolean
): {
  nodes: Node<FlowNodeData>[];
  edges: Edge[];
} {
  const nodes: Node<FlowNodeData>[] = graph.nodes.map((n) => {
    let width: number;
    let height: number;

    if (n.size) {
      width = n.size.width;
      height = n.size.height;
    } else {
      const base = estimateNodeSize(n.label);
      width = base.width;
      height = base.height;
      if (n.type === "decision") {
        width = Math.max(120, base.width * 1.6);
        height = Math.max(80, base.height * 1.6);
      } else if (n.type === "circle") {
        const diameter = Math.max(64, Math.ceil(Math.sqrt(base.width * base.width + base.height * base.height) * 0.75));
        width = diameter;
        height = diameter;
      }
    }

    return {
      id: n.id,
      type: n.type,
      position: n.position,
      width,
      height,
      style: nodeStyleToCss({ ...graph.globalNodeStyle, ...n.style }),
      data: {
        label: n.label,
        mermaidType: n.type,
        style: {
          ...graph.globalNodeStyle,
          ...n.style,
        },
        onRenameNode,
        isLocked,
      },
    };
  });

  const native = nativeLinkStyles(graph);
  const widths = new Map(nodes.map((node) => [node.id, node.width!]));
  const pairs = new Map<string, { count: number; next: number; labelSpacing: number }>();
  for (const edge of graph.edges) {
    const key = `${edge.source}->${edge.target}`;
    const pair = pairs.get(key) ?? { count: 0, next: 0, labelSpacing: 68 };
    pair.count++;
    const fontSize = edge.style?.fontSize ?? graph.globalEdgeStyle?.fontSize ?? 11;
    pair.labelSpacing = Math.max(pair.labelSpacing, (edge.label?.length ?? 0) * fontSize + 32);
    pairs.set(key, pair);
  }
  const edges: Edge[] = graph.edges.map((e) => {
    const style = { ...graph.globalEdgeStyle, ...native.get(e.id), ...e.style };
    const pair = pairs.get(`${e.source}->${e.target}`)!;
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: "custom",
      markerEnd: { type: MarkerType.ArrowClosed, color: style.lineColor ?? null },
      animated: e.type === "dotted",
      style: {
        ...(e.type === "thick" ? { strokeWidth: 3 } : {}),
        ...edgeStyleToCss(style),
      },
      data: {
        edgeLabel: e.label ?? "",
        edgeId: e.id,
        mermaidEdgeType: e.type,
        lane: pair.count > 1 ? {
          index: pair.next++ - (pair.count - 1) / 2,
          labelSpacing: pair.labelSpacing,
          nodeHalfWidth: Math.max(widths.get(e.source) ?? 0, widths.get(e.target) ?? 0) / 2,
        } : undefined,
      } satisfies FlowEdgeData,
    };
  });

  return { nodes: nestInSubgraphs(nodes, graph.subgraphs), edges };
}

function nestInSubgraphs(nodes: Node<FlowNodeData>[], subgraphs: FlowchartGraph["subgraphs"]) {
  if (!subgraphs.length) return nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const groups: Node<FlowNodeData>[] = [];
  let emptyX = nodes.reduce((right, n) => Math.max(right, n.position.x + n.width! + 60), 0);
  // The parser closes inner subgraphs first. Measure them in absolute space,
  // then convert all children to React Flow's parent-relative coordinates.
  for (const group of subgraphs) {
    const children = [
      ...group.nodeIds.map((id) => byId.get(id)!),
      ...groups.filter((node) => node.parentId === group.id),
    ];
    const empty = children.length === 0;
    const left = empty ? group.position?.x ?? emptyX : Math.min(...children.map((n) => n.position.x)) - 30;
    const top = empty ? group.position?.y ?? 0 : Math.min(...children.map((n) => n.position.y)) - 62;
    const right = empty ? left + 180 : Math.max(...children.map((n) => n.position.x + n.width!)) + 30;
    const bottom = empty ? top + 96 : Math.max(...children.map((n) => n.position.y + n.height!)) + 30;
    const container: Node<FlowNodeData> = {
      id: group.id,
      type: "subgraph",
      parentId: group.parentSubgraph,
      position: { x: left, y: top },
      width: Math.max(right - left, estimateNodeSize(group.label).width),
      height: bottom - top,
      data: { label: group.label, mermaidType: "subgraph", empty },
      selectable: false,
      connectable: false,
      zIndex: -1,
    };
    byId.set(group.id, container);
    if (empty) emptyX = Math.max(emptyX, left + container.width! + 60);
    groups.push(container);
    for (const child of children) child.parentId = group.id;
  }

  // React Flow needs parents before children in its node array.
  return [...groups.reverse(), ...nodes].map((node) => {
    const parent = node.parentId && byId.get(node.parentId);
    if (!parent) return node;
    return { ...node, position: {
      x: node.position.x - parent.position.x,
      y: node.position.y - parent.position.y,
    } };
  });
}
