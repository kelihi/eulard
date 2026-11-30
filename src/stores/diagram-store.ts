import { create } from "zustand";
import type { DiagramState, DiagramListItem, Folder } from "@/types/diagram";
import type {
  DiagramStyles,
  NodeStyleOverride,
  EdgeStyleOverride,
} from "@/types/graph";
import { migrateSidecarDraft } from "@/lib/parser/migrate-sidecar";
import { mermaidToGraph } from "@/lib/parser/mermaid-to-graph";
import { graphToMermaid } from "@/lib/parser/graph-to-mermaid";
import {
  serializeAnnotation,
  stylesFromCode,
} from "@/lib/parser/annotations";

const MAX_HISTORY = 50;

interface DiagramStore {
  diagram: DiagramState | null;
  documentLoad: number;
  diagrams: DiagramListItem[];
  folders: Folder[];
  sharedFolders: Folder[];
  isDirty: boolean;
  syncState: "idle" | "ai-streaming" | "saving";
  error: string | null;
  saveError: string | null;
  migratedSidecars: { clearPositions: boolean; clearStyles: boolean };
  selectedNodeIds: string[];
  selectedEdgeIds: string[];

  // Undo/redo
  undoStack: string[];
  redoStack: string[];
  canUndo: boolean;
  canRedo: boolean;

  // Batch undo (for multi-step AI tool calls)
  _batchStartCode: string | undefined;
  beginBatch: () => void;
  endBatch: () => void;

  setCode: (code: string) => void;
  setTitle: (title: string) => void;
  setGlobalNodeStyle: (style: NodeStyleOverride) => void;
  setGlobalEdgeStyle: (style: EdgeStyleOverride) => void;
  setNodeStyle: (id: string, style: NodeStyleOverride) => void;
  setEdgeStyle: (sourceTarget: string, style: EdgeStyleOverride) => void;
  getCodeStyles: () => DiagramStyles;
  setSelectedNodeIds: (ids: string[]) => void;
  setSelectedEdgeIds: (ids: string[]) => void;
  clearSelection: () => void;
  setSyncState: (state: DiagramStore["syncState"]) => void;
  setError: (error: string | null) => void;
  flushSave: () => Promise<void>;

  undo: () => void;
  redo: () => void;

  loadDiagram: (id: string, discardDraft?: boolean) => Promise<void>;
  loadDiagrams: () => Promise<void>;
  saveDiagram: (keepalive?: boolean) => Promise<void>;
  createDiagram: (folderId?: string) => Promise<string>;
  deleteDiagram: (id: string) => Promise<void>;
  moveDiagram: (diagramId: string, folderId: string | null) => Promise<void>;

  loadFolders: () => Promise<void>;
  loadSharedFolders: () => Promise<void>;
  createFolder: (name?: string) => Promise<string>;
  renameFolder: (id: string, name: string) => Promise<void>;
  setFolderClient: (id: string, clientId: string | null) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
}

let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let undoTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingSave: Promise<void> | undefined;
let latestLoad = 0;
let editorAccount: string | null = null;
type Draft = { diagram: Pick<DiagramState, "title" | "code" | "revision">; saveError: string | null };
const drafts = new Map<string, Draft>();
const backupKey = "eulard-editor-drafts";

export function bindEditorAccount(account: string | null) {
  if (editorAccount === account) return;
  if (editorAccount) backUpDrafts();
  editorAccount = account;
  ++latestLoad;
  pendingSave = undefined;
  if (saveTimeout) clearTimeout(saveTimeout);
  if (undoTimeout) clearTimeout(undoTimeout);
  saveTimeout = undoTimeout = null;
  drafts.clear();
  useDiagramStore.setState(useDiagramStore.getInitialState());
  try {
    const raw = sessionStorage.getItem(backupKey);
    if (!raw) return;
    const backup = JSON.parse(raw);
    if (account && account === backup.account) {
      for (const [id, draft] of backup.drafts) drafts.set(id, draft);
    } else if (account) {
      sessionStorage.removeItem(backupKey);
    }
  } catch { /* The unload warning also works when tab storage is unavailable. */ }
}

export function getLocalDraft(id: string, account: string | null): Draft | undefined {
  if (!account || account !== editorAccount) return;
  const { diagram, isDirty, saveError } = useDiagramStore.getState();
  if (diagram?.id === id && isDirty) return { diagram, saveError };
  return drafts.get(id);
}

