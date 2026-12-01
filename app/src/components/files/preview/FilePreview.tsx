import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Code, Eye } from "@phosphor-icons/react";
import { LazyCodeEditor } from "@/components/code/LazyCodeEditor";
import { fileMarkdownPlugins } from "@/components/files/FileMarkdown";
import { MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { baseHref, prepare } from "@/components/markdown/embed/pagePrepare";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { previewKind, readPreviewText, type PreviewSource } from "@/lib/files/preview";
import { hasMath, normalizeMath } from "@/lib/markdown/math";
import { useMathsReady } from "@/lib/maths";
import { isDark, subscribeDark } from "@/lib/ui/themes";
import { NoPreview } from "./NoPreview";
import { SkillHeader, splitSkillFrontmatter } from "./SkillHeader";

/** A picture or page shown as itself, or its text. */
export type PreviewFace = "view" | "source";

/**
 * One file, read-only, in the viewer its name calls for (`previewKind`):
 * markdown rendered as a library file is, a picture as an `<img>` (an SVG's
 * scripts never run), an HTML page in the chat's sandboxed frame, anything
 * textual in `CodeEditor`, and a "No preview" state for the rest. A picture
 * or page from a skill shows as its text: the asset protocol reaches only
 * the data dir. Chrome-free; the host owns the header and `face`.
 */
export function FilePreview({ source, name, face = "view" }: { source: PreviewSource; name: string; face?: PreviewFace }) {
  const kind = previewKind(name);
  const visual = (kind === "picture" || kind === "page") && source.kind === "library";
  const needsText = kind === "markdown" || kind === "code" || (kind === "page" && (face === "view" || !visual)) || (kind === "picture" && (face === "source" || !visual));
  const text = useText(source, needsText);

  if (kind === "none") return <NoPreview name={name} source={source} />;
  if (kind === "picture" && visual && face === "view") return <Picture path={source.path} name={name} />;
  if (text.error) return <ReadError message={text.error} name={name} source={source} />;
  if (text.value == null) return <LoadingFill />;
  if (kind === "markdown") return <PreviewMarkdown text={text.value} />;
  if (kind === "page" && visual && face === "view") return <Page path={source.path} html={text.value} name={name} />;
  return (
    <div className="min-h-0 flex-1" data-selectable>
      <LazyCodeEditor text={text.value} filename={name} readOnly label={name} />
    </div>
  );
}

/** Whether `name` has a rendered face and a source face to switch between. */
export function hasFaces(name: string, source: PreviewSource): boolean {
  const kind = previewKind(name);
  return source.kind === "library" && (kind === "picture" || kind === "page");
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

function useText(source: PreviewSource, on: boolean): { value: string | null; error: string | null } {
  const [state, setState] = useState<{ key: string; value: string | null; error: string | null }>({ key: "", value: null, error: null });
  const key = `${source.kind}:${source.path}`;
  useEffect(() => {
    if (!on) return;
    let live = true;
    setState({ key, value: null, error: null });
    readPreviewText(source).then(
      (value) => live && setState({ key, value, error: null }),
      (e) => live && setState({ key, value: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
    // `source` is identified by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);
  return state.key === key ? state : { value: null, error: null };
}

/** Markdown as a library file renders, and a `SKILL.md`'s frontmatter as a
 *  header above it rather than as a stray rule and text. */
function PreviewMarkdown({ text }: { text: string }) {
  useMathsReady();
  const { fields, body } = useMemo(() => splitSkillFrontmatter(text), [text]);
  const math = hasMath(body);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <article data-selectable className="markdown-body mx-auto w-full max-w-4xl px-6 py-5">
        {fields && <SkillHeader fields={fields} />}
        <ReactMarkdown {...fileMarkdownPlugins(body)} components={MD_COMPONENTS}>
          {math ? normalizeMath(body) : body}
        </ReactMarkdown>
      </article>
    </div>
  );
}

function Picture({ path, name }: { path: string; name: string }) {
  const dataDir = useDataDir();
  const [failed, setFailed] = useState(false);
  if (!dataDir) return <LoadingFill />;
  if (failed) return <ReadError message="The picture didn't load." name={name} source={{ kind: "library", path }} />;
  return (
    <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto px-6 py-5">
      <img
        src={convertFileSrc(`${dataDir}/${path}`)}
        alt={name}
        onError={() => setFailed(true)}
        className="max-w-full rounded-lg border border-border bg-card"
      />
    </div>
  );
}

function Page({ path, html, name }: { path: string; html: string; name: string }) {
  const dataDir = useDataDir();
  const dark = useSyncExternalStore(subscribeDark, isDark);
  const doc = useMemo(() => (dataDir ? prepare(html, baseHref(dataDir, path), dark) : null), [dataDir, html, path, dark]);
  if (!doc) return <LoadingFill />;
  return (
    <div className="flex min-h-0 flex-1 p-4">
      <iframe
        // Never `allow-same-origin`: the page would get the app's origin and the Tauri IPC.
        sandbox="allow-scripts"
        srcDoc={doc}
        title={name}
        className="min-h-0 w-full flex-1 rounded-lg border border-border bg-card"
      />
    </div>
  );
}

function ReadError({ message, name, source }: { message: string; name: string; source: PreviewSource }) {
  // A binary under a text name: say so the way any unpreviewable file does.
  if (/not a text file|invalid utf-8|stream did not contain valid UTF-8/i.test(message)) return <NoPreview name={name} source={source} />;
  return (
    <div className="px-6 py-5">
      <Alert variant="destructive">
        <AlertDescription className="text-[13px]">Couldn't read {name}: {message}</AlertDescription>
      </Alert>
    </div>
  );
}
