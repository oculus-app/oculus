import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowsOutSimple } from "@phosphor-icons/react";
import { Lightbox } from "@/components/ui/lightbox/Lightbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useBoxWidth } from "@/hooks/ui/useBoxWidth";
import { fitLesson, layoutLesson, mapSteps, STATUS_WORD, type LessonLayout, type LessonMapData, type MapStep, type NodeStatus } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { StepIcon } from "./stepIcons";

/** Only the current step takes colour; the rest tell their status by mark. */
const BOX: Record<NodeStatus, string> = {
  todo: "border border-muted-foreground/40 bg-card",
  current: "border-2 border-brand bg-brand-muted",
  passed: "border border-muted-foreground/40 bg-card",
  told: "border border-muted-foreground/40 bg-card",
  skipped: "border border-dashed border-muted-foreground/40 bg-surface text-muted-foreground",
};

const after = (needs: number[]) => `after ${needs.join(", ")}`;

/** The map as a picture: arrows under a box per step, in teaching order. */
function Drawing({ layout }: { layout: LessonLayout }) {
  const head = `lesson-head-${useId().replace(/\W/g, "")}`;
  const { width, height, box } = layout;
  return (
    <div role="list" aria-label="Lesson map" className="relative mx-auto shrink-0" style={{ width, height }}>
      <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" className="absolute inset-0 text-muted-foreground/80">
        <defs>
          <marker id={head} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0 0 8 3 0 6Z" fill="currentColor" />
          </marker>
        </defs>
        {layout.arrows.map((d, i) => (
          <path key={i} d={d} stroke="currentColor" strokeWidth="1.25" markerEnd={`url(#${head})`} />
        ))}
      </svg>
      {layout.boxes.map(({ node, needs, meta, x, y }) => (
        <div
          key={node.id}
          role="listitem"
          data-status={node.status}
          className={cn("absolute flex items-center rounded-md px-3", BOX[node.status])}
          style={{ left: x, top: y, width: box.width, height: box.height }}
        >
          <div className="flex w-full items-start gap-2">
            <StepIcon status={node.status} size={14} className="mt-px" />
            <div data-map-text className="min-w-0">
              <div className="text-xs leading-4 font-semibold break-words">{node.label}</div>
              <div className={cn("text-[10.5px] leading-3.5 tabular-nums", node.status === "current" ? "font-semibold text-brand" : "text-muted-foreground")}>
                {meta}
                <span className="sr-only">
                  {node.status === "todo" && ` · ${STATUS_WORD.todo}`}
                  {needs.length > 0 && ` · ${after(needs)}`}
                </span>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The map where no drawing fits: its steps in teaching order. A step says what
 *  it comes after only where that isn't just the step above it. */
function Steps({ steps }: { steps: MapStep[] }) {
  return (
    <div role="list" aria-label="Lesson map" className="flex flex-col">
      {steps.map(({ node, n, needs, goal }) => {
        const told = [
          goal && "Goal",
          node.status !== "todo" && STATUS_WORD[node.status],
          needs.length > 0 && !(needs.length === 1 && needs[0] === n - 1) && after(needs),
        ].filter(Boolean);
        return (
          <div
            key={node.id}
            role="listitem"
            data-status={node.status}
            className={cn(
              "flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs leading-4",
              node.status === "current" && "bg-brand-muted",
              node.status === "skipped" && "text-muted-foreground",
            )}
          >
            <StepIcon status={node.status} size={14} className="mt-px" />
            <span className="min-w-[1ch] text-muted-foreground tabular-nums">{n}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium break-words">{node.label}</div>
              {node.status === "todo" && <span className="sr-only">{STATUS_WORD.todo}</span>}
              {told.length > 0 && (
                <div className={cn("text-[10.5px] leading-3.5", node.status === "current" ? "font-semibold text-brand" : "text-muted-foreground")}>
                  {told.join(" · ")}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A reply's lesson map: the drawing where it fits the column, else its steps as
 * a list, and either way the drawing opens large. `source` is the block, which
 * a copy takes.
 */
export function LessonMap({ map, source, footer }: { map: LessonMapData; source: string; footer?: ReactNode }) {
  const [column, width] = useBoxWidth();
  const [open, setOpen] = useState(false);
  const layout = useMemo(() => fitLesson(map, width), [map, width]);
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border bg-card">
      <div data-md={`~~~tutor-map\n${source}\n~~~`} className="group relative px-3 py-5">
        <div ref={column} className="flex flex-col">
          {layout ? <Drawing layout={layout} /> : <Steps steps={mapSteps(map)} />}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open map"
              className="absolute top-1.5 right-1.5 cursor-pointer rounded-full border border-border bg-card/90 p-1.5 text-muted-foreground opacity-0 shadow-xs backdrop-blur-sm transition-opacity will-change-[opacity] hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            >
              <ArrowsOutSimple size={13} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Open map</TooltipContent>
        </Tooltip>
      </div>
      {footer}
      <LessonMapViewer map={map} open={open} onOpenChange={setOpen} />
    </div>
  );
}

/** A map opened large, to pan and zoom. */
export function LessonMapViewer({
  map,
  open,
  onOpenChange,
}: {
  map: LessonMapData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const layout = useMemo(() => layoutLesson(map), [map]);
  return (
    <Lightbox
      size={{ width: layout.width, height: layout.height }}
      open={open}
      onOpenChange={onOpenChange}
      title="Lesson map"
      // `body` disables selection app-wide; a step's words opt back in.
      scrollerClassName="[&_[data-map-text]]:cursor-text [&_[data-map-text]]:select-text"
      selectableSelector="[data-map-text]"
    >
      <Drawing layout={layout} />
    </Lightbox>
  );
}
