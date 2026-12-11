import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { isValidElement, memo } from "react";
import { ArrowDown, CaretRight } from "@phosphor-icons/react";
import { CitationCode } from "@/components/markdown/Citation";
import { CanvasVideoCard } from "@/components/markdown/embed/CanvasVideoCard";
import { EmbedVideoCard } from "@/components/markdown/embed/EmbedVideoCard";
import { WebVideoCard } from "@/components/markdown/embed/WebVideoCard";
import { FileChip } from "@/components/markdown/FileChip";
import { CodeBlock } from "@/components/markdown/CodeBlock";
import { HighlightedCode } from "@/components/markdown/HighlightedCode";
import { ReferenceLink } from "@/components/markdown/ReferenceLink";
import { Mermaid } from "@/components/markdown/Mermaid";
import { TutorBlock, TutorFenceNaming } from "@/components/harness/tutor/TutorBlock";
import { OPENUI_LANGS, OpenUIFence } from "@/components/markdown/openui/OpenUIFence";
import { remarkFenceSplit, remarkWidgets, type FenceSplit } from "@/components/markdown/openui/remarkWidgets";
import { WIDGET_LANG } from "@/components/markdown/widget/constants";
import { WidgetFence } from "@/components/markdown/widget/WidgetFence";
import { GenUIFence, UI_LANG } from "@/components/markdown/genui/GenUIFence";
import { remarkUi } from "@/components/markdown/genui/remarkUi";
import { OutputEmbed, embedKind } from "@/components/markdown/OutputEmbed";
import { attachmentPath, attachmentSrc } from "@/lib/harness/attachments";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { fullCitation, parseCitation, remarkProsePaths, splitLibraryHref } from "@/lib/citations";
import { openCitation, openLibraryPath } from "@/lib/files/openFile";
import { cn } from "@/lib/utils";
import { CourseBlock, courseRefsOf } from "@/components/markdown/course/CourseBlock";
import { remarkCourseCap } from "@/components/markdown/course/cap";
import { PARAGRAPH } from "@/components/markdown/paragraph";

// Imported here so every markdown renderer gets it; unlayered, so `.katex`
// keeps its own metrics over Tailwind's layers.
import "@/styles/katex/katex.min.css";

import { visibleLines, type AnsiSpan } from "@/lib/format/ansi";
import { hasMath, normalizeMath } from "@/lib/markdown/math";
import { blockDirection } from "@/lib/markdown/direction";
import { rehypeMaths, useMathsReady } from "@/lib/maths";

/** Code outside markdown. The app's only `font-mono` lives in this file. */
export function CodeText({ className, ...p }: React.ComponentProps<"pre">) {
  return (
    <pre
      data-selectable
      className={cn("whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.5] text-foreground", className)}
      {...p}
    />
  );
}

const AnsiSpans = ({ spans }: { spans: AnsiSpan[] }) =>
  spans.map((s, i) => (
    <span key={i} className={s.className} style={s.style}>
      {s.text}
    </span>
  ));

/** A command's output, its colours kept. */
export function AnsiText({ lines, className }: { lines: string[]; className?: string }) {
  return (
    <CodeText className={className}>
      {visibleLines(lines).map((spans, i) => (
        <div key={i} className="min-h-[1.5em]">
          <AnsiSpans spans={spans} />
        </div>
      ))}
    </CodeText>
  );
}

/** The newest line of a running command in a one-line terminal block. */
export function TerminalLine({ lines, className }: { lines: string[]; className?: string }) {
  const spans = visibleLines(lines).filter((l) => l.length > 0).pop();
  if (!spans) return null;
  return (
    <div
      className={cn(
        "truncate rounded-md border border-border-subtle bg-surface px-2 py-1 font-mono text-[11px] leading-none text-foreground",
        className,
      )}
    >
      <AnsiSpans spans={spans} />
    </div>
  );
}

/** A tutor card block's fence; the name is what follows `tutor-`. */
const TUTOR_LANG = /(?:^|\s)language-tutor-([\w-]+)(?:\s|$)/;

