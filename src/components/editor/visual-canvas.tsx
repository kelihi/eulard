"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
  type Node,
  type Edge,
  type NodeChange,
  type EdgeChange,
  type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useDiagramStore } from "@/stores/diagram-store";
import { matchesShortcut } from "@/hooks/use-keyboard-shortcuts";
import { parallelEdgeKeys } from "@/lib/graph-operations";
import { mermaidToGraph } from "@/lib/parser/mermaid-to-graph";
import { graphToReactFlow } from "@/lib/parser/graph-to-reactflow";
import { graphToMermaid } from "@/lib/parser/graph-to-mermaid";
import { autoLayout, incrementalLayout } from "@/lib/parser/auto-layout";
import { parseAnnotations } from "@/lib/parser/annotations";
import { writeCanvasGeometry } from "@/lib/parser/reactflow-to-graph";
import { customNodeTypes } from "./custom-nodes";
import { customEdgeTypes } from "./custom-edges";
import { NodeContextMenu } from "./node-context-menu";
import { MermaidPreview } from "./mermaid-preview";
import { CanvasToolbar } from "./canvas-toolbar";
import type { FlowchartGraph, GraphNode } from "@/types/graph";
import type { MermaidNodeType } from "@/types/graph";

interface ContextMenuState {
  nodeId: string;
  nodeLabel: string;
  x: number;
  y: number;
}

function generateNodeId(graph: FlowchartGraph): string {
  const used = new Set([...graph.nodes, ...graph.subgraphs].map((item) => item.id));
  for (let i = 1; i < 1000; i++) {
    const id = `N${i}`;
    if (!used.has(id)) return id;
  }
  return `N${Date.now()}`;
}

export function VisualCanvas() {
  const diagramId = useDiagramStore((s) => s.diagram?.id);
  const code = useDiagramStore((s) => s.diagram?.code ?? "");
  const graph = useMemo(() => {
    const parsed = mermaidToGraph(code);
    if (!parsed) return null;
    const positioned = new Set(parseAnnotations(code).annotations.flatMap((ann) =>
      ann.kind === "node" && ann.position ? [ann.id] : []
    ));
    const missing = parsed.nodes.filter((node) => !positioned.has(node.id)).map((node) => node.id);
    if (!missing.length) return parsed;
    try {
      return missing.length === parsed.nodes.length ? autoLayout(parsed) : incrementalLayout(parsed, missing);
    } catch {
      return null;
    }
  }, [code]);

  if (!graph) {
    return (
      <div className="flex h-full flex-col">
        <p className="px-3 py-2 text-sm bg-[var(--muted)]">
          Read-only preview. Edit this Mermaid syntax in the code editor.
        </p>
        <div className="min-h-0 flex-1"><MermaidPreview /></div>
      </div>
    );
  }
  return (
    <ReactFlowProvider key={diagramId}>
      <VisualCanvasInner graph={graph} code={code} />
    </ReactFlowProvider>
  );
}

