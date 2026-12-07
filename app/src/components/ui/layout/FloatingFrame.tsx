import { useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { DotsSixVertical } from "@phosphor-icons/react";
import { capturePress, useFrameDrag } from "@/hooks/gestures/useFrameDrag";
import { dragBox, HANDLES, type Bounds, type Box, type Handle, type Size } from "@/lib/ui/floatingBox";
import { cn } from "@/lib/utils";

/** A round 28px button in a frame's header. */
export const FRAME_BUTTON =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-40";

/** Each grip: a 6px edge strip 12px in from the corners, or a 12px corner. */
const GRIP: Record<Handle, string> = {
  n: "inset-x-3 top-0 h-1.5 cursor-ns-resize",
  s: "inset-x-3 bottom-0 h-1.5 cursor-ns-resize",
  e: "inset-y-3 right-0 w-1.5 cursor-ew-resize",
  w: "inset-y-3 left-0 w-1.5 cursor-ew-resize",
  nw: "left-0 top-0 size-3 cursor-nwse-resize",
  ne: "right-0 top-0 size-3 cursor-nesw-resize",
  sw: "bottom-0 left-0 size-3 cursor-nesw-resize",
  se: "bottom-0 right-0 size-3 cursor-nwse-resize",
};

/** The line a grip lights along the frame's own edge: 2px on an edge, a short
 *  L of both edges on a corner. `ResizeHandle`'s seam is fainter, which
 *  vanishes on a popover's edge. */
const LINE: Record<Handle, string> = {
  n: "after:inset-x-0 after:top-0 after:h-0.5 after:rounded-full",
  s: "after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full",
  e: "after:inset-y-0 after:right-0 after:w-0.5 after:rounded-full",
  w: "after:inset-y-0 after:left-0 after:w-0.5 after:rounded-full",
  nw: "after:left-0 after:top-0 after:size-3 after:rounded-tl-xl after:border-t-2 after:border-l-2",
  ne: "after:right-0 after:top-0 after:size-3 after:rounded-tr-xl after:border-t-2 after:border-r-2",
  sw: "after:left-0 after:bottom-0 after:size-3 after:rounded-bl-xl after:border-b-2 after:border-l-2",
  se: "after:right-0 after:bottom-0 after:size-3 after:rounded-br-xl after:border-b-2 after:border-r-2",
};
const LIT_EDGE = "hover:after:bg-brand/70 data-[drag]:after:bg-brand";
const LIT_CORNER = "hover:after:border-brand/70 data-[drag]:after:border-brand";

/** What does not start a move: the header's own controls. */
const NO_MOVE = "button, a, input, [data-no-move]";

/**
 * A panel floating inside its pane (side windows, the Tasks chat dock): a
 * `popover` card dragged by its header and resized from any edge or corner
 * (`dragBox` in `lib/ui/floatingBox.ts`), whose edge under the pointer lights.
 * Drags read pointer deltas against layout pixels, which page zoom does not
 * scale, and the box is handed to `onPlace` once, when a drag ends. The
 * caller decides where it is drawn (`box`) and keeps the pane's `bounds`.
 */
export function FloatingFrame({
  ref,
  box,
  bounds,
  min,
  onPlace,
  onReset,
  head,
  children,
  className,
  style,
  ...rest
}: {
  ref?: Ref<HTMLDivElement>;
  box: Box;
  bounds: Bounds;
  min: Size;
  /** A drag ended somewhere new. */
  onPlace: (box: Box) => void;
  /** A double-click on the header's move area. */
  onReset?: () => void;
  /** The header's contents, after the grip dots. */
  head: ReactNode;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "children">) {
  // The box while a drag is on, and the grip it is on.
  const [moving, setMoving] = useState<{ by: Handle | "move"; box: Box } | null>(null);
  const drag = useRef<{ by: Handle | "move"; x: number; y: number; from: Box; to: Box } | null>(null);
  const latest = useRef({ bounds, min, onPlace });
  latest.current = { bounds, min, onPlace };
  const drawn = moving?.box ?? box;

  const grab = (by: Handle | "move") => (e: ReactPointerEvent) => {
    if (capturePress(e)) drag.current = { by, x: e.clientX, y: e.clientY, from: drawn, to: drawn };
  };
  useFrameDrag({
    active: () => !!drag.current,
    move: ({ clientX, clientY }) => {
      const d = drag.current!;
      const { bounds, min } = latest.current;
      d.to = dragBox(d.from, d.by, clientX - d.x, clientY - d.y, bounds, min);
      setMoving({ by: d.by, box: d.to });
    },
    end: () => {
      const d = drag.current!;
      drag.current = null;
      setMoving(null);
      if (d.to !== d.from) latest.current.onPlace(d.to);
    },
  });

  return (
    <div
      ref={ref}
      data-select-scope
      {...rest}
      style={{ ...style, left: drawn.x, top: drawn.y, width: drawn.w, height: drawn.h }}
      className={cn(
        "popup-motion pointer-events-auto absolute flex flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-lg [--popup-origin:bottom_right] will-change-[opacity,scale]",
        className,
      )}
    >
      <div
        data-frame-head
        className="flex shrink-0 cursor-grab items-center gap-1.5 border-b border-border-subtle py-1.5 pl-2 pr-1.5 active:cursor-grabbing"
        onPointerDown={(e) => {
          if (!(e.target as Element).closest(NO_MOVE)) grab("move")(e);
        }}
        onDoubleClick={(e) => {
          if (onReset && !(e.target as Element).closest(NO_MOVE)) onReset();
        }}
      >
        <DotsSixVertical size={14} className="shrink-0 text-muted-foreground" />
        {head}
      </div>
      {children}
      {HANDLES.map((handle) => (
        <div
          key={handle}
          aria-hidden
          data-grip={handle}
          data-drag={moving?.by === handle ? "" : undefined}
          onPointerDown={grab(handle)}
          className={cn(
            "absolute after:pointer-events-none after:absolute after:border-transparent after:transition-colors",
            GRIP[handle],
            LINE[handle],
            handle.length === 2 ? LIT_CORNER : LIT_EDGE,
          )}
        />
      ))}
    </div>
  );
}
