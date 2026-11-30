import type { CSSProperties } from "react";

export type NodeStyle = Pick<
  CSSProperties,
  "backgroundColor" | "borderColor" | "borderWidth" | "color" | "fontSize"
>;

export type MermaidNodeType =
  | "default"
  | "decision"
  | "stadium"
  | "subroutine"
  | "cylinder"
  | "circle"
  | "hexagon"
  | "parallelogram"
  | "trapezoid";

export type MermaidEdgeType = "arrow" | "dotted" | "thick";

export type FlowchartDirection = "TB" | "LR" | "BT" | "RL";

export interface GraphNode {
  id: string;
  label: string;
  type: MermaidNodeType;
  position: { x: number; y: number };
  /** Source annotations distinguish a deliberate origin from an unplaced node. */
  hasExplicitPosition?: boolean;
  size?: { width: number; height: number };
  style?: NodeStyleOverride;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  type: MermaidEdgeType;
  style?: EdgeStyleOverride;
  annotationExtra?: Record<string, string>;
}

export interface GraphSubgraph {
  id: string;
  label: string;
  nodeIds: string[];
  parentSubgraph?: string;
  /** Empty groups have no child geometry from which to derive their bounds. */
  position?: { x: number; y: number };
}

export interface FlowchartGraph {
  diagramType: "flowchart";
  direction: FlowchartDirection;
  nodes: GraphNode[];
  edges: GraphEdge[];
  subgraphs: GraphSubgraph[];
  passthrough?: string[];
  /** Original Mermaid edge order for numeric linkStyle selectors in passthrough. */
  linkStyleEdgeOrder?: string[];
  globalNodeStyle?: NodeStyleOverride;
  globalEdgeStyle?: EdgeStyleOverride;
}

export type DiagramGraph = FlowchartGraph;

/** Style properties that can be applied to nodes */
export interface NodeStyleOverride {
  fontFamily?: string;
  fontSize?: number;
  fontColor?: string;
  backgroundColor?: string;
  borderColor?: string;
}

/** Style properties that can be applied to edges */
export interface EdgeStyleOverride {
  lineThickness?: number;
  lineColor?: string;
  fontFamily?: string;
  fontSize?: number;
  fontColor?: string;
}

/** Global + per-object style overrides for a diagram */
export interface DiagramStyles {
  globalNode?: NodeStyleOverride;
  globalEdge?: EdgeStyleOverride;
  nodes?: Record<string, NodeStyleOverride>;
  edges?: Record<string, EdgeStyleOverride>;
}