export function backUpDrafts() {
  if (!editorAccount) return;
  const entries = new Map(drafts);
  const { diagram, isDirty, saveError } = useDiagramStore.getState();
  if (diagram && isDirty) {
    const { title, code, revision } = diagram;
    entries.set(diagram.id, { diagram: { title, code, revision }, saveError });
  }
  try {
    if (entries.size) sessionStorage.setItem(backupKey, JSON.stringify({ account: editorAccount, drafts: [...entries] }));
    else sessionStorage.removeItem(backupKey);
  } catch { /* Continue to keep the in-memory draft. */ }
}

export function hasUnsavedDrafts() {
  return useDiagramStore.getState().isDirty || drafts.size > 0;
}

function scheduleSave(get: () => DiagramStore) {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    get().saveDiagram();
  }, 1000);
}

/**
 * Insert (or replace) a `%%@ defaults <scope> ...` directive in `code`.
 * If a matching defaults line already exists, it is replaced in place;
 * otherwise we insert it directly after the diagram header (line 0).
 */
function upsertDefaultsAnnotation(
  code: string,
  scope: "node" | "edge",
  style: NodeStyleOverride | EdgeStyleOverride
): string {
  const lines = code.split("\n");
  const re = new RegExp(`^\\s*%%@\\s+defaults\\s+${scope}\\b`);
  const idx = lines.findIndex((l) => re.test(l));
  const isEmpty =
    !style ||
    Object.values(style).every((v) => v == null || v === "");
  if (isEmpty) {
    if (idx !== -1) lines.splice(idx, 1);
    return lines.join("\n");
  }
  const newLine = `    ${serializeAnnotation({ kind: "defaults", scope, style })}`;
  if (idx === -1) {
    lines.splice(1, 0, newLine);
  } else {
    lines[idx] = newLine;
  }
  return lines.join("\n");
}

