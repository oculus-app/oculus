import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LazyCodeEditor } from "@/components/code/LazyCodeEditor";
import { PaneCornerAction } from "@/components/tabs/PaneHeader";
import { MarkdownText } from "@/components/files/FileMarkdown";
import { MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { baseHref, prepare } from "@/components/markdown/embed/pagePrepare";
import { usePageHeight } from "@/components/markdown/embed/usePageHeight";
import { SandboxFrame } from "@/components/markdown/frame/SandboxFrame";
import { useKitBase } from "@/components/markdown/widget/useWidgetSources";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { fileView, fileViewProblem, type FileFace } from "@/lib/files/fileView";
import { readPreviewText, type PreviewSource } from "@/lib/files/preview";
import { isDark, subscribeDark } from "@/lib/ui/themes";
import { NoViewer } from "./NoViewer";
import { SkillHeader, splitSkillFrontmatter } from "./SkillHeader";

/** `children` once the file's text is read, the read's failure as itself. */
export function WithText({ source, name, children }: { source: PreviewSource; name: string; children: (text: string) => ReactNode }) {
  const text = useText(source);
  if (text.error) return <ReadError message={text.error} name={name} source={source} />;
  if (text.value == null) return <LoadingFill />;
  return <>{children(text.value)}</>;
}

function useText(source: PreviewSource): { value: string | null; error: string | null } {
  const [state, setState] = useState<{ key: string; value: string | null; error: string | null }>({ key: "", value: null, error: null });
  const key = `${source.kind}:${source.path}`;
  useEffect(() => {
    let live = true;
    readPreviewText(source).then(
      (value) => live && setState({ key, value, error: null }),
      (e) => live && setState({ key, value: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
    // `source` is identified by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { value: null, error: null };
}

/** What `file_view` answers for `path`, or its refusal. */
export function useFileFace(path: string): { face: FileFace | null; error: string | null } {
  const [state, setState] = useState<{ path: string; face: FileFace | null; error: string | null }>({ path: "", face: null, error: null });
  useEffect(() => {
    let live = true;
    fileView(path).then(
      ({ face }) => live && setState({ path, face, error: null }),
      (e) => live && setState({ path, face: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state.path === path ? state : { face: null, error: null };
}

/** Text in the read-only code viewer: with its grammar for source code,
 *  with none for plain text. */
export function CodeView({ text, name, grammar }: { text: string; name: string; grammar: boolean }) {
  return (
    <div className="min-h-0 flex-1" data-selectable>
      <LazyCodeEditor text={text} filename={grammar ? name : ""} readOnly label={name} />
    </div>
  );
}

/** Markdown as a library file renders, and a `SKILL.md`'s frontmatter as a
 *  header above it rather than as a stray rule and text. */
export function PreviewMarkdown({ text }: { text: string }) {
  const { fields, body } = useMemo(() => splitSkillFrontmatter(text), [text]);
  return <MarkdownText text={body} components={MD_COMPONENTS} header={fields && <SkillHeader fields={fields} />} />;
}

/** A spreadsheet with no parsed text of its own: the text tables
 *  `file_view` makes of it, one per sheet. */
export function SheetText({ path, name }: { path: string; name: string }) {
  const { face, error } = useFileFace(path);
  if (error) return <ReadError message={fileViewProblem(error)} name={name} source={{ kind: "library", path }} />;
  if (!face) return <LoadingFill />;
  if (face.type !== "markdown") return <NoViewer name={name} source={{ kind: "library", path }} />;
  return <MarkdownText text={face.text} components={MD_COMPONENTS} />;
}

/** A name no kind claims: text when `file_view` finds it reads as such, in
 *  the code viewer with no grammar, and the no-viewer page otherwise. */
export function AskedFile({ path, name, actions }: { path: string; name: string; actions?: ReactNode }) {
  const { face, error } = useFileFace(path);
  const source: PreviewSource = { kind: "library", path };
  if (error) return <ReadError message={fileViewProblem(error)} name={name} source={source} />;
  if (!face) return <LoadingFill />;
  if (face.type !== "text") return <NoViewer name={name} source={source} />;
  return (
    <>
      <WithText source={source} name={name}>{(text) => <CodeView text={text} name={name} grammar={false} />}</WithText>
      {actions && <PaneCornerAction>{actions}</PaneCornerAction>}
    </>
  );
}

/**
 * An HTML page run live in the reply's sandboxed frame, its base the file's
 * folder so relative links and pictures resolve. The frame takes the height
 * the page reports (`usePageHeight`, as a reply's page does), at least the
 * pane's, so the pane's scroll is the page's and nothing scrolls inside it.
 */
export function Page({ path, html, name }: { path: string; html: string; name: string }) {
  const dataDir = useDataDir();
  const dark = useSyncExternalStore(subscribeDark, isDark);
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => (dataDir ? prepare(html, baseHref(dataDir, path), dark, true) : null), [dataDir, html, path, dark]);
  const kit = useKitBase();
  const height = usePageHeight(frame, doc);
  if (kit?.error)
    return (
      <div className="px-6 py-5">
        <Alert variant="destructive">
          <AlertDescription className="text-[13px]">Couldn't show {name}: {kit.error}</AlertDescription>
        </Alert>
      </div>
    );
  if (!doc || !kit?.base) return <LoadingFill />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <SandboxFrame
        frameRef={frame}
        doc={doc}
        kitBase={kit.base}
        title={name}
        style={{ height }}
        className="block min-h-full w-full border-0 bg-card"
      />
    </div>
  );
}

export function ReadError({ message, name, source }: { message: string; name: string; source: PreviewSource }) {
  // A binary under a text name: say so the way any unpreviewable file does.
  if (/not a text file|invalid utf-8|stream did not contain valid UTF-8/i.test(message)) return <NoViewer name={name} source={source} />;
  return (
    <div className="px-6 py-5">
      <Alert variant="destructive">
        <AlertDescription className="text-[13px]">Couldn't read {name}: {message}</AlertDescription>
      </Alert>
    </div>
  );
}
