import { describe, expect, test } from "bun:test";
import { archiveEntryOf, rememberEntry } from "@/lib/archive/entries";
import { archiveRows, archiveTree, fileCount, listingNote, toggleFolder } from "@/lib/archive/tree";
import type { ArchiveEntry } from "@/lib/archive/commands";

// An archive's flat listing as the tree its viewer draws.

const file = (path: string, size = 10): ArchiveEntry => ({ path, size, modified: 1_700_000_000_000, dir: false });
const dir = (path: string): ArchiveEntry => ({ path, size: 0, modified: null, dir: true });

describe("the tree", () => {
  test("folders an entry only implies are made, folders before files, names as people read numbers", () => {
    const tree = archiveTree([file("README.md"), file("src/lab10.py"), file("src/lab2.py"), file("data/raw/a.csv"), dir("tests/"), file("Spec.pdf")]);
    expect(tree.map((n) => n.name)).toEqual(["data", "src", "tests", "README.md", "Spec.pdf"]);
    const src = tree[1];
    expect(src).toMatchObject({ path: "src", dir: true });
    expect(src.children.map((n) => n.name)).toEqual(["lab2.py", "lab10.py"]);
    expect(tree[0].children[0]).toMatchObject({ name: "raw", path: "data/raw", dir: true });
    expect(tree[0].children[0].children[0]).toMatchObject({ name: "a.csv", path: "data/raw/a.csv", size: 10 });
  });

  test("a listed folder is one node with what it holds", () => {
    const tree = archiveTree([dir("src"), file("src/a.py"), dir("src/")]);
    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((n) => n.path)).toEqual(["src/a.py"]);
  });

  test("rows show a folder's contents only while it and its parents are open", () => {
    const tree = archiveTree([file("a/b/c.py"), file("a/d.py"), file("e.py")]);
    const shown = (open: Set<string>) => archiveRows(tree, open).map((r) => `${r.depth}:${r.node.path}${r.open ? "/" : ""}`);
    expect(shown(new Set())).toEqual(["0:a", "0:e.py"]);
    let open = toggleFolder(new Set(), "a");
    expect(shown(open)).toEqual(["0:a/", "1:a/b", "1:a/d.py", "0:e.py"]);
    open = toggleFolder(open, "a/b");
    expect(shown(open)).toEqual(["0:a/", "1:a/b/", "2:a/b/c.py", "1:a/d.py", "0:e.py"]);
    // Closing the parent hides the open child too, and keeps it open for later.
    open = toggleFolder(open, "a");
    expect(shown(open)).toEqual(["0:a", "0:e.py"]);
    expect(shown(toggleFolder(open, "a"))).toEqual(["0:a/", "1:a/b/", "2:a/b/c.py", "1:a/d.py", "0:e.py"]);
  });

  test("the files are counted, not the folders", () => {
    expect(fileCount([dir("src"), file("src/a.py"), file("b.md")])).toBe(2);
  });
});

describe("the listing's one line", () => {
  test("says nothing when nothing is left out", () => {
    expect(listingNote({ truncated: false, refused: 0, unsupported: null })).toBeNull();
  });

  test("says what can't open and what isn't listed", () => {
    expect(listingNote({ truncated: true, refused: 2, unsupported: "This archive needs a password." })).toBe(
      "This archive needs a password. Only the first 10,000 entries are listed. 2 entries are left out: their names point outside the archive.",
    );
    expect(listingNote({ truncated: false, refused: 1, unsupported: null })).toBe("1 entry is left out: its name points outside the archive.");
  });
});

describe("an opened entry knows its archive", () => {
  test("by its cache folder, for this run", () => {
    const cached = ".oculus/view-cache/archives/9f2c-aa01/src/dfa.py";
    expect(archiveEntryOf(cached)).toEqual({ entry: "src/dfa.py", archive: null });
    rememberEntry(cached, "courses/COMP30026/Labs/lab2-starter.zip");
    expect(archiveEntryOf(".oculus/view-cache/archives/9f2c-aa01/README.md")).toEqual({
      entry: "README.md",
      archive: "courses/COMP30026/Labs/lab2-starter.zip",
    });
    expect(archiveEntryOf("courses/COMP30026/Labs/dfa.py")).toBeNull();
    expect(archiveEntryOf(".oculus/view-cache/abc.pdf")).toBeNull();
  });
});