export const useDiagramStore = create<DiagramStore>((set, get) => ({
  diagram: null,
  documentLoad: 0,
  diagrams: [],
  folders: [],
  sharedFolders: [],
  isDirty: false,
  syncState: "idle",
  error: null,
  saveError: null,
  migratedSidecars: { clearPositions: false, clearStyles: false },
  selectedNodeIds: [],
  selectedEdgeIds: [],
  undoStack: [],
  redoStack: [],
  canUndo: false,
  canRedo: false,
  _batchStartCode: undefined,

  beginBatch: () => {
    const { diagram } = get();
    if (!diagram) return;

    // Clear any pending undo debounce timer to prevent
    // a partial snapshot from being pushed mid-batch
    if (undoTimeout) {
      clearTimeout(undoTimeout);
      undoTimeout = null;
    }

    set({ _batchStartCode: diagram.code });
  },

  endBatch: () => {
    const { _batchStartCode, undoStack } = get();
    if (_batchStartCode !== undefined) {
      const newStack = [...undoStack, _batchStartCode].slice(-MAX_HISTORY);
      set({
        undoStack: newStack,
        redoStack: [],
        canUndo: true,
        canRedo: false,
        _batchStartCode: undefined,
      });
    }
  },

  setCode: (code: string) => {
    const { diagram, _batchStartCode } = get();
    if (!diagram || code === diagram.code) return;

    // Only push undo snapshots outside of batch operations
    if (_batchStartCode === undefined) {
      if (undoTimeout) {
        clearTimeout(undoTimeout);
      } else {
        const newStack = [...get().undoStack, diagram.code].slice(-MAX_HISTORY);
        set({ undoStack: newStack, redoStack: [], canUndo: true, canRedo: false });
      }
      undoTimeout = setTimeout(() => { undoTimeout = null; }, 500);
    }

    set({ diagram: { ...diagram, code }, isDirty: true, error: null });
    scheduleSave(get);
  },

  setTitle: (title: string) => {
    const { diagram } = get();
    if (!diagram) return;
    set({ diagram: { ...diagram, title }, isDirty: true });
    scheduleSave(get);
  },

  setGlobalNodeStyle: (style: NodeStyleOverride) => {
    const { diagram } = get();
    if (!diagram) return;
    const code = upsertDefaultsAnnotation(diagram.code, "node", style);
    get().setCode(code);
  },

  setGlobalEdgeStyle: (style: EdgeStyleOverride) => {
    const { diagram } = get();
    if (!diagram) return;
    const code = upsertDefaultsAnnotation(diagram.code, "edge", style);
    get().setCode(code);
  },

  setNodeStyle: (id: string, style: NodeStyleOverride) => {
    const { diagram } = get();
    if (!diagram) return;
    const graph = mermaidToGraph(diagram.code);
    if (!graph) return;
    const updated = {
      ...graph,
      nodes: graph.nodes.map((n) => (n.id === id ? { ...n, style } : n)),
    };
    const code = graphToMermaid(updated);
    get().setCode(code);
  },

  setEdgeStyle: (sourceTarget: string, style: EdgeStyleOverride) => {
    const { diagram } = get();
    if (!diagram) return;
    const graph = mermaidToGraph(diagram.code);
    if (!graph) return;
    const [source, target] = sourceTarget.split("->");
    const matches = graph.edges.filter((edge) => edge.source === source && edge.target === target);
    if (matches.length !== 1) return;
    const updated = {
      ...graph,
      edges: graph.edges.map((edge) => edge === matches[0] ? { ...edge, style } : edge),
    };
    const code = graphToMermaid(updated);
    get().setCode(code);
  },

  getCodeStyles: (): DiagramStyles => {
    const { diagram } = get();
    if (!diagram) return {};
    return stylesFromCode(diagram.code);
  },

  setSelectedNodeIds: (ids: string[]) => set({ selectedNodeIds: ids }),
  setSelectedEdgeIds: (ids: string[]) => set({ selectedEdgeIds: ids }),
  clearSelection: () => set({ selectedNodeIds: [], selectedEdgeIds: [] }),

  setSyncState: (syncState) => set({ syncState }),
  setError: (error) => set({ error }),

  flushSave: async () => {
    if (saveTimeout) {
      clearTimeout(saveTimeout);
      saveTimeout = null;
    }
    await get().saveDiagram();
  },

  undo: () => {
    const { diagram, undoStack, redoStack } = get();
    if (!diagram || undoStack.length === 0) return;

    // Flush any pending undo snapshot
    if (undoTimeout) {
      clearTimeout(undoTimeout);
      undoTimeout = null;
    }

    const prevCode = undoStack[undoStack.length - 1];
    const newUndoStack = undoStack.slice(0, -1);
    const newRedoStack = [...redoStack, diagram.code];

    set({
      diagram: { ...diagram, code: prevCode },
      undoStack: newUndoStack,
      redoStack: newRedoStack,
      canUndo: newUndoStack.length > 0,
      canRedo: true,
      isDirty: true,
    });
    scheduleSave(get);
  },

  redo: () => {
    const { diagram, undoStack, redoStack } = get();
    if (!diagram || redoStack.length === 0) return;

    const nextCode = redoStack[redoStack.length - 1];
    const newRedoStack = redoStack.slice(0, -1);
    const newUndoStack = [...undoStack, diagram.code];

    set({
      diagram: { ...diagram, code: nextCode },
      undoStack: newUndoStack,
      redoStack: newRedoStack,
      canUndo: true,
      canRedo: newRedoStack.length > 0,
      isDirty: true,
    });
    scheduleSave(get);
  },

  loadDiagram: async (id: string, discardDraft = false) => {
    const load = ++latestLoad;
    const confirmed = discardDraft ? get().diagram : null;
    if (discardDraft && get().diagram?.id === id) {
      if (saveTimeout) clearTimeout(saveTimeout);
      await pendingSave;
    }
    const res = await fetch(`/api/diagrams/${id}`);
    if (!res.ok) throw new Error(`Failed to load diagram (${res.status})`);
    const data = (await res.json()) as DiagramState;
    if (load !== latestLoad) return;
    if (confirmed && (get().diagram?.code !== confirmed.code || get().diagram?.title !== confirmed.title)) {
      return; // The confirmation applies only to the draft the user saw.
    }
    if (!discardDraft) {
      if (get().diagram?.id === id && get().isDirty) return;
      await get().flushSave();
    }
    if (load !== latestLoad) return;

    const previous = get();
    if (previous.diagram && previous.diagram.id !== id && previous.isDirty) {
      const { id, title, code, revision } = previous.diagram;
      drafts.set(id, { diagram: { title, code, revision }, saveError: previous.saveError });
    }
    if (undoTimeout) clearTimeout(undoTimeout);
    undoTimeout = null;

    // Project legacy styles into the editor without writing on open.
    const { code: migratedCode, clearPositions, clearStyles } = migrateSidecarDraft({
      code: data.code,
      positions: data.positions,
      styleOverrides: data.styleOverrides,
    });

    const cached = discardDraft ? undefined : drafts.get(id);
    const draft = cached?.diagram.title === data.title && cached.diagram.code === migratedCode ? undefined : cached;
    drafts.delete(id);
    const diagram: DiagramState = {
      ...data,
      code: migratedCode,
      ...(draft && { title: draft.diagram.title, code: draft.diagram.code, revision: draft.diagram.revision }),
      permission: data.permission ?? null,
    };

    set({
      diagram,
      migratedSidecars: { clearPositions, clearStyles },
      documentLoad: load,
      isDirty: !!draft,
      saveError: draft ? draft.saveError ?? "Recovered an unsaved draft. Review it and save." : null,
      syncState: "idle",
      _batchStartCode: undefined,
      selectedNodeIds: [],
      selectedEdgeIds: [],
      error: null,
      undoStack: [],
      redoStack: [],
      canUndo: false,
      canRedo: false,
    });
    backUpDrafts();
  },

  loadDiagrams: async () => {
    const res = await fetch("/api/diagrams");
    if (!res.ok) throw new Error("Failed to load diagrams");
    const diagrams = await res.json();
    set({ diagrams });
  },

  saveDiagram: async (keepalive = false) => {
    if (pendingSave) return pendingSave;
    const id = get().diagram?.id;
    if (!id || !get().isDirty) return;
    const account = editorAccount;

    const save = async () => {
      while (get().isDirty) {
        const { diagram, syncState, migratedSidecars } = get();
        if (!diagram || diagram.id !== id) return;
        if (!diagram.title.trim() || diagram.title.length > 200) {
          set({ saveError: "Enter a title between 1 and 200 characters." });
          return;
        }
        if (syncState !== "ai-streaming") set({ syncState: "saving" });
        const res = await fetch(`/api/diagrams/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: diagram.title,
            code: diagram.code,
            baseRevision: diagram.revision,
            ...(migratedSidecars.clearPositions && { positions: null }),
            ...(migratedSidecars.clearStyles && { styleOverrides: null }),
          }),
          keepalive,
        });
        if (!res.ok) {
          if (res.status === 409) throw new Error("Changed elsewhere. Download your draft before discarding it to load the latest version.");
          if (res.status === 403) throw new Error("You no longer have permission to save this diagram.");
          throw new Error(`Save failed (HTTP ${res.status}). You can retry or download your draft.`);
        }
        const saved: DiagramState = await res.json();
        const current = get().diagram;
        if (!current || current.id !== id || editorAccount !== account) return;
        set({
          diagram: {
            ...current, revision: saved.revision, updatedAt: saved.updatedAt,
            positions: saved.positions, styleOverrides: saved.styleOverrides,
          },
          migratedSidecars: { clearPositions: false, clearStyles: false },
          isDirty: current.title !== diagram.title || current.code !== diagram.code,
          saveError: null,
        });
        backUpDrafts();
      }
      void get().loadDiagrams().catch(() => {});
    };

    pendingSave = save().catch((err: unknown) => {
      if (editorAccount === account && get().diagram?.id === id) {
        set({ saveError: err instanceof Error ? err.message : "Save failed. Please retry." });
      }
    }).finally(() => {
      if (account !== editorAccount) return;
      pendingSave = undefined;
      if (get().syncState === "saving") set({ syncState: "idle" });
    });
    return pendingSave;
  },

  createDiagram: async (folderId?: string) => {
    const res = await fetch("/api/diagrams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    if (!res.ok) {
      throw new Error(res.status === 404 && folderId
        ? "This folder is no longer available. Choose another folder."
        : "Could not create the diagram. Please try again.");
    }
    const diagram = await res.json();
    if (!res.ok) throw new Error("Failed to create diagram");
    get().loadDiagrams();
    return diagram.id;
  },

  deleteDiagram: async (id: string) => {
    const res = await fetch(`/api/diagrams/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete diagram");
    drafts.delete(id);
    const { diagram } = get();
    if (diagram?.id === id) {
      set({ diagram: null, isDirty: false, saveError: null });
    }
    backUpDrafts();
    get().loadDiagrams();
  },

  moveDiagram: async (diagramId: string, folderId: string | null) => {
    const response = await fetch(`/api/diagrams/${diagramId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    if (!response.ok) return;
    const { diagram } = get();
    if (diagram?.id === diagramId) {
      set({ diagram: { ...diagram, folderId } });
    }
    get().loadDiagrams();
  },

  loadFolders: async () => {
    const res = await fetch("/api/folders");
    if (!res.ok) return;
    const data = await res.json();
    set({ folders: data.owned || [], sharedFolders: data.shared || [] });
  },

  loadSharedFolders: async () => {
    const res = await fetch("/api/folders");
    if (!res.ok) return;
    const data = await res.json();
    set({ folders: data.owned || [], sharedFolders: data.shared || [] });
  },

  createFolder: async (name?: string) => {
    const res = await fetch("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const folder = await res.json();
    get().loadFolders();
    return folder.id;
  },

  renameFolder: async (id: string, name: string) => {
    await fetch("/api/folders", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, name }),
    });
    get().loadFolders();
  },

  setFolderClient: async (id: string, clientId: string | null) => {
    await fetch("/api/folders", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, clientId }),
    });
    get().loadFolders();
  },

  deleteFolder: async (id: string) => {
    await fetch("/api/folders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    get().loadFolders();
    get().loadDiagrams();
  },
}));