function VisualCanvasInner({ graph, code }: { graph: FlowchartGraph; code: string }) {
  const setCode = useDiagramStore((s) => s.setCode);
  const syncState = useDiagramStore((s) => s.syncState);
  const setSelectedNodeIds = useDiagramStore((s) => s.setSelectedNodeIds);
  const setSelectedEdgeIds = useDiagramStore((s) => s.setSelectedEdgeIds);

  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const graphRef = useRef(graph);
  const sourceRef = useRef(code);
  const visibleNodes = useRef<Node[]>([]);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [selection, setSelection] = useState<{
    nodeId: string | null;
    edgeId: string | null;
  }>({ nodeId: null, edgeId: null });

  const { screenToFlowPosition, getInternalNode } = useReactFlow();

  const isLocked = syncState === "ai-streaming";
  const parallel = useMemo(() => parallelEdgeKeys(graph.edges), [graph]);
  const selectedIndex = graph.edges.findIndex((edge) => edge.id === selection.edgeId);
  const selectedEdge = graph.edges[selectedIndex];

  // Sync code back to store from graph
  const syncGraphToCode = useCallback(
    (updatedGraph: FlowchartGraph) => {
      if (useDiagramStore.getState().diagram?.code !== sourceRef.current) return;
      setCode(graphToMermaid(updatedGraph));
    },
    [setCode]
  );

  // Rename node callback — passed into custom nodes via data
  const onRenameNode = useCallback(
    (nodeId: string, newLabel: string) => {
      if (isLocked) return;

      const updatedGraph: FlowchartGraph = {
        ...graphRef.current,
        nodes: graphRef.current.nodes.map((n) =>
          n.id === nodeId ? { ...n, label: newLabel } : n
        ),
      };
      syncGraphToCode(updatedGraph);
    },
    [isLocked, syncGraphToCode]
  );

  // Edge rename handler — passed into edge data
  const handleRenameEdge = useCallback(
    (edgeId: string, newLabel: string) => {
      if (isLocked) return;
      const updatedGraph: FlowchartGraph = {
        ...graphRef.current,
        edges: graphRef.current.edges.map((e) =>
          e.id === edgeId ? { ...e, label: newLabel || undefined } : e
        ),
      };
      syncGraphToCode(updatedGraph);
    },
    [isLocked, syncGraphToCode]
  );

  // Reconcile external edits, undo and canvas commands through the same path.
  // Keep selection while replacing derived labels, shapes and connections.
  useLayoutEffect(() => {
    graphRef.current = graph;
    sourceRef.current = code;
    const next = graphToReactFlow(graph, onRenameNode, isLocked);
    const selectedNodes = new Set(visibleNodes.current.filter((node) => node.selected).map((node) => node.id));
    visibleNodes.current = next.nodes.map((node) => ({ ...node, selected: selectedNodes.has(node.id) }));
    setNodes(visibleNodes.current);
    setEdges((previous) => {
      // Parser IDs follow source lines. Serializing a chain can reassign one
      // of those IDs to a completely different connection.
      const selected = previous.filter((edge) => edge.selected);
      const matches = (a: Edge, b: Edge) => a.source === b.source && a.target === b.target;
      const selectedEdges = new Set<string>();
      for (const edge of selected) {
        const before = previous.filter((item) => matches(item, edge));
        const after = next.edges.filter((item) => matches(item, edge));
        if (before.length === after.length) selectedEdges.add(after[before.indexOf(edge)].id);
      }
      return next.edges.map((edge) => ({
        ...edge,
        selected: selectedEdges.has(edge.id),
        data: { ...edge.data, onRenameEdge: handleRenameEdge },
      }));
    });
  }, [code, graph, onRenameNode, handleRenameEdge, isLocked]);

  useEffect(() => () => useDiagramStore.getState().clearSelection(), []);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      if (isLocked) return;
      const next = applyNodeChanges(changes, visibleNodes.current);
      visibleNodes.current = next;
      setNodes(next);

      // Initial measurements have no resizing flag. Only a completed user
      // gesture may change the source, never mounting or measuring the canvas.
      const dragged = changes.some((change) => change.type === "position" && change.dragging === false);
      const resized = changes.flatMap((change) =>
        change.type === "dimensions" && change.resizing === false ? [change.id] : []
      );
      if ((dragged || resized.length) && useDiagramStore.getState().diagram?.code === sourceRef.current) {
        setCode(writeCanvasGeometry(sourceRef.current, next, new Set(resized)));
      }
    },
    [isLocked, setCode]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (isLocked) return;
      setEdges((prevEdges) => applyEdgeChanges(changes, prevEdges));
    },
    [isLocked]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (isLocked) return;
      if (!connection.source || !connection.target) return;
      if (connection.source === connection.target) return;

      const exists = graphRef.current.edges.some(
        (e) => e.source === connection.source && e.target === connection.target
      );
      if (exists) return;

      const updated: FlowchartGraph = {
        ...graphRef.current,
        edges: [
          ...graphRef.current.edges,
          {
            id: `e_user_${Date.now()}`,
            source: connection.source,
            target: connection.target,
            type: "arrow",
          },
        ],
      };
      syncGraphToCode(updated);
    },
    [isLocked, syncGraphToCode]
  );

  // Context menu handlers
  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      if (isLocked || node.type === "subgraph") return;
      event.preventDefault();
      const nodeData = node.data as { label?: string } | undefined;
      setContextMenu({
        nodeId: node.id,
        nodeLabel: (nodeData?.label as string) ?? node.id,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [isLocked]
  );

  const handleContextMenuClose = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleNodeDelete = useCallback(
    (nodeId: string) => {
      if (isLocked) return;
      const graph = graphRef.current;
      const updatedGraph: FlowchartGraph = {
        ...graph,
        nodes: graph.nodes.filter((n) => n.id !== nodeId),
        edges: graph.edges.filter(
          (e) => e.source !== nodeId && e.target !== nodeId
        ),
        subgraphs: graph.subgraphs.map((group) => {
          if (!group.nodeIds.includes(nodeId)) return group;
          const nodeIds = group.nodeIds.filter((id) => id !== nodeId);
          if (nodeIds.length || graph.subgraphs.some((child) => child.parentSubgraph === group.id)) {
            return { ...group, nodeIds };
          }
          // A group without children can no longer derive its position from them.
          const position = getInternalNode(group.id)?.internals.positionAbsolute ?? group.position;
          return { ...group, nodeIds, position };
        }),
      };
      syncGraphToCode(updatedGraph);
      setSelection({ nodeId: null, edgeId: null });
      setSelectedNodeIds([]);
      setSelectedEdgeIds([]);
    },
    [isLocked, syncGraphToCode, setSelectedEdgeIds, setSelectedNodeIds, getInternalNode]
  );

  const handleNodeChangeShape = useCallback(
    (nodeId: string, newType: MermaidNodeType) => {
      if (isLocked) return;
      const updatedGraph: FlowchartGraph = {
        ...graphRef.current,
        nodes: graphRef.current.nodes.map((n) =>
          n.id === nodeId ? { ...n, type: newType } : n
        ),
      };
      syncGraphToCode(updatedGraph);
    },
    [isLocked, syncGraphToCode]
  );

  const handleNodeSetColor = useCallback(
    (nodeId: string, fill: string | null, stroke: string | null) => {
      if (isLocked) return;
      const updated: FlowchartGraph = {
        ...graphRef.current,
        nodes: graphRef.current.nodes.map((n) => {
          if (n.id !== nodeId) return n;
          const style = { ...(n.style ?? {}) };
          if (fill === null) delete style.backgroundColor;
          else style.backgroundColor = fill;
          if (stroke === null) delete style.borderColor;
          else style.borderColor = stroke;
          return Object.keys(style).length > 0
            ? { ...n, style }
            : { ...n, style: undefined };
        }),
      };
      syncGraphToCode(updated);
    },
    [isLocked, syncGraphToCode]
  );

  const handleDuplicate = useCallback(
    (id: string) => {
      if (isLocked) return;
      const original = graphRef.current.nodes.find((n) => n.id === id);
      if (!original) return;
      const newId = generateNodeId(graphRef.current);
      const updated: FlowchartGraph = {
        ...graphRef.current,
        nodes: [
          ...graphRef.current.nodes,
          {
            ...original,
            id: newId,
            label: newId,
            hasExplicitPosition: true,
            position: {
              x: original.position.x + 40,
              y: original.position.y + 40,
            },
          },
        ],
      };
      syncGraphToCode(updated);
    },
    [isLocked, syncGraphToCode]
  );

  const handleEdgeDelete = useCallback(
    (edgeId: string) => {
      if (isLocked) return;
      const updated: FlowchartGraph = {
        ...graphRef.current,
        edges: graphRef.current.edges.filter((e) => e.id !== edgeId),
      };
      syncGraphToCode(updated);
      setSelection((prev) =>
        prev.edgeId === edgeId ? { ...prev, edgeId: null } : prev
      );
      setSelectedEdgeIds([]);
    },
    [isLocked, syncGraphToCode, setSelectedEdgeIds]
  );

  const onSelectionChange = useCallback(
    (sel: { nodes: Node[]; edges: Edge[] }) => {
      const nextSelection = {
        nodeId: sel.nodes[0]?.id ?? null,
        edgeId: sel.edges[0]?.id ?? null,
      };
      setSelection(nextSelection);
      setSelectedNodeIds(sel.nodes.map((n) => n.id));
      setSelectedEdgeIds(sel.edges.map((e) => e.id));
    },
    [setSelectedEdgeIds, setSelectedNodeIds]
  );

  // Close context menu on pane click
  const onPaneClick = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Add a default node at the current canvas viewport center
  const addNodeAtCenter = useCallback(() => {
    if (isLocked) return;
    const center = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    const id = generateNodeId(graphRef.current);
    const updated: FlowchartGraph = {
      ...graphRef.current,
      nodes: [
        ...graphRef.current.nodes,
        {
          id,
          label: id,
          type: "default",
          hasExplicitPosition: true,
          position: { x: Math.round(center.x), y: Math.round(center.y) },
        },
      ],
    };
    syncGraphToCode(updated);
  }, [isLocked, screenToFlowPosition, syncGraphToCode]);

  // Keyboard shortcuts: Delete/Backspace, Cmd/Ctrl+D, N
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isLocked || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        target?.isContentEditable === true;
      if (isEditable) return;

      if (matchesShortcut(e, "mod+d")) {
        if (!selection.nodeId) return;
        e.preventDefault();
        handleDuplicate(selection.nodeId);
        return;
      }

      if (matchesShortcut(e, "delete") || matchesShortcut(e, "backspace")) {
        if (selection.nodeId) {
          e.preventDefault();
          handleNodeDelete(selection.nodeId);
        } else if (selection.edgeId) {
          e.preventDefault();
          handleEdgeDelete(selection.edgeId);
        }
        return;
      }

      if (matchesShortcut(e, "n")) {
        e.preventDefault();
        addNodeAtCenter();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    isLocked,
    selection.nodeId,
    selection.edgeId,
    handleDuplicate,
    handleNodeDelete,
    handleEdgeDelete,
    addNodeAtCenter,
  ]);

  // Double-click empty pane to add a new node
  const onPaneDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.classList.contains("react-flow__pane")) return;
      if (isLocked) return;
      const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const newId = generateNodeId(graphRef.current);
      const newNode: GraphNode = {
        id: newId,
        label: newId,
        type: "default",
        hasExplicitPosition: true,
        position: { x: Math.round(pos.x), y: Math.round(pos.y) },
      };
      const updatedGraph: FlowchartGraph = {
        ...graphRef.current,
        nodes: [...graphRef.current.nodes, newNode],
      };
      syncGraphToCode(updatedGraph);
    },
    [isLocked, screenToFlowPosition, syncGraphToCode]
  );

  return (
    <div className="h-full w-full relative" data-export-canvas={code} onDoubleClickCapture={onPaneDoubleClick}>
      <CanvasToolbar
        onAddNode={(shape) => {
          if (isLocked) return;
          const id = generateNodeId(graphRef.current);
          const center = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
          const updated: FlowchartGraph = {
            ...graphRef.current,
            nodes: [
              ...graphRef.current.nodes,
              { id, label: id, type: shape, hasExplicitPosition: true, position: { x: Math.round(center.x), y: Math.round(center.y) } },
            ],
          };
          syncGraphToCode(updated);
        }}
        selectedNodeId={isLocked ? null : selection.nodeId}
        selectedEdgeId={isLocked ? null : selection.edgeId}
        onDeleteNode={handleNodeDelete}
        onDuplicateNode={handleDuplicate}
        onDeleteEdge={handleEdgeDelete}
      />
      {isLocked && (
        <div className="absolute inset-0 z-10 bg-[var(--background)]/50 flex items-center justify-center">
          <span className="text-sm text-[var(--primary)] font-medium animate-pulse">
            AI is editing...
          </span>
        </div>
      )}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={(event, edge) => {
          if (isLocked || !parallel.has(`${edge.source}->${edge.target}`)) return;
          event.preventDefault();
          setContextMenu(null);
          onNodesChange(visibleNodes.current.filter((node) => node.selected)
            .map((node) => ({ type: "select", id: node.id, selected: false })));
          setEdges((current) => current.map((item) => ({ ...item, selected: item.id === edge.id })));
        }}
        onPaneClick={onPaneClick}
        zoomOnDoubleClick={false}
        onSelectionChange={onSelectionChange}
        nodeTypes={customNodeTypes}
        edgeTypes={customEdgeTypes}
        deleteKeyCode={null}
        fitView
        nodesDraggable={!isLocked}
        nodesConnectable={!isLocked}
        elementsSelectable={!isLocked}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls />
        <MiniMap
          nodeStrokeColor="var(--border)"
          nodeColor="var(--background)"
          maskColor="rgba(0,0,0,0.1)"
        />
      </ReactFlow>
      {selectedEdge && parallel.has(`${selectedEdge.source}->${selectedEdge.target}`) && (
        <p role="status" className="pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded bg-[var(--background)] px-2 py-1 text-xs shadow">
          These connections share endpoints. Use <code>linkStyle {selectedIndex}</code> in the code editor to style this connection.
        </p>
      )}
      {contextMenu && !isLocked && (
        <NodeContextMenu
          nodeId={contextMenu.nodeId}
          nodeLabel={contextMenu.nodeLabel}
          x={contextMenu.x}
          y={contextMenu.y}
          onRename={onRenameNode}
          onDelete={handleNodeDelete}
          onChangeShape={handleNodeChangeShape}
          onSetColor={handleNodeSetColor}
          onClose={handleContextMenuClose}
        />
      )}
    </div>
  );
}