/** The source of a ```mermaid fence, or `null` for every other `<pre>`. The
 *  trailing newline is dropped — some mermaid grammars read it as an empty
 *  statement. */
function mermaidSource(children: React.ReactNode): string | null {
  return fenceSource(children, /(^|\s)language-mermaid(\s|$)/);
}

/** The source of the fence a `<pre>` wraps when its tag matches `lang`. */
function fenceSource(children: React.ReactNode, lang: RegExp): string | null {
  const el = Array.isArray(children) ? children.find(isValidElement) : children;
  if (!isFence(el, lang)) return null;
  const props = el.props as { children?: React.ReactNode };
  const source = String(props.children ?? "").replace(/\n+$/, "");
  return source.trim() ? source : null;
}

/** Whether `el` is a fence's `<code>` tagged `lang`. */
function isFence(el: unknown, lang: RegExp): el is React.ReactElement {
  if (!isValidElement(el)) return false;
  return lang.test((el.props as { className?: string }).className ?? "");
}

/**
 * A picture in this library. A bare library path as `src` resolves against
 * the dev server's origin and 404s, so it goes through [`attachmentSrc`].
 * A component (not inline in `MD_COMPONENTS`) because it needs a hook.
 */
function LibraryImage({ path, alt }: { path: string; alt?: string }) {
  const dataDir = useDataDir();
  return (
    <img
      src={attachmentSrc(dataDir, path)}
      alt={alt ?? ""}
      title={path}
      onClick={(e) => openLibraryPath(path, e.metaKey || e.ctrlKey)}
      className="my-3 max-h-80 w-auto max-w-full cursor-pointer rounded-lg border border-border"
    />
  );
}

/**
 * `![alt](src)`: a library picture or HTML page drawn in place
 * (`OutputEmbed`), any other library file as its chip, a web picture as a
 * link to it (the app's CSP loads no remote picture, so a reply can't leak
 * what it read through an image URL), then any other src with a scheme
 * as-is; a schemeless path to nothing renders its alt text rather than
 * WebKit's broken-image glyph.
 */
function MdImage({ src, alt, ...p }: any) {
  const raw = typeof src === "string" ? src : "";
  const { path: pathname, query, hash } = splitLibraryHref(raw);
  const cite = fullCitation(raw);
  const path = attachmentPath(pathname) ?? cite?.path;
  if (path && embedKind(path)) return <OutputEmbed key={raw} path={path} alt={alt} suffix={query + hash} />;
  if (path)
    return (
      <FileChip
        path={path}
        cite={cite?.path === path ? cite : undefined}
        onClick={(newTab) => openCitation(cite ?? { path }, newTab)}
      />
    );
  if (/^https?:/i.test(raw)) return <ReferenceLink href={raw}>{alt || raw}</ReferenceLink>;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^file:/i.test(raw))
    return (
      <img className="max-w-full max-h-80 rounded-lg my-3 border border-border" src={raw} alt={alt} {...p} />
    );
  return <span title={raw}>{alt}</span>;
}

/**
 * The `code` renderer. `pictures` is off for [`InlineMd`]: `disallowedElements`
 * only filters the parsed tree, not an `<img>` a component draws; so is
 * `header`, a block's language and Copy, which a one-line preview has no room for.
 */
function codeRenderer(pictures: boolean, header: boolean) {
  // An inline span that is nothing but a citation (`lib/citations/index.ts`) draws
  // as a FileChip, or as the picture for an attachment; anything else stays code.
  return ({ className, children, ...p }: any) => {
    const isBlock = /language-/.test(className ?? "") || String(children).includes("\n");
    if (isBlock) {
      const tag = /(?:^|\s)language-(\S+)/.exec(className ?? "")?.[1] ?? "";
      // A ```widget fence is TSX (`widget/WidgetFence.tsx`).
      const info = tag === "widget" ? "tsx" : tag;
      // Under its header (`CodeBlock`): the language and Copy.
      if (typeof children === "string" && header) return <CodeBlock info={info} code={children} />;
      return (
        <code className="block p-3 rounded-lg bg-surface-raised text-[13px] font-mono text-foreground overflow-x-auto" {...p}>
          {typeof children === "string" ? <HighlightedCode info={info} code={children} /> : children}
        </code>
      );
    }
    const span = String(children);
    const att = pictures ? attachmentPath(span) : null;
    if (att) return <LibraryImage path={att} alt="Attached picture" />;
    const code = (
      <code className="px-1.5 py-0.5 rounded bg-surface-raised text-[13px] font-mono text-foreground" {...p}>
        {children}
      </code>
    );
    const shape = parseCitation(span);
    return shape ? <CitationCode shape={shape} code={code} /> : code;
  };
}

