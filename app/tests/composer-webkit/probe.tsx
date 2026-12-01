// Stands in for the composer's editor module in the spec's bundle: renders the
// editor `editor.ts` names and puts its handle and each `onEdit` on `window`.
import { useCallback, type ComponentProps, type Ref } from "react";
import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { Editor } from "./editor";

export type { ComposerEditorProps } from "@/components/harness/composer/editor/ComposerEditor";

export interface Edit {
  text: string;
  caret: number;
  masked: string;
  skills: string[];
}

const w = window as unknown as { __handle: MentionInputHandle | null; __edits: Edit[] };
w.__handle = null;
w.__edits = [];

export function ComposerEditor(props: ComponentProps<typeof Editor>) {
  const { ref, onEdit } = props;
  const capture = useCallback(
    (handle: MentionInputHandle | null) => {
      if (handle) w.__handle = handle;
      if (typeof ref === "function") ref(handle);
      else if (ref) (ref as { current: MentionInputHandle | null }).current = handle;
    },
    [ref],
  );
  return (
    <Editor
      {...props}
      ref={capture as Ref<MentionInputHandle>}
      onEdit={(text, caret, masked, skills, anchor) => {
        w.__edits.push({ text, caret, masked, skills });
        onEdit(text, caret, masked, skills, anchor);
      }}
    />
  );
}
