import { useState, type ReactNode } from "react";
import { Code, Eye } from "@phosphor-icons/react";
import { PaneToolbar } from "@/components/tabs/PaneHeader";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** A picture or page shown as itself, or its text. */
export type PreviewFace = "view" | "source";

/** The face shown for `path`, back to the file itself whenever the path
 *  changes under the same page. */
export function usePreviewFace(path: string): [PreviewFace, (face: PreviewFace) => void] {
  const [held, setHeld] = useState<{ path: string; face: PreviewFace }>({ path, face: "view" });
  return [held.path === path ? held.face : "view", (face) => setHeld({ path, face })];
}

/** The Preview/Source switch for a picture or page, in a header row. */
export function FaceToggle({ value, onChange }: { value: PreviewFace; onChange: (v: PreviewFace) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as PreviewFace)}
      variant="outline"
      size="sm"
      className="shrink-0 text-[11px]"
    >
      <ToggleGroupItem value="view" aria-label="Show the file" className="h-6 gap-1 px-2 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
        <Eye size={11} /> Preview
      </ToggleGroupItem>
      <ToggleGroupItem value="source" aria-label="Show its source" className="h-6 gap-1 px-2 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
        <Code size={11} /> Source
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The toolbar row under a page's header for a file with two faces
 *  (`hasFaces`): the viewer's own controls (`tools`, the slot
 *  `PreviewChrome` hands it), the switch, then the host's `end` controls.
 *  The file page and `/preview` share it. */
export function FacesToolbar({ value, onChange, end, tools }: {
  value: PreviewFace;
  onChange: (v: PreviewFace) => void;
  end?: ReactNode;
  tools?: (el: HTMLElement | null) => void;
}) {
  return (
    <PaneToolbar
      end={
        <>
          {tools && <div ref={tools} className="flex items-center gap-0.5 text-xs text-muted-foreground empty:hidden" />}
          <FaceToggle value={value} onChange={onChange} />
          {end}
        </>
      }
    />
  );
}