export const MD_COMPONENTS: Components = {
  h1: (p: any) => (
    <h1 className="text-2xl font-bold text-foreground mt-6 mb-3 first:mt-0" {...p} dir={blockDirection(p.node)} />
  ),
  h2: (p: any) => (
    <h2 className="text-xl font-semibold text-foreground mt-6 mb-2.5 pb-1.5 border-b border-border" {...p} dir={blockDirection(p.node)} />
  ),
  h3: (p: any) => (
    <h3 className="text-base font-semibold text-foreground mt-5 mb-2" {...p} dir={blockDirection(p.node)} />
  ),
  h4: (p: any) => (
    <h4 className="text-sm font-semibold text-foreground mt-4 mb-2" {...p} dir={blockDirection(p.node)} />
  ),
  // A paragraph of nothing but slide and clip pictures is drawn as a course
  // block (`course/CourseBlock.tsx`); a picture beside any word stays a chip.
  p: (p: any) => {
    const items = courseRefsOf(p.children);
    if (items) return <CourseBlock items={items} />;
    return <p className={PARAGRAPH} {...p} dir={blockDirection(p.node)} />;
  },
  a: ({ href, children }: any) => <ReferenceLink href={href}>{children}</ReferenceLink>,
  // remark-gfm marks a task list `contains-task-list`, its items
  // `task-list-item`; merged, not spread over, so the list keeps its styles.
  // A task list drops its bullets and hangs each box in the indent.
  ul: ({ className, ...p }: any) => (
    <ul
      className={cn(
        isTaskList(className) ? "list-none ps-6" : "list-disc ps-5",
        "my-3 space-y-1 text-sm text-foreground/90",
        className,
      )}
      {...p}
      dir={blockDirection(p.node)}
    />
  ),
  ol: ({ className, ...p }: any) => (
    <ol
      className={cn("list-decimal ps-5 my-3 space-y-1 text-sm text-foreground/90", className)}
      {...p}
      dir={blockDirection(p.node)}
    />
  ),
  li: ({ className, ...p }: any) => (
    <li className={cn("leading-relaxed", className)} {...p} dir={blockDirection(p.node)} />
  ),
  // remark-gfm's task box, always disabled: it pulls back into the list's
  // indent and sits on the first line's x-height.
  input: ({ className, ...p }: any) =>
    p.type === "checkbox" ? (
      <input className={cn("-ms-5 me-1.5 mb-0.5 size-3.5 align-middle accent-primary", className)} {...p} />
    ) : (
      <input className={className} {...p} />
    ),
  // Deliberately not italic: long quotes read slowly in italic.
  blockquote: (p: any) => (
    <blockquote
      className="border-s-2 border-border ps-4 my-3 text-sm text-muted-foreground"
      {...p}
      dir={blockDirection(p.node)}
    />
  ),
  code: codeRenderer(true, true),
  // Mermaid is caught at `pre`, not `code`: inside a `<pre>`, `white-space:
  // pre` renders the gaps in mermaid's SVG. `Mermaid` falls back to the `<pre>`.
  // A ```openui fence is a study widget (`openui/OpenUIFence.tsx`), caught
  // here too; a failed program keeps its source behind a disclosure. A ```widget
  // fence is a sandboxed TSX widget (`widget/WidgetFence.tsx`), which shows
  // the `<pre>` only behind its Source toggle. A ~~~tutor- fence is part of a
  // question card (`harness/tutor/TutorBlock.tsx`).
  pre: ({ children, ...p }: any) => {
    const block = (
      <pre className="my-3" {...p}>
        {children}
      </pre>
    );
    const chart = mermaidSource(children);
    if (chart) return <Mermaid code={chart}>{block}</Mermaid>;
    const el = Array.isArray(children) ? children.find(isValidElement) : children;
    const index = isValidElement(el) ? Number((el.props as Record<string, unknown>)["data-widget-index"] ?? 0) : 0;
    const widget = fenceSource(children, OPENUI_LANGS);
    if (isFence(el, OPENUI_LANGS)) {
      const closed = (el.props as Record<string, unknown>)["data-fence-closed"] === true;
      return <OpenUIFence source={widget ?? ""} closed={closed} blockIndex={index}>{block}</OpenUIFence>;
    }
    if (isFence(el, TUTOR_LANG)) {
      const props = el.props as Record<string, unknown>;
      return (
        <TutorBlock
          name={TUTOR_LANG.exec(String(props.className))![1]}
          index={Number(props["data-tutor-index"] ?? 0)}
          closed={props["data-fence-closed"] === true}
          code={block}
        />
      );
    }
    if (isValidElement(el) && (el.props as Record<string, unknown>)["data-tutor-naming"] === true)
      return <TutorFenceNaming code={block} />;
    // Matched before it has a line, so a fence just opened never shows as code.
    if (isFence(el, WIDGET_LANG)) return <WidgetFence source={fenceSource(children, WIDGET_LANG) ?? ""} blockIndex={index} code={block} />;
    // A ```ui fence is generative UI: sanitised markup drawn in place (`genui/`).
    if (isFence(el, UI_LANG)) {
      const closed = (el.props as Record<string, unknown>)["data-fence-closed"] === true;
      const uiIndex = isValidElement(el) ? Number((el.props as Record<string, unknown>)["data-ui-index"] ?? 0) : 0;
      return <GenUIFence source={fenceSource(children, UI_LANG) ?? ""} closed={closed} blockIndex={uiIndex} />;
    }
    return block;
  },
  hr: (p: any) => <hr className="my-5 border-border" {...p} />,
  img: MdImage,
  table: (p: any) => (
    <div className="overflow-x-auto my-3">
      <table className="w-full text-sm border-collapse" {...p} dir={blockDirection(p.node)} />
    </div>
  ),
  th: (p: any) => (
    <th className="border border-border px-3 py-1.5 bg-surface-raised text-start font-semibold text-xs" {...p} />
  ),
  td: (p: any) => (
    <td className="border border-border px-3 py-1.5 text-foreground/90" {...p} />
  ),
  // Canvas dropdowns. The caret turns by its own `<details>`'s state, not
  // `group-open`, which an open outer `<details>` would set for nested ones.
  details: (p: any) => <details className="my-3 rounded-lg border border-border bg-surface px-3" {...p} />,
  summary: ({ children, ...p }: any) => (
    <summary
      className="-mx-3 flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden"
      {...p}
    >
      <CaretRight
        size={12}
        className="shrink-0 text-muted-foreground transition-transform will-change-[opacity,transform] [details[open]>summary>&]:rotate-90"
      />
      {children}
    </summary>
  ),
  // Where a folded reply's widget fence was: it is drawn once, below the
  // run's work (`remarkFenceSplit`).
  // A tutor block leaves none: most of them draw nothing.
  ...({
    "widget-pointer": (p: any) =>
      p["data-lang"].startsWith("tutor-") ? null : (
        <p className="my-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <ArrowDown size={12} className="shrink-0" />
          {p["data-lang"] === "widget" ? "Widget shown below" : p["data-lang"] === "ui" ? "Visual shown below" : "Card shown below"}
        </p>
      ),
  } as Components),
  // The sync's video tags (docs/viewers.md). Not HTML tags, so `Components`
  // doesn't list them; hast keeps the attribute names, so the props are
  // `link-id`, `file-id`, `video-id`. Only library files parse raw HTML.
  ...({
    "echo-video": (p: any) => <EmbedVideoCard linkId={p["link-id"]} src={p.src} title={p.title} />,
    "canvas-video": (p: any) => <CanvasVideoCard fileId={p["file-id"]} title={p.title} />,
    "web-video": (p: any) => (
      <WebVideoCard provider={p.provider} videoId={p["video-id"]} hash={p.hash} title={p.title} />
    ),
  } as Components),
};

