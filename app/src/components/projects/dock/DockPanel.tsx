import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowSquareOut, Minus } from "@phosphor-icons/react";
import { Composer } from "@/components/harness/composer/Composer";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { JumpToLatest } from "@/components/harness/timeline/JumpToLatest";
import { Timeline } from "@/components/harness/timeline/Timeline";
import { useComposerSelection } from "@/components/harness/threads/useComposerSelection";
import { useThreadActions } from "@/components/harness/threads/useThreadActions";
import { ProviderMark } from "@/components/icons/ProviderMark";
import { parseSubjectParam } from "@/components/projects/tasks/taskViews";
import { useTabId } from "@/components/tabs/TabContext";
import { FloatingFrame, FRAME_BUTTON } from "@/components/ui/layout/FloatingFrame";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRateLimits } from "@/hooks/agents/useRateLimits";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { useStickToBottom } from "@/hooks/ui/useStickToBottom";
import { chatHref, parseUsage, type ChatScope } from "@/lib/harness";
import { DOCK_MIN, dockBounds, drawnDockBox } from "@/lib/planning/dockBox";
import {
  buildDockContext,
  dockPageSubjectId,
  dockPlaceholder,
  dockSeesLine,
} from "@/lib/planning/dockContext";
import { shortcut } from "@/lib/platform";
import { draftKey } from "@/stores/chat/draftStore";
import { itemsFor, useHarnessStore } from "@/stores/chat/harnessStore";
import { EMPTY_SELECTED, useDockStore } from "@/stores/planning/dockStore";
import { DockThreadMenu } from "./DockThreadMenu";
import { useDockPane } from "./useDockPane";

/** The composer's new-chat draft, one for the dock. */
const DRAFT = "tasks-dock";

/**
 * The open dock: a floating panel (`FloatingFrame`) over the Tasks pane, on a
 * real chat thread. The timeline scrolls inside it; its foot is Chat's
 * composer in `compact`, sending through `useThreadActions` as every chat
 * surface does, so the model and level are the composer's. A send with no
 * thread starts one filed under the page's `?subject=`, else general.
 */
