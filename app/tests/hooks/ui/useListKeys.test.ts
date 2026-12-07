import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { keyTarget, matchListKey, type ListKey } from "@/hooks/ui/useListKeys";

const run = () => {};
const bindings: ListKey[] = [
  { key: "j", run },
  { key: "ArrowDown", run },
  { key: "Enter", run },
  { key: "Enter", mod: true, run },
  { key: "Space", run },
  { key: "p", shift: true, run },
  { key: "s", run },
];
const match = (event: Parameters<typeof matchListKey>[0], target: Parameters<typeof matchListKey>[2] = "list", mac = true) =>
  matchListKey(event, bindings, target, mac);

describe("matchListKey", () => {
  test("a letter matches in either case, a named key by name, the space bar as Space", () => {
    expect(match({ key: "j" })).toBe(bindings[0]);
    expect(match({ key: "J" })).toBe(bindings[0]);
    expect(match({ key: "ArrowDown" })).toBe(bindings[1]);
    expect(match({ key: " " })).toBe(bindings[4]);
    expect(match({ key: "x" })).toBeNull();
  });

  test("⇧ must be held exactly when the binding asks", () => {
    expect(match({ key: "P", shiftKey: true })).toBe(bindings[5]);
    expect(match({ key: "p" })).toBeNull();
    expect(match({ key: "J", shiftKey: true })).toBeNull();
  });

  test("⌘/⌃/⌥ leave the key alone unless the binding asks for the platform's mod", () => {
    expect(match({ key: "s", metaKey: true })).toBeNull();
    expect(match({ key: "s", ctrlKey: true })).toBeNull();
    expect(match({ key: "s", altKey: true })).toBeNull();
    expect(match({ key: "Enter", metaKey: true })).toBe(bindings[3]);
    expect(match({ key: "Enter", ctrlKey: true })).toBeNull();
    expect(match({ key: "Enter", ctrlKey: true }, "list", false)).toBe(bindings[3]);
    expect(match({ key: "Enter" })).toBe(bindings[2]);
  });

  test("nothing while an IME composes", () => {
    expect(match({ key: "s", isComposing: true })).toBeNull();
    expect(match({ key: "s", keyCode: 229 })).toBeNull();
  });

  test("typing and open layers are never taken; a control keeps Enter and Space", () => {
    expect(match({ key: "s" }, "editable")).toBeNull();
    expect(match({ key: "j" }, "layer")).toBeNull();
    expect(match({ key: "Enter" }, "control")).toBeNull();
    expect(match({ key: " " }, "control")).toBeNull();
    expect(match({ key: "j" }, "control")).toBe(bindings[0]);
  });
});

describe("keyTarget", () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="root" tabindex="0">
      <div id="row"><span id="blank">x</span><button id="cell">Tags</button><a id="title" href="/t">T</a></div>
      <input id="field" /><textarea id="area"></textarea>
      <div contenteditable="true"><p id="rich">x</p></div>
      <div class="cm-editor"><div id="cm">x</div></div>
      <div role="dialog"><button id="in-dialog">x</button></div>
      <div role="menu"><div id="in-menu">x</div></div>
    </div></body></html>`);
  const root = document.getElementById("root")!;
  const at = (id: string) => keyTarget(document.getElementById(id), root);

  test("the root and plain content are the list", () => {
    expect(keyTarget(root, root)).toBe("list");
    expect(at("blank")).toBe("list");
  });
  test("buttons and links are controls", () => {
    expect(at("cell")).toBe("control");
    expect(at("title")).toBe("control");
  });
  test("fields, contenteditable and CodeMirror are typing", () => {
    expect(at("field")).toBe("editable");
    expect(at("area")).toBe("editable");
    expect(at("rich")).toBe("editable");
    expect(at("cm")).toBe("editable");
  });
  test("an open dialog or menu is a layer", () => {
    expect(at("in-dialog")).toBe("layer");
    expect(at("in-menu")).toBe("layer");
  });
});