const isTaskList = (className: unknown) =>
  typeof className === "string" && className.split(" ").includes("contains-task-list");

/** Hoisted for stable array identity across re-renders. */
const PLAIN = [remarkGfm, remarkProsePaths, remarkCourseCap, remarkWidgets, remarkUi];
const WITH_MATH = [remarkGfm, remarkMath, remarkProsePaths, remarkCourseCap, remarkWidgets, remarkUi];
/** The same pipelines with a reply split around its widget fences, so their
 *  numbering is the whole reply's. */
const SPLIT: Record<FenceSplit, { plain: typeof PLAIN; math: typeof WITH_MATH }> = {
  artifacts: {
    plain: [...PLAIN, [remarkFenceSplit, "artifacts"]] as typeof PLAIN,
    math: [...WITH_MATH, [remarkFenceSplit, "artifacts"]] as typeof WITH_MATH,
  },
  prose: {
    plain: [...PLAIN, [remarkFenceSplit, "prose"]] as typeof PLAIN,
    math: [...WITH_MATH, [remarkFenceSplit, "prose"]] as typeof WITH_MATH,
  },
};
const MATHS = [rehypeMaths];
const NO_PLUGINS: never[] = [];

/**
 * Markdown with no block elements in the output, for text inside a `<button>`
 * (chapter summaries): a block element inside a button makes WebKit close the
 * button early.
 */
