import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import fixture from "../../fixtures/files/kinds.json";
import { fileLanguage } from "@/components/documents/editor/syntax/codeLanguages";
import { CODE_EXTS, fileIconFor, isOfficeFile, isPdfBacked, isPictureFile, isSheetFile, isVideoFile } from "@/lib/files/fileTypes";
import { extensionsOf, fileKindOf, KIND_IDS, kindById } from "@/lib/files/kinds";
import { kindOf } from "@/lib/drive/filters";
import { workspaceView } from "@/lib/ed/lessons";
import { hasFaces, previewViewer } from "@/lib/files/preview";
import { IMAGE_EXTENSIONS, isImagePath } from "@/lib/harness/attachments";
import { isMac } from "@/lib/platform";
import { FileCsv, FileDoc, FilePng, FilePpt, FileSvg, File as FileGlyph, FileZip } from "@phosphor-icons/react";

const kinds = fixture.kinds as Record<string, string[]>;

/** `OutputEmbed` reaches stores that read the window as they load: a
 *  stand-in for the import, then the globals go back. */
async function withWindow<T>(load: () => Promise<T>): Promise<T> {
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const dom = parseHTML("<html><body></body></html>");
  Object.assign(globalThis, { window: dom.window, document: dom.document });
  try {
    return await load();
  } finally {
    for (const key of ["window", "document"]) {
      const descriptor = previous[key as keyof typeof globalThis];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

describe("the table of kinds", () => {
  test("holds exactly the fixture's kinds and extensions, which Rust reads too", () => {
    expect([...KIND_IDS].sort()).toEqual(Object.keys(kinds).sort());
    for (const id of KIND_IDS) expect([id, [...kindById(id).extensions].sort()]).toEqual([id, [...kinds[id]].sort()]);
  });

  test("gives no extension to two kinds, and spells each lower-case without a dot", () => {
    const seen = new Map<string, string>();
    for (const id of KIND_IDS) {
      for (const ext of kindById(id).extensions) {
        expect([ext, seen.get(ext)]).toEqual([ext, undefined]);
        expect(ext).toMatch(/^[a-z0-9]+$/);
        seen.set(ext, id);
      }
    }
  });

  test("Rust's lists are the fixture's", () => {
    expect(extensionsOf("office")).toEqual(["pptx", "docx", "ppt", "doc", "ppsx", "pps", "odt", "odp", "rtf"]);
    expect(extensionsOf("sheet")).toEqual(["xlsx", "xlsm", "xls", "ods", "csv"]);
    expect(extensionsOf("video")).toEqual(["mp4", "mov", "m4v", "webm"]);
  });

  test("every extension the code viewer claims has a grammar", () => {
    expect(CODE_EXTS).toEqual(extensionsOf("code"));
    for (const ext of CODE_EXTS) expect([ext, fileLanguage(`a.${ext}`)?.name ?? null]).not.toEqual([ext, null]);
  });

  test("reads the last extension, in any case; a name without one is unknown", () => {
    expect(fileKindOf("Lecture 5.PDF").id).toBe("pdf");
    expect(fileKindOf("courses/X/Course/Files/deck.pptx").id).toBe("office");
    expect(fileKindOf("archive.tar.gz").id).toBe("archive");
    expect(fileKindOf("Makefile")).toMatchObject({ id: "unknown", viewer: null, ext: "" });
    expect(fileKindOf("data.xyz")).toMatchObject({ id: "unknown", ext: "xyz" });
  });
});

describe("what reads the table keeps its answers", () => {
  test("the file predicates", () => {
    expect(isOfficeFile("a.docx")).toBe(true);
    expect(isPdfBacked("a.pptx")).toBe(true);
    expect(isPdfBacked("a.csv")).toBe(false);
    expect(isSheetFile("a.CSV")).toBe(true);
    expect(isVideoFile("a.webm")).toBe(true);
    expect(isVideoFile("a.mkv")).toBe(false);
    expect(isPictureFile("a.svg")).toBe(true);
    // WebKit on macOS draws HEIC; WebView2 doesn't.
    expect(isPictureFile("a.heic")).toBe(isMac);
  });

  test("an icon per kind, with the extensions that have their own", () => {
    expect(fileIconFor("a.png")).toBe(FilePng);
    expect(fileIconFor("a.svg")).toBe(FileSvg);
    expect(fileIconFor("a.csv")).toBe(FileCsv);
    expect(fileIconFor("a.zip")).toBe(FileZip);
    expect(fileIconFor("a.docx")).toBe(FileDoc);
    expect(fileIconFor("a.pptx")).toBe(FilePpt);
    expect(fileIconFor("README")).toBe(FileGlyph);
  });

  test("Drive's Type filter, a page with the code and a CSV with the spreadsheets", () => {
    expect(kindOf("index.html")).toBe("code");
    expect(kindOf("marks.csv")).toBe("sheet");
    expect(kindOf("talk.key")).toBe("slides");
    expect(kindOf("essay.rtf")).toBe("document");
    expect(kindOf("notes.txt")).toBe("document");
    expect(kindOf("song.flac")).toBe("audio");
    expect(kindOf("scan.heic")).toBe("image");
  });

  test("a reply's embeds", async () => {
    const { embedKind } = await withWindow(() => import("@/components/markdown/OutputEmbed"));
    expect(embedKind(".oculus/agents/outputs/chart.svg")).toBe("image");
    expect(embedKind(".oculus/agents/outputs/plot.PNG?v=2")).toBe("image");
    expect(embedKind(".oculus/agents/outputs/summary.html#top")).toBe("html");
    expect(embedKind(".oculus/agents/outputs/notes.md")).toBeNull();
  });

  test("the pictures the composer attaches", () => {
    expect([...IMAGE_EXTENSIONS].sort()).toEqual(["avif", "gif", "heic", "heif", "jpeg", "jpg", "png", "webp"]);
    expect(isImagePath(".oculus/agents/attachments/a.HEIC")).toBe(true);
    expect(isImagePath(".oculus/agents/attachments/a.svg")).toBe(false);
  });

  test("an Ed workspace shows text whatever its kind, and nothing for a binary", () => {
    expect(workspaceView("notes.ipynb")).toBe("text");
    expect(workspaceView("data.csv")).toBe("text");
    expect(workspaceView("song.mp3")).toBe("none");
  });
});

describe("a file with no row opens in the viewer its kind names", () => {
  test("each kind the stage covers", () => {
    const cases: [string, string][] = [
      ["notes.md", "markdown"],
      ["marks.csv", "sheet"],
      ["tally.py", "code"],
      ["chart.svg", "picture"],
      ["plot.png", "picture"],
      ["paper.pdf", "pdf"],
      ["essay.docx", "office"],
      ["marks.xlsx", "sheet"],
      ["demo.mp4", "video"],
      ["talk.mp3", "audio"],
      ["run.txt", "text"],
      ["server.log", "text"],
      ["summary.html", "page"],
      ["Makefile", "ask"],
      ["data.xyz", "ask"],
      ["bundle.zip", "archive"],
      ["bundle.7z", "none"],
      ["talk.key", "none"],
      ["board.whiteboard", "none"],
    ];
    for (const [name, viewer] of cases) expect([name, previewViewer(name)]).toEqual([name, viewer]);
  });

  test("a skill's file is read as text alone", () => {
    expect(previewViewer("SKILL.md", "skill")).toBe("markdown");
    expect(previewViewer("render.py", "skill")).toBe("code");
    expect(previewViewer("chart.svg", "skill")).toBe("code");
    expect(previewViewer("logo.png", "skill")).toBe("none");
    expect(previewViewer("deck.pdf", "skill")).toBe("none");
  });

  test("a page and an SVG have Preview and Source; another picture has one face", () => {
    const at = (path: string) => ({ kind: "library" as const, path });
    expect(hasFaces("summary.html", at("summary.html"))).toBe(true);
    expect(hasFaces("chart.svg", at("chart.svg"))).toBe(true);
    expect(hasFaces("plot.png", at("plot.png"))).toBe(false);
    expect(hasFaces("summary.html", { kind: "skill", path: "/s/summary.html" })).toBe(false);
  });
});
