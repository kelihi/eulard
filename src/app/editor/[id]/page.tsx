"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { backUpDrafts, bindEditorAccount, getLocalDraft, hasUnsavedDrafts, useDiagramStore } from "@/stores/diagram-store";
import { downloadMermaidCode } from "@/lib/export";
import { useSession } from "next-auth/react";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { EditorLayout } from "@/components/editor/editor-layout";
import { ChatPanel } from "@/components/ai/chat-panel";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";

export default function EditorPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { data: session, status } = useSession();
  const account = session?.user.id ?? null;
  const loadDiagram = useDiagramStore((s) => s.loadDiagram);
  const diagram = useDiagramStore((s) => s.diagram);
  const documentLoad = useDiagramStore((s) => s.documentLoad);
  const [chatOpen, setChatOpen] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("eulard-sidebar-open");
      return stored !== null ? stored === "true" : true;
    }
    return true;
  });
  const [codeHidden, setCodeHidden] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("eulard-code-hidden") === "true";
    }
    return false;
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      localStorage.setItem("eulard-sidebar-open", String(next));
      return next;
    });
  }, []);

  const toggleCode = useCallback(() => {
    setCodeHidden((prev) => {
      const next = !prev;
      localStorage.setItem("eulard-code-hidden", String(next));
      return next;
    });
  }, []);

  const toggleChat = useCallback(() => {
    setChatOpen((prev) => {
      const next = !prev;
      // Focus the chat input when opening
      if (next) {
        setTimeout(() => {
          const textarea = document.querySelector<HTMLTextAreaElement>(
            '[data-chat-input="true"]'
          );
          textarea?.focus();
        }, 100);
      }
      return next;
    });
  }, []);

  useKeyboardShortcuts({
    onToggleSidebar: toggleSidebar,
    onToggleCode: toggleCode,
    onToggleChat: toggleChat,
  });

  useEffect(() => {
    if (status === "loading") return;
    bindEditorAccount(account);
    if (!account) {
      window.location.href = "/login";
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    loadDiagram(id)
      .then(() => { if (active) setLoading(false); })
      .catch((err) => {
        if (!active) return;
        // If the session is expired/invalid, redirect to login
        if (err?.message?.includes("401") && !getLocalDraft(id, account)) {
          window.location.href = "/login";
          return;
        }
        setError("Failed to load diagram. It may have been deleted or you don't have access.");
        setLoading(false);
      });

    // loadDiagram flushes before switching documents. Never send a previous
    // account's draft from an effect cleanup after authentication changes.
    return () => {
      active = false;
    };
  }, [id, account, status, loadDiagram, router]);

  // Save before full page unload (refresh, close tab, external navigation)
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedDrafts()) return;
      backUpDrafts();
      event.preventDefault();
      event.returnValue = true;
      void useDiagramStore.getState().saveDiagram(true);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  if (error) {
    const draft = getLocalDraft(id, account);
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-center space-y-4 max-w-md px-4">
          <p className="text-sm text-[var(--muted-foreground)]">{error}</p>
          {draft && (
            <button className="block mx-auto underline" onClick={() => downloadMermaidCode(draft.diagram.code, draft.diagram.title || "Unsaved diagram")}>
              Download your unsaved draft
            </button>
          )}
          <button
            onClick={() => router.replace("/")}
            className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-foreground)] rounded-lg hover:opacity-90 transition-opacity"
          >
            Go Home
          </button>
        </div>
      </div>
    );
  }

  if (loading || !diagram) {
    return (
      <div className="h-screen flex overflow-hidden">
        {/* Sidebar skeleton */}
        <div
          className={`shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out ${
            sidebarOpen ? "w-56" : "w-0"
          }`}
        >
          <div className="w-56 h-full bg-[var(--muted)] border-r border-[var(--border)]">
            <div className="px-4 py-3 border-b border-[var(--border)]">
              <div className="h-4 w-20 bg-[var(--border)] rounded animate-pulse" />
            </div>
            <div className="p-2 space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-8 bg-[var(--border)] rounded-lg animate-pulse" />
              ))}
            </div>
          </div>
        </div>
        {/* Main area skeleton */}
        <div className="flex-1 flex flex-col">
          <div className="h-11 border-b border-[var(--border)] px-4 flex items-center">
            <div className="h-4 w-40 bg-[var(--border)] rounded animate-pulse" />
          </div>
          <div className="flex-1 flex">
            <div className="flex-1 bg-[var(--muted)] p-4">
              <div className="space-y-2">
                {[85, 70, 90, 60, 75].map((w, i) => (
                  <div key={i} className="h-4 bg-[var(--border)] rounded animate-pulse" style={{ width: `${w}%` }} />
                ))}
              </div>
            </div>
            <div className="w-1 bg-[var(--border)]" />
            <div className="flex-1 flex items-center justify-center">
              <div className="h-32 w-48 bg-[var(--border)] rounded animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex overflow-hidden">
      <div
        className={`shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out ${
          sidebarOpen ? "w-56" : "w-0"
        }`}
      >
        <div className="w-56 h-full">
          <Sidebar />
        </div>
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          onToggleChat={toggleChat}
          chatOpen={chatOpen}
          onToggleSidebar={toggleSidebar}
          sidebarOpen={sidebarOpen}
          onToggleCode={toggleCode}
          codeHidden={codeHidden}
        />
        <div className="flex-1 flex overflow-hidden">
          <div className="flex-1 min-w-0">
            <ErrorBoundary>
              <EditorLayout key={documentLoad} codeHidden={codeHidden} />
            </ErrorBoundary>
          </div>
          {chatOpen && (
            <div className="w-80 shrink-0">
              <ErrorBoundary>
                <ChatPanel />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