export function DockPanel({
  layer,
  autoFocus,
  onMinimise,
}: {
  /** The layer over the pane that the panel floats in. */
  layer: HTMLElement | null;
  /** Take the keyboard on mount: only when a click or ⌘J opened it. */
  autoFocus: boolean;
  onMinimise: () => void;
}) {
  const store = useHarnessStore;
  const paneId = useTabId();
  const threadId = useDockStore((s) => s.threadId);
  const saved = useDockStore((s) => s.box);
  const page = useDockStore((s) => s.page[paneId] ?? null);
  const selected = useDockStore((s) => s.selected[paneId] ?? EMPTY_SELECTED);
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const panelRef = useRef<HTMLDivElement>(null);

  const items = useHarnessStore((s) => itemsFor(threadId, s.items));
  const running = useHarnessStore((s) => (threadId != null && s.live[threadId]?.running) || false);
  const thread = useHarnessStore((s) => s.threads.find((t) => t.id === threadId) ?? null);
  const subjects = useHarnessStore((s) => s.subjects);
  const { selection, refused, switchFrom, locked } = useComposerSelection(thread);
  const usage = useMemo(() => parseUsage(thread), [thread]);
  const rateLimits = useRateLimits(selection.provider);
  const [restore, setRestore] = useState<{ text: string; n: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handBack = useCallback((text: string) => setRestore((r) => ({ text, n: (r?.n ?? 0) + 1 })), []);

  // The page's subject (`?subject=`, or the open project/task's), which a new thread is filed under.
  const [params] = useSearchParams();
  const scoped = parseSubjectParam(params.get("subject"));
  const candidateSubjectId = typeof scoped === "number" ? scoped : dockPageSubjectId(page);
  const subjectId =
    candidateSubjectId != null && subjects.some((s) => s.id === candidateSubjectId) ? candidateSubjectId : null;
  const chatScope: ChatScope = subjectId ?? "general";

  // `touchThread` only patches a thread the store's list holds; a deleted
  // thread the dock still names is dropped.
  useEffect(() => {
    store.getState().loadThreads();
    void store.getState().loadSubjects();
    void useDockStore.getState().prune().catch(() => {});
  }, [store]);
  // Its rows stay read while the panel shows them; a run goes on without it.
  useEffect(() => {
    if (threadId == null) return;
    void store.getState().hold(threadId);
    return () => {
      store.getState().unhold(threadId);
      store.getState().release(threadId);
    };
  }, [store, threadId]);

  const { send, onStop, onResume, onForceStop, onProvider, onModel, onReasoning, questions, pending } = useThreadActions({
    threadId: () => threadIdRef.current,
    draftKey: () => DRAFT,
    selection,
    onRestore: handBack,
    onCreated: (id) => useDockStore.getState().started(id),
  });
  const onSend = useCallback(
    (text: string) => {
      setError(null);
      const fresh = threadIdRef.current == null;
      void send(text, () => {
        // Read live at send time so filters and selections made mid-thread apply.
        const s = useDockStore.getState();
        const context = buildDockContext(s.page[paneId] ?? null, s.selected[paneId] ?? EMPTY_SELECTED);
        return { chatScope, context };
      }).then((refused) => {
        // On a thread the refusal is a row in its timeline; a new chat has none.
        if (refused == null || !fresh) return;
        setError(refused);
        handBack(text);
      });
    },
    [send, paneId, chatScope, handBack],
  );

  const empty = items.length === 0 && !running;
  const scroll = useStickToBottom(threadId, !empty, running, items);
  useScrollFade(scroll.outer, "y", !empty);

  const pane = useDockPane(layer, true);
  const hasBar = selected.length > 0;
  const dockPane = useMemo(() => (pane ? { ...pane, hasBar } : null), [pane, hasBar]);
  const box = dockPane && drawnDockBox(saved, dockPane);
  // The box takes the keyboard once the panel is first drawn: hidden until
  // its pane is measured, it can hold no focus at mount.
  const focusOnce = useRef(autoFocus);
  const drawn = box != null;
  useLayoutEffect(() => {
    if (!drawn || !focusOnce.current) return;
    focusOnce.current = false;
    focusTextBox(panelRef.current);
  }, [drawn]);
  const key = shortcut("mod+J");
  const title = thread?.title || "New chat";
  const sees = useMemo(() => dockSeesLine(page, selected.length), [page, selected.length]);
  const placeholder = dockPlaceholder(page, selected.length, threadId != null);

  return (
    <FloatingFrame
      ref={panelRef}
      role="dialog"
      aria-label="Chat about your tasks"
      data-dock="open"
      data-state="open"
      box={box ?? { x: 0, y: 0, w: 0, h: 0 }}
      bounds={dockPane ? dockBounds(dockPane) : { width: 0, height: 0, top: 0, bottom: 0 }}
      min={DOCK_MIN}
      onPlace={(to) => useDockStore.getState().setBox(to)}
      onReset={() => useDockStore.getState().setBox(null)}
      // Not measured yet (the pane is behind another tab): drawn nowhere.
      style={box ? undefined : { visibility: "hidden" }}
      className="z-30"
      head={
        <>
          <div className="min-w-0 flex-1">
            <DockThreadMenu title={title} onClosed={() => focusTextBox(panelRef.current)} />
            {sees && (
              <p data-dock-sees title={sees.title} className="truncate text-[11px] leading-tight text-muted-foreground">
                {sees.text}
              </p>
            )}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              {threadId == null ? (
                <button type="button" aria-label="Open in Chat" disabled className={FRAME_BUTTON}>
                  <ArrowSquareOut size={15} />
                </button>
              ) : (
                <Link to={chatHref(threadId, thread?.title)} aria-label="Open in Chat" className={FRAME_BUTTON}>
                  <ArrowSquareOut size={15} />
                </Link>
              )}
            </TooltipTrigger>
            <TooltipContent>Open in Chat</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Minimise" onClick={onMinimise} className={FRAME_BUTTON}>
                <Minus size={15} />
              </button>
            </TooltipTrigger>
            <TooltipContent>Minimise · {key}</TooltipContent>
          </Tooltip>
        </>
      }
    >
      {/* `overflow-y: scroll` keeps the scrollbar's gutter, so a fold opening
          never narrows the column. The timeline's one scroller: the page
          behind keeps its own. */}
      <div className="relative min-h-0 flex-1">
        <div ref={scroll.outer} className="h-full overflow-x-hidden overflow-y-scroll pr-0.5 pl-2">
          <div ref={scroll.inner} className="min-w-0 pt-1 pb-4">
            {empty ? (
              <div className="flex flex-col items-center gap-2 px-6 pt-24 text-center">
                <ProviderMark provider={selection.provider} className="size-5" />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  It moves, tags and plans tasks as cards you apply.
                </p>
              </div>
            ) : (
              <Timeline items={items} threadId={threadId} running={running} questions={questions} pending={pending} />
            )}
          </div>
        </div>
        <JumpToLatest show={scroll.showJump} onClick={scroll.scrollToBottom} />
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
        <Composer
          compact
          draftKey={draftKey(threadId, DRAFT)}
          provider={selection.provider}
          model={selection.model}
          reasoning={selection.effort}
          locked={locked}
          refused={refused}
          switchFrom={switchFrom}
          subjects={subjects}
          subjectId={subjectId}
          running={running}
          usage={usage}
          rateLimits={rateLimits}
          restore={restore}
          onRestored={() => setRestore(null)}
          onProvider={onProvider}
          onModel={onModel}
          onReasoning={onReasoning}
          onSend={onSend}
          onStop={onStop}
          onResume={onResume}
          onForceStop={onForceStop}
          threadId={threadId}
          placeholder={placeholder}
        />
        {error && (
          <p role="alert" className="px-0.5 text-[11px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </FloatingFrame>
  );
}
