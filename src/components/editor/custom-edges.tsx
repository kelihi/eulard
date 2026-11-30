"use client";

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import {
  getSmoothStepPath,
  EdgeLabelRenderer,
  BaseEdge,
  type EdgeProps,
} from "@xyflow/react";
import { useDiagramStore } from "@/stores/diagram-store";
import type { EdgeStyleOverride, DiagramStyles } from "@/types/graph";
import type { FlowEdgeData } from "@/lib/parser/graph-to-reactflow";

function getEdgeRoute(
  endpoints: Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition">,
  lane: FlowEdgeData["lane"],
): [string, number, number] {
  if (!lane) {
    const [path, x, y] = getSmoothStepPath({ ...endpoints, borderRadius: 8 });
    return [path, x, y];
  }
  // Canvas nodes have a bottom source and a top target. Join two cubic
  // curves at each label so its visible route and click target coincide.
  const { sourceX, sourceY, targetX, targetY } = endpoints;
  const dx = targetX - sourceX, dy = targetY - sourceY;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  let x = (sourceX + targetX) / 2, y = (sourceY + targetY) / 2;
  if (horizontal) y += lane.index * 44;
  else {
    x += lane.index * lane.labelSpacing;
    if (dy <= 0) {
      // Backward links (including self-loops) pass outside the node boxes.
      x += (lane.index < 0 ? -1 : 1) * (lane.nodeHalfWidth + Math.abs(dx) / 2 + 24);
    }
  }
  const bend = Math.max(24, Math.min(80, Math.hypot(dx, dy) / 3));
  const controlX = horizontal ? x - Math.sign(dx) * bend : x;
  const controlY = horizontal ? y : y - Math.sign(dy) * bend;
  const path = `M ${sourceX} ${sourceY} C ${sourceX} ${sourceY + bend}, ${controlX} ${controlY}, ${x} ${y} S ${targetX} ${targetY - bend}, ${targetX} ${targetY}`;
  return [path, x, y];
}

function useEdgeStyles(edgeId: string): { pathStyle: React.CSSProperties; labelStyle: React.CSSProperties } {
  const styleOverridesJson = useDiagramStore((s) => s.diagram?.styleOverrides ?? null);
  return useMemo(() => {
    if (!styleOverridesJson) return { pathStyle: {}, labelStyle: {} };
    try {
      const styles = JSON.parse(styleOverridesJson) as DiagramStyles;
      const globalEdge = styles.globalEdge ?? {};
      const edgeOverride = styles.edges?.[edgeId] ?? {};
      const merged: EdgeStyleOverride = { ...globalEdge, ...edgeOverride };
      const pathStyle: React.CSSProperties = {};
      const labelStyle: React.CSSProperties = {};
      if (merged.lineColor) pathStyle.stroke = merged.lineColor;
      if (merged.lineThickness != null) pathStyle.strokeWidth = merged.lineThickness;
      if (merged.fontFamily) labelStyle.fontFamily = merged.fontFamily;
      if (merged.fontSize) labelStyle.fontSize = `${merged.fontSize}px`;
      if (merged.fontColor) labelStyle.color = merged.fontColor;
      return { pathStyle, labelStyle };
    } catch {
      return { pathStyle: {}, labelStyle: {} };
    }
  }, [styleOverridesJson, edgeId]);
}

function EditableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style,
  markerEnd,
  selected,
}: EdgeProps) {
  const edgeData = data as FlowEdgeData;
  const label = edgeData?.edgeLabel ?? "";
  const onRenameEdge = edgeData?.onRenameEdge;
  const { pathStyle, labelStyle } = useEdgeStyles(edgeData?.edgeId ?? id);
  const lineStyle = { ...pathStyle, ...style };

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(label);
  const [isHovered, setIsHovered] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [edgePath, labelX, labelY] = getEdgeRoute({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  }, edgeData.lane);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const commitEdit = useCallback(() => {
    setIsEditing(false);
    const trimmed = editValue.trim();
    if (trimmed !== label && onRenameEdge) {
      onRenameEdge(edgeData.edgeId, trimmed);
    }
  }, [editValue, label, onRenameEdge, edgeData.edgeId]);

  const cancelEdit = useCallback(() => {
    setIsEditing(false);
    setEditValue(label);
  }, [label]);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      setEditValue(label);
      setIsEditing(true);
    },
    [label]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        commitEdit();
      } else if (e.key === "Escape") {
        cancelEdit();
      }
    },
    [commitEdit, cancelEdit]
  );

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        data-export-stroke={lineStyle.stroke}
        data-export-width={lineStyle.strokeWidth}
        style={{
          ...lineStyle,
          ...(selected ? { filter: "drop-shadow(0 0 2px var(--primary))" } : {}),
        }}
        markerEnd={markerEnd}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan pointer-events-auto absolute"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          }}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
        >
          {isEditing ? (
            <input
              ref={inputRef}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={handleKeyDown}
              className="rounded border border-[var(--primary)] bg-[var(--background)] px-2 py-0.5 text-xs text-[var(--foreground)] shadow-md outline-none min-w-[60px] text-center"
              style={{ fontSize: "11px" }}
            />
          ) : label ? (
            <div
              data-export-edge-label
              onDoubleClick={handleDoubleClick}
              className="cursor-pointer rounded-full bg-[var(--background)] px-2.5 py-1 text-xs text-[var(--foreground)] border border-[var(--border)] shadow-[0_1px_3px_rgba(0,0,0,0.06)] hover:border-[var(--primary)] hover:shadow-[0_2px_6px_rgba(99,102,241,0.1)] transition-all duration-150"
              style={{
                ...labelStyle,
                fontSize: style?.fontSize ?? labelStyle.fontSize ?? "11px",
                fontFamily: style?.fontFamily ?? labelStyle.fontFamily,
                color: style?.color ?? labelStyle.color,
              }}
            >
              {label}
            </div>
          ) : (
            <div
              onDoubleClick={handleDoubleClick}
              className={`cursor-pointer rounded-full bg-[var(--background)] px-2 py-0.5 text-xs border border-transparent transition-all duration-150 ${
                isHovered ? "opacity-70 border-[var(--border)]" : "opacity-0"
              }`}
              style={{ fontSize: "10px" }}
            >
              <span className="text-[var(--muted-foreground)]">+ label</span>
            </div>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const customEdgeTypes = {
  custom: EditableEdge,
};