export const InlineMd = memo(function InlineMd({ text, className }: { text: string; className?: string }) {
  useMathsReady();
  const math = hasMath(text);
  return (
    <span className={cn("md-inline", className)}>
      <ReactMarkdown
        remarkPlugins={math ? WITH_MATH : PLAIN}
        rehypePlugins={math ? MATHS : NO_PLUGINS}
        components={INLINE_COMPONENTS}
        disallowedElements={BLOCKS}
        unwrapDisallowed
      >
        {math ? normalizeMath(text) : text}
      </ReactMarkdown>
    </span>
  );
});

/** Unwrapped (`unwrapDisallowed`), not dropped, so their text survives. */
const BLOCKS = ["h1", "h2", "h3", "h4", "h5", "h6", "hr", "img", "table", "blockquote"];

const INLINE_COMPONENTS: Components = {
  ...MD_COMPONENTS,
  code: codeRenderer(false, false),
  p: (p: any) => <span {...p} />,
  ul: (p: any) => <span {...p} />,
  ol: (p: any) => <span {...p} />,
  li: (p: any) => <span {...p} />,
  pre: (p: any) => <span {...p} />,
};

/**
 * Full markdown at docked-panel size (chat replies). `.md-compact` in
 * `index.css` scales the document-sized components down; it is unlayered so
 * it beats their utilities.
 */
export const CompactMd = memo(function CompactMd({
  text,
  className,
  split,
}: {
  text: string;
  className?: string;
  /** Draw only the widget fences, or only what surrounds them. */
  split?: FenceSplit;
}) {
  useMathsReady();
  const math = hasMath(text);
  const plugins = split ? SPLIT[split][math ? "math" : "plain"] : math ? WITH_MATH : PLAIN;
  return (
    <div data-selectable className={cn("md-compact min-w-0", className)}>
      <ReactMarkdown
        remarkPlugins={plugins}
        rehypePlugins={math ? MATHS : NO_PLUGINS}
        components={MD_COMPONENTS}
      >
        {math ? normalizeMath(text) : text}
      </ReactMarkdown>
    </div>
  );
});
