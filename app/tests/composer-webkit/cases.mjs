// What today's composer does, one case per behaviour. Each runs on a fresh
// page set up by its `setup` (`Setup` in entry.tsx). A case marked `known`
// is expected to fail, for the reason given; when it passes, the run fails
// until the mark is dropped.

const BOX = '[role="textbox"][aria-label="Message"]';
/** A chip, of any kind, inside the box: the editor draws each with its path
 *  or name on one of these attributes. */
const CHIP = `${BOX} [data-path], ${BOX} [data-skill], ${BOX} [data-attachment]`;
const ROW = "[data-menu-index]";

const CODE = "TEST1001_2026_SM2";
const WEEK1 = `courses/${CODE}/Course/Pages/Week_1_notes.md`;
const WEEK2 = `courses/${CODE}/Course/Pages/Week_2_notes.md`;
const PIC = "./attachments/pic.png";
const DOC = "./attachments/brief.pdf";
const tick = (p) => `\`${p}\``;
const mod = "Meta";

/** A wrong answer, as against a crash or a timeout. */
class Mismatch extends Error {
  name = "Mismatch";
}

function eq(actual, expected, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Mismatch(`${what}: expected ${b}, got ${a}`);
}

function ok(value, what) {
  if (!value) throw new Mismatch(what);
}

const draft = (page) => page.evaluate(() => window.__draft());
const sent = (page) => page.evaluate(() => window.__sent);
const chips = (page) => page.locator(CHIP).count();
const pastes = (page) => page.evaluate(() => window.__pastes());
const lastEdit = (page) => page.evaluate(() => window.__edits.at(-1) ?? null);
const handle = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__handle[fn](...args), [fn, args]);
const focused = (page) => page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, BOX);
const rows = (page) => page.locator(ROW).allTextContents();
/** Each code block header's language, in order. */
const headers = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[role="textbox"] [data-code-language]')].map((b) => b.getAttribute("aria-label").replace("Code language: ", "")));
/** Each header's words, "· guessed" and all. */
const headerText = (page) => page.locator(`${BOX} [data-code-language]`).allTextContents();
/** Whether a closing fence shows as typed. */
const fenceShown = (page) => page.evaluate((sel) => document.querySelector(sel).innerText.includes("```"), BOX);
/** A written answer's drafts. */
const written = (page) => page.evaluate(() => window.__written());
/** The editor's height on screen, in layout px. */
const boxHeight = (page) => page.evaluate(() => document.querySelector("[data-composer-editor]")?.getBoundingClientRect().height ?? 0);
/** The words of each link drawn in the box. */
const links = (page) => page.locator(`${BOX} [data-link]`).allTextContents();
const rowCount = (page) => page.locator(ROW).count();
const stash = (page) => page.evaluate(() => window.__stash());
/** The highlighted row's text, or null with the menu shut. */
const highlighted = (page) =>
  page.evaluate((sel) => [...document.querySelectorAll(sel)].find((r) => r.className.includes("bg-accent"))?.textContent ?? null, ROW);
const bodyText = (page) => page.evaluate(() => document.body.innerText);
const settle = (page, ms = 80) => page.waitForTimeout(ms);
/** Each piece of maths drawn in the box, in order: "inline" or "display"
 *  when rendered, "pending" before the engine loads, "error" for TeX that
 *  does not render. Maths showing its TeX is text, not listed. */
const maths = (page) =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll(`${sel} .cm-math`)].map((m) =>
        m.classList.contains("cm-math-error")
          ? "error"
          : m.classList.contains("cm-math-pending")
            ? "pending"
            : !m.querySelector(".katex")
              ? "blank"
              : m.classList.contains("cm-math-display")
                ? "display"
                : "inline",
      ),
    BOX,
  );
/** What the box shows as text. */
const boxText = (page) => page.evaluate((sel) => document.querySelector(sel).innerText, BOX);
const caretAt = (page) => lastEdit(page).then((e) => e?.caret);
/** The maths field open in the box: "inline", "block", or null. */
const fieldOpen = (page) =>
  page.evaluate((sel) => {
    const f = document.querySelector(`${sel} .cm-math-view`);
    return f ? (f.classList.contains("cm-math-view-block") ? "block" : "inline") : null;
  }, BOX);
/** Whether focus is in the box's maths field. */
const inField = (page) => page.evaluate((sel) => !!document.activeElement?.matches(`${sel} .cm-math-view-input`), BOX);
/** The open maths toolbox, and the field's open list (Space's picks or a
 *  `\command`'s). */
const TOOLBOX = ".cm-math-tools:not(.cm-math-tools-hidden)";
const FIELD_LIST = `${BOX} .cm-math-view-popover:not([hidden])`;
/** Where the popup `sel` is against the window and the open field: wholly
 *  in the window, above the field (else below it), clear of the field and
 *  its caret, and drawn whole (no clipping ancestor cuts it: each corner
 *  and its middle are the popup's own). Its rect too, for the message. */
const popupPlace = (page, sel) =>
  page.evaluate(
    ([sel, box]) => {
      const pop = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length);
      if (!pop) return null;
      const p = pop.getBoundingClientRect();
      const view = document.querySelector(`${box} .cm-math-view`);
      const f = view.getBoundingClientRect();
      const c = (view.querySelector(".cm-math-hint:not([hidden])") ?? view.querySelector(".cm-math-view-caret")).getBoundingClientRect();
      const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const points = [[p.left + 4, p.top + 4], [p.right - 4, p.top + 4], [p.left + 4, p.bottom - 4], [p.right - 4, p.bottom - 4], [(p.left + p.right) / 2, (p.top + p.bottom) / 2]];
      return {
        inWindow: p.left >= 0 && p.top >= 0 && p.right <= innerWidth + 0.5 && p.bottom <= innerHeight + 0.5,
        side: p.bottom <= f.top + 0.5 ? "above" : p.top >= f.bottom - 0.5 ? "below" : "over",
        clear: !meets(p, f) && !meets(p, c),
        whole: points.every(([x, y]) => pop.contains(document.elementFromPoint(x, y))),
        rect: [p.left, p.top, p.right, p.bottom].map(Math.round),
      };
    },
    [sel, BOX],
  );
/** Checks the popup `sel` is wholly in the window, on `side` of the field
 *  (above it, at the window's bottom), clear of it and drawn whole. */
async function placed(page, sel, side, what) {
  await until(page, (p) => p.locator(sel).count().then((n) => n > 0), true, `${what} opened`);
  await settle(page, 120);
  const at = await popupPlace(page, sel);
  eq({ inWindow: at.inWindow, side: at.side, clear: at.clear, whole: at.whole }, { inWindow: true, side, clear: true, whole: true }, `${what} at ${at.rect}`);
}
/** Space's picks, then the full toolbox (Space again), then, closed, a
 *  `\s` typed for its list, each checked by `placed`. */
async function fieldPopups(page, side, what) {
  await page.keyboard.press(" ");
  await placed(page, FIELD_LIST, side, `${what}: the picks`);
  await page.keyboard.press(" ");
  await placed(page, TOOLBOX, side, `${what}: the toolbox`);
  await page.keyboard.press("Escape");
  await until(page, (p) => p.locator(".cm-math-tools").count(), 0, `${what}: the toolbox closed`);
  await page.keyboard.type("\\s");
  await placed(page, FIELD_LIST, side, `${what}: the \\command list`);
}
/** Whether focus is in the box at all: its text or its maths field. */
const inBox = (page) => page.evaluate((sel) => !!document.activeElement?.closest(sel), BOX);
/** The open field's own box, in layout px. */
const fieldBox = (page) =>
  page.evaluate((sel) => {
    const r = document.querySelector(`${sel} .cm-math-view`)?.getBoundingClientRect();
    return r ? { top: Math.round(r.top), height: Math.round(r.height) } : null;
  }, BOX);
/** Whether the caret is inside the box's visible height: the field's own
 *  caret (or its empty-line hint) while the field has focus. */
const caretInView = (page) =>
  page.evaluate((sel) => {
    const input = document.activeElement?.matches(`${sel} .cm-math-view-input`) ? document.activeElement : null;
    const view = input?.closest(".cm-math-view");
    const hint = view?.querySelector(".cm-math-hint:not([hidden])");
    const caret = view
      ? (hint ?? view.querySelector(".cm-math-view-caret")).getBoundingClientRect()
      : document.getSelection()?.getRangeAt(0).getBoundingClientRect();
    const box = document.querySelector(sel)?.closest("[data-composer-editor]")?.getBoundingClientRect();
    return !!caret && !!box && caret.bottom <= box.bottom + 1 && caret.top >= box.top - 1;
  }, BOX);
const PICKER_LIST = '[role="listbox"][aria-label="Languages"]';
/** The language picker's highlighted row. */
const pickerRow = (page) => page.locator(`${PICKER_LIST} [aria-selected="true"]`).textContent();
/** How far the picker's list is scrolled, in whole px. */
const pickerTop = (page) => page.evaluate((sel) => Math.round(document.querySelector(sel).scrollTop), PICKER_LIST);
/** Whether the picker's highlighted row lies wholly inside its list. */
const pickerRowShown = (page) =>
  page.evaluate((sel) => {
    const list = document.querySelector(sel);
    const r = list.getBoundingClientRect();
    const b = list.querySelector('[aria-selected="true"]').getBoundingClientRect();
    return b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5;
  }, PICKER_LIST);

/** The composer's + button, and its menu while open. */
const INSERT = "[data-insert-menu]";
const ROOT_MENU = '[role="menu"][data-state="open"]';
/** The + menu's items, in order; empty while it is shut. */
const menuItems = (page) => page.locator(`${ROOT_MENU} > [role="menuitem"]`).allTextContents();
/** Which code block's picker is open, by its order among every box's
 *  headers on the page; null with none open. */
const pickerOn = (page) =>
  page.evaluate(() => {
    const at = [...document.querySelectorAll('[role="textbox"] [data-code-language]')].findIndex((h) => h.getAttribute("aria-expanded") === "true");
    return at < 0 ? null : at;
  });
/** Whether the open picker lies wholly in the window, and its rect. */
const pickerPlace = (page) =>
  page.evaluate(() => {
    const p = document.querySelector("[data-language-picker]").getBoundingClientRect();
    return {
      inWindow: p.left >= 0 && p.top >= 0 && p.right <= innerWidth + 0.5 && p.bottom <= innerHeight + 0.5,
      rect: [p.left, p.top, p.right, p.bottom].map(Math.round),
    };
  });
/** Records whether an `@` or `/` menu row shows from now on (`menuSeen`). */
const watchMenus = (page) =>
  page.evaluate((sel) => {
    window.__menuSeen = false;
    new MutationObserver(() => {
      if (document.querySelector(sel)) window.__menuSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  }, ROW);
const menuSeen = (page) => page.evaluate(() => window.__menuSeen);
/** The header picker's rows, in order. */
const pickerRows = (page) => page.locator(`${PICKER_LIST} [role="option"]`).allTextContents();
/** Whether the language search field has focus, and what it holds. */
const searchFocused = (page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Search languages");
const searchText = (page) => page.evaluate(() => document.activeElement?.value ?? null);
/** The open language list's height and its rows', in layout px. */
const listSize = (page) =>
  page.evaluate((sel) => {
    const list = document.querySelector(sel);
    // Offsets, not rects: a popup's opening spring scales its rects.
    const row = list.querySelector('[role="option"]').offsetHeight;
    return { height: list.clientHeight, row, rows: list.querySelectorAll('[role="option"]').length, scrolls: list.scrollHeight > list.clientHeight };
  }, PICKER_LIST);
/** Sends `text` from the box with ⌘↩, which sends from inside a block too. */
async function sendText(page, text) {
  const before = (await sent(page)).length;
  await handle(page, "replace", text);
  await page.keyboard.press(`${mod}+Enter`);
  await until(page, (p) => sent(p).then((s) => s.length), before + 1, `sent ${JSON.stringify(text)}`);
}
/** The stored language uses, by tag: count only. */
const storedUses = (page) =>
  page.evaluate(() =>
    Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem("oculus.codeLanguageUses") ?? "{}")).map(([k, v]) => [k, v.count]).sort()),
  );
/** The highlighted row of whichever menu has one. */
const highlightedItem = (page) => page.evaluate(() => document.querySelector('[role="menuitem"][data-highlighted]')?.textContent ?? null);
/** + › Code block, by pointer; waits for the new block's picker, its
 *  search field focused. */
async function insertCode(page) {
  await page.locator(INSERT).click();
  await page.getByRole("menuitem", { name: "Code block" }).click();
  await until(page, searchFocused, true, "the new block's picker, its field focused");
}
/** Clicks the open picker's row reading `row`. */
async function clickRow(page, row) {
  const at = (await pickerRows(page)).indexOf(row);
  ok(at >= 0, `the row ${row}`);
  await page.locator(`${PICKER_LIST} [role="option"]`).nth(at).click();
}

/** Waits until `read` gives `expected`, then checks it once more for the message. */
async function until(page, read, expected, what, ms = 1500) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await read(page);
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await page.waitForTimeout(25);
  }
  eq(last, expected, what);
}

/** Puts `text` on the clipboard as a plain-text copy from another field. */
async function copyPlain(page, text) {
  const scratch = page.locator('[data-spec="scratch"]');
  await scratch.fill(text);
  await scratch.focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+c`);
  await page.locator(BOX).focus();
}

/** What the clipboard's plain text reads, pasted into another field. */
async function clipboardText(page) {
  const scratch = page.locator('[data-spec="scratch"]');
  await scratch.fill("");
  await scratch.focus();
  await page.keyboard.press(`${mod}+v`);
  const text = await scratch.inputValue();
  await page.locator(BOX).focus();
  return text;
}

/** An IME composition over typed `text`, then Enter to accept it, in the event
 *  order `order` gives: "chromium" (keydown inside the composition,
 *  `isComposing`), or "webkit" (compositionend first, then keydown 229). */
function composeAndEnter(page, text, order) {
  return page.evaluate(
    ([sel, text, order]) => {
      const el = document.querySelector(sel);
      const comp = (type, data) => el.dispatchEvent(new CompositionEvent(type, { data, bubbles: true, cancelable: true }));
      const enter = (isComposing) =>
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, which: 229, isComposing, bubbles: true, cancelable: true }));
      comp("compositionstart", "");
      comp("compositionupdate", text);
      if (order === "chromium") {
        enter(true);
        comp("compositionend", text);
      } else {
        comp("compositionend", text);
        enter(false);
      }
    },
    [BOX, text, order],
  );
}

/** Milliseconds from each keydown to the paint after it: a MessageChannel task
 *  posted from the next animation frame runs once that frame is drawn. */
async function keyLatency(page, key, times) {
  await page.evaluate(() => {
    window.__lat = [];
    window.__probe = (e) => {
      if (e.key === "Shift") return;
      const at = e.timeStamp;
      requestAnimationFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => window.__lat.push(performance.now() - at);
        ch.port2.postMessage(0);
      });
    };
    addEventListener("keydown", window.__probe, true);
  });
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    removeEventListener("keydown", window.__probe, true);
    return window.__lat;
  });
}

const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];

/** Keydown to paint, in ms: every sample under MAX, the 95th percentile under P95. */
const LATENCY = { p95: 50, max: 100 };

export const cases = [
  // Typing and line breaks.
  {
    name: "typing: letters land in the draft",
    async run(page) {
      await page.keyboard.type("hello world");
      await until(page, draft, "hello world", "draft");
      eq((await lastEdit(page))?.caret, 11, "caret after typing");
    },
  },
  {
    name: "typing: Shift+Enter breaks the line and sends nothing",
    async run(page) {
      await page.keyboard.type("one");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("two");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("three");
      await until(page, draft, "one\ntwo\n\nthree", "draft");
      eq(await sent(page), [], "sent");
    },
  },
  {
    name: "typing: Backspace takes one character, across a line break",
    async run(page) {
      await page.keyboard.type("ab");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("c");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await until(page, draft, "ab", "draft");
    },
  },

  // Enter, Shift+Enter and ⌘↩ by mode (`enterKey`).
  {
    name: "enter (idle): Enter sends and empties the box",
    async run(page) {
      await page.keyboard.type("hi there");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "hi there", mode: null, skills: [] }], "sent");
      await until(page, draft, "", "draft after send");
      eq((await lastEdit(page))?.text, "", "the box reports itself empty");
      eq(await chips(page), 0, "chips after send");
      ok(await focused(page), "focus stays in the box");
    },
  },
  {
    name: "enter (idle): ⌘↩ sends the same way",
    async run(page) {
      await page.keyboard.type("hi");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "hi", mode: null, skills: [] }], "sent");
    },
  },
  {
    name: "enter (idle): Enter on an empty box sends nothing and adds no line",
    async run(page) {
      await page.keyboard.press("Enter");
      await settle(page, 150);
      eq(await sent(page), [], "sent");
      eq(await draft(page), "", "draft");
    },
  },
  {
    name: "enter (running): Enter steers, ⌘↩ queues, ⌘⇧↩ sends nothing",
    setup: { running: true },
    async run(page) {
      await page.keyboard.type("first");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "first", mode: "steer", skills: [] }], "Enter");
      await page.keyboard.type("second");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, (p) => sent(p).then((s) => s[1]), { text: "second", mode: "queue", skills: [] }, "⌘↩");
      await page.keyboard.type("third");
      await page.keyboard.press(`${mod}+Shift+Enter`);
      await settle(page, 150);
      eq((await sent(page)).length, 2, "⌘⇧↩ sends nothing from the box");
      eq(await draft(page), "third", "⌘⇧↩ keeps the box and adds no line");
    },
  },
  {
    name: "enter (no subject yet): Enter asks for one, keeps the words, adds no line",
    setup: { unscoped: true },
    async run(page) {
      await page.keyboard.type("waiting words");
      await page.keyboard.press("Enter");
      await settle(page, 150);
      eq(await page.evaluate(() => window.__scopeAsks.length), 1, "scope asks");
      eq(await sent(page), [], "sent");
      eq(await draft(page), "waiting words", "draft");
    },
  },
  {
    name: "enter (Learn, text): Enter sends",
    setup: { learn: true },
    async run(page) {
      await page.keyboard.type("an answer");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "an answer", mode: null, skills: [] }], "sent");
    },
  },
  {
    name: "enter (Learn, code): ``` opens a code block; Enter adds a line, ⌘↩ sends the fence",
    setup: { learn: true },
    async run(page) {
      await page.keyboard.type("```");
      await until(page, draft, "```\n\n```", "the fence");
      await page.keyboard.type("def f():");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.type("x = 1");
      await page.keyboard.press("Enter");
      await page.keyboard.type("return x");
      const code = "```\ndef f():\n    x = 1\n    return x\n```";
      await until(page, draft, code, "Tab indents and Return keeps the line's indent");
      eq(await sent(page), [], "Enter sent nothing");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: code, mode: null, skills: [] }], "⌘↩");
    },
  },

  // Chips: load, read back, delete as one unit.
  {
    name: "chips: a stored draft draws file, skill and attachment chips; an unknown /word stays text",
    setup: { draft: `see ${tick(WEEK1)} with /review and ${tick(PIC)} but /nope stays` },
    async run(page) {
      await until(page, chips, 3, "chips");
      eq(await page.locator(`${BOX} [data-path]`).getAttribute("data-path"), WEEK1, "file chip");
      eq(await page.locator(`${BOX} [data-skill]`).getAttribute("data-skill"), "review", "skill chip");
      eq(await page.locator(`${BOX} [data-attachment]`).getAttribute("data-attachment"), PIC, "attachment chip");
      eq(await handle(page, "pickedSkills"), ["review"], "pickedSkills");
    },
  },
  {
    name: "chips: an edit reads the chips back as the draft spells them",
    setup: { draft: `see ${tick(WEEK1)} with /review and ${tick(PIC)} ok` },
    async run(page) {
      await until(page, chips, 3, "chips");
      await page.keyboard.type("!");
      const edit = await lastEdit(page);
      eq(edit.text, `see ${tick(WEEK1)} with /review and ${tick(PIC)} ok!`, "text");
      eq(edit.caret, edit.text.length, "caret at the end");
      eq(edit.skills, ["review"], "skills");
      ok(!edit.masked.includes("/review"), `masked hides the picked skill: ${edit.masked}`);
    },
  },
  {
    name: "chips: Backspace deletes a file chip whole; ⌘Z brings it back, ⌘⇧Z takes it again",
    setup: { draft: `see ${tick(WEEK1)}` },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.press("Backspace");
      await until(page, draft, "see ", "after Backspace");
      eq(await chips(page), 0, "chips after Backspace");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, `see ${tick(WEEK1)}`, "after undo");
      eq(await chips(page), 1, "chips after undo");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "see ", "after redo");
    },
  },
  {
    name: "chips: Backspace deletes a skill chip whole",
    setup: { draft: "ask /review" },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.press("Backspace");
      await until(page, draft, "ask ", "draft");
      eq(await handle(page, "pickedSkills"), [], "pickedSkills");
    },
  },
  {
    name: "chips: Delete before an attachment chip deletes it whole",
    setup: { draft: `${tick(PIC)} after` },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.press(`${mod}+ArrowLeft`);
      await page.keyboard.press("Delete");
      await until(page, draft, " after", "draft");
      eq(await chips(page), 0, "chips");
    },
  },
  {
    name: "chips: ArrowLeft and ArrowRight step over a chip in one press",
    setup: { draft: `a ${tick(WEEK1)} b` },
    async run(page) {
      const len = `a ${tick(WEEK1)} b`.length;
      const caret = (p) => lastEdit(p).then((e) => e?.caret);
      await until(page, chips, 1, "chips");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await until(page, caret, len - 2, "after the chip");
      await page.keyboard.press("ArrowLeft");
      await until(page, caret, 2, "one press crosses the chip");
      await page.keyboard.press("ArrowRight");
      await until(page, caret, len - 2, "and back");
      await page.keyboard.type("x");
      await until(page, draft, `a ${tick(WEEK1)}x b`, "typing lands after the chip");
    },
  },
  {
    name: "chips: typing straight after a skill chip adds a separating space",
    setup: { draft: "/review" },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.type("x");
      await until(page, draft, "/review x", "draft");
      eq(await handle(page, "pickedSkills"), ["review"], "still a skill");
    },
  },

  // Copy, cut and paste.
  {
    name: "clipboard: copy writes the message's text; a paste back puts the chips back",
    setup: { draft: `see ${tick(WEEK1)} and /review` },
    async run(page) {
      const text = `see ${tick(WEEK1)} and /review`;
      await until(page, chips, 2, "chips");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press(`${mod}+c`);
      eq(await clipboardText(page), text, "plain text on the clipboard");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press("Backspace");
      await until(page, draft, "", "emptied");
      await page.keyboard.press(`${mod}+v`);
      await until(page, draft, text, "pasted");
      eq(await chips(page), 2, "chips pasted back");
      eq(await handle(page, "pickedSkills"), ["review"], "skill pasted back");
    },
  },
  {
    name: "clipboard: cut takes chips out whole; a paste puts them back",
    setup: { draft: `x ${tick(PIC)} y` },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press(`${mod}+x`);
      await until(page, draft, "", "after cut");
      eq(await chips(page), 0, "chips after cut");
      await page.keyboard.press(`${mod}+v`);
      await until(page, draft, `x ${tick(PIC)} y`, "pasted");
      eq(await chips(page), 1, "chips pasted back");
    },
  },
  {
    name: "clipboard: pasted chips keep a space from a chip or word they land against",
    setup: { draft: `a ${tick(WEEK1)}` },
    async run(page) {
      await until(page, chips, 1, "chips");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press(`${mod}+c`);
      await page.keyboard.press(`${mod}+ArrowDown`);
      await page.keyboard.press(`${mod}+v`);
      await until(page, draft, `a ${tick(WEEK1)} a ${tick(WEEK1)}`, "after the chip");
    },
  },
  {
    // A known composer quirk, kept: only a stored or recalled draft chips its words.
    name: "clipboard: a plain-text paste stays text, a /skill word and a path too",
    async run(page) {
      await copyPlain(page, `try /review on ${tick(WEEK1)}`);
      await page.keyboard.press(`${mod}+v`);
      await until(page, draft, `try /review on ${tick(WEEK1)}`, "draft");
      eq(await chips(page), 0, "chips");
    },
  },
  {
    name: "clipboard: a paste of 15 lines, or of 1000 characters, becomes a card",
    async run(page) {
      const cards = (p) => pastes(p).then((x) => x.length);
      await copyPlain(page, Array.from({ length: 15 }, (_, i) => `line ${i + 1}`).join("\n"));
      await page.keyboard.press(`${mod}+v`);
      await until(page, cards, 1, "cards after 15 lines");
      await copyPlain(page, "x".repeat(1000));
      await page.keyboard.press(`${mod}+v`);
      await until(page, cards, 2, "cards after 1000 characters");
      eq(await draft(page), "", "the box holds none of it");
    },
  },
  {
    name: "clipboard: a paste of 14 short lines is text",
    async run(page) {
      const text = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join("\n");
      await copyPlain(page, text);
      await page.keyboard.press(`${mod}+v`);
      await until(page, draft, text, "draft");
      eq(await pastes(page), [], "cards");
    },
  },

  // The `@` menu.
  {
    name: "@ menu: opens on @ with folders, then files",
    async run(page) {
      await page.keyboard.type("@");
      await until(page, rowCount, 6, "rows");
      const all = await rows(page);
      ok(all[0].includes("Pages") && all[1].includes("Files") && all[2].includes("Exam prep"), `folders first: ${all}`);
      ok(all.slice(3).every((r) => /Notes|Summary/.test(r)), `then files: ${all}`);
    },
  },
  {
    name: "@ menu: typing filters, arrows move and wrap, Enter picks a chip and sends nothing",
    async run(page) {
      await page.keyboard.type("see @week");
      await until(page, rowCount, 2, "rows for @week");
      ok((await highlighted(page))?.includes("Week 1"), "first row highlighted");
      await page.keyboard.press("ArrowDown");
      ok((await highlighted(page))?.includes("Week 2"), "ArrowDown");
      await page.keyboard.press("ArrowDown");
      ok((await highlighted(page))?.includes("Week 1"), "ArrowDown wraps");
      await page.keyboard.press("ArrowUp");
      ok((await highlighted(page))?.includes("Week 2"), "ArrowUp wraps");
      await page.keyboard.press("Enter");
      await until(page, draft, `see ${tick(WEEK2)} `, "draft");
      eq(await chips(page), 1, "chips");
      await until(page, rowCount, 0, "menu closed");
      eq(await sent(page), [], "sent");
    },
  },
  {
    name: "@ menu: Tab picks the highlighted row",
    async run(page) {
      await page.keyboard.type("@summ");
      await until(page, rowCount, 1, "rows");
      await page.keyboard.press("Tab");
      await until(page, draft, `${tick(`courses/${CODE}/Exam prep/summary.md`)} `, "draft");
      ok(await focused(page), "focus stays in the box");
    },
  },
  {
    name: "@ menu: Escape closes it and it stays shut on that token; typing on reopens it",
    async run(page) {
      await page.keyboard.type("@we");
      await until(page, rowCount, 2, "open");
      await page.keyboard.press("Escape");
      await settle(page, 150);
      eq(await rowCount(page), 0, "closed after Escape and its keyup");
      await page.keyboard.type("e");
      await until(page, rowCount, 2, "reopened");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "@wee", mode: null, skills: [] }], "Enter after Escape sends the words");
    },
  },
  {
    name: "@ menu: a query matching nothing says so, and Enter sends it as typed",
    async run(page) {
      await page.keyboard.type("@zzzz");
      await until(page, (p) => bodyText(p).then((t) => t.includes("No matching files or folders.")), true, "note");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "@zzzz", mode: null, skills: [] }], "sent");
    },
  },
  {
    name: "@ menu: ArrowRight opens a folder in place, ArrowLeft closes it, Enter picks the folder",
    async run(page) {
      await page.keyboard.type("@");
      await until(page, rowCount, 6, "rows");
      await page.keyboard.press("ArrowRight");
      await until(page, rowCount, 8, "folder opened");
      ok((await rows(page))[1].includes("Week 1"), "its files under it");
      await page.keyboard.press("ArrowLeft");
      await until(page, rowCount, 6, "folder closed");
      await page.keyboard.press("Enter");
      await until(page, draft, `${tick(`courses/${CODE}/Course/Pages/`)} `, "folder chip");
    },
  },

  // The `/` menu.
  {
    name: "/ menu: Commands then Skills; filter, pick a skill chip, Enter sends it as a skill",
    async run(page) {
      await page.keyboard.type("/");
      await until(page, rowCount, 4, "/model and three skills");
      await page.keyboard.type("rev");
      await until(page, rowCount, 1, "filtered");
      ok((await highlighted(page))?.includes("review"), "review highlighted");
      await page.keyboard.press("Enter");
      await until(page, draft, "/review ", "chip and a space");
      eq(await handle(page, "pickedSkills"), ["review"], "pickedSkills");
      eq(await sent(page), [], "the pick sent nothing");
      await page.keyboard.type("this");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "/review this", mode: null, skills: ["review"] }], "sent");
    },
  },
  {
    name: "/ menu: Escape closes it; a /word matching nothing sends as typed",
    async run(page) {
      await page.keyboard.type("/");
      await until(page, rowCount, 4, "open");
      await page.keyboard.press("Escape");
      await settle(page, 150);
      eq(await rowCount(page), 0, "closed");
      await page.keyboard.type("zzz");
      await until(page, (p) => bodyText(p).then((t) => t.includes("No matching command.")), true, "no-match note");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "/zzz", mode: null, skills: [] }], "sent as typed");
    },
  },
  {
    name: "/ menu: never opens on a fraction, a/b or a path",
    async run(page) {
      for (const word of ["1/2", " and/or", " /usr/bin"]) {
        await page.keyboard.type(word);
        await settle(page);
        eq(await rowCount(page), 0, `after ${JSON.stringify(word)}`);
      }
    },
  },
  {
    name: "/ menu: picking /model takes its word out and sends nothing",
    async run(page) {
      await page.keyboard.type("hi /mod");
      await until(page, rowCount, 1, "rows");
      await page.keyboard.press("Enter");
      await until(page, draft, "hi ", "draft");
      eq(await sent(page), [], "sent");
    },
  },

  // Prompt history, the stash.
  {
    name: "history: ArrowUp from an empty box walks back, ArrowDown forward and out to empty",
    setup: { history: ["first question", `about ${tick(WEEK1)}`] },
    async run(page) {
      await page.keyboard.press("ArrowUp");
      await until(page, draft, `about ${tick(WEEK1)}`, "newest");
      eq(await chips(page), 1, "its mention is a chip");
      await page.keyboard.press("ArrowUp");
      await until(page, draft, "first question", "older");
      await page.keyboard.press("ArrowUp");
      await settle(page);
      eq(await draft(page), "first question", "stops at the oldest");
      await page.keyboard.press("ArrowDown");
      await until(page, draft, `about ${tick(WEEK1)}`, "forward");
      await page.keyboard.press("ArrowDown");
      await until(page, draft, "", "past the newest");
    },
  },
  {
    name: "history: ArrowUp in a box holding words moves nothing",
    setup: { history: ["earlier"] },
    async run(page) {
      await page.keyboard.type("typed");
      await page.keyboard.press("ArrowUp");
      await settle(page);
      eq(await draft(page), "typed", "draft");
    },
  },
  {
    name: "stash: ⌘S sets the box aside, chips and all; ⌘S on the empty box brings it back",
    setup: { draft: `keep ${tick(WEEK1)} and /review` },
    async run(page) {
      const text = `keep ${tick(WEEK1)} and /review`;
      await until(page, chips, 2, "chips");
      await page.keyboard.press(`${mod}+s`);
      await until(page, draft, "", "set aside");
      eq(await stash(page), [text], "stash");
      await page.keyboard.press(`${mod}+s`);
      await until(page, draft, text, "back");
      eq(await chips(page), 2, "chips back");
      eq(await stash(page), [], "stash emptied");
    },
  },
  {
    name: "stash: with two set aside, ⌘S on the empty box leaves it empty (it opens the menu)",
    async run(page) {
      for (const words of ["one", "two"]) {
        await page.keyboard.type(words);
        await page.keyboard.press(`${mod}+s`);
        await until(page, draft, "", `set aside ${words}`);
      }
      await page.keyboard.press(`${mod}+s`);
      await settle(page, 150);
      eq(await draft(page), "", "draft");
      eq(await stash(page), ["two", "one"], "stash, newest first");
    },
  },

  // Undo and redo.
  {
    name: "undo: typing within 600 ms is one step; ⌘Z and ⌘⇧Z walk the steps",
    async run(page) {
      await page.keyboard.type("abc");
      await page.waitForTimeout(700);
      await page.keyboard.type("def");
      await until(page, draft, "abcdef", "typed");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "abc", "undo once");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "", "undo twice");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "abc", "redo once");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "abcdef", "redo twice");
    },
  },
  {
    name: "undo: a space starts a new step",
    async run(page) {
      await page.keyboard.type("one two");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "one", "undo");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "", "undo again");
    },
  },
  {
    name: "undo: a menu pick is its own step",
    async run(page) {
      await page.keyboard.type("@week");
      await until(page, rowCount, 2, "rows");
      await page.keyboard.press("Enter");
      await until(page, chips, 1, "picked");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "@week", "undo the pick");
      eq(await chips(page), 0, "chips");
    },
  },
  {
    name: "undo: history keeps 100 steps",
    async run(page) {
      await page.keyboard.type("a ".repeat(105));
      const seen = [await draft(page)];
      for (let i = 0; i < 110; i++) {
        await page.keyboard.press(`${mod}+z`);
        const now = await draft(page);
        if (now !== seen[seen.length - 1]) seen.push(now);
      }
      eq(seen.length - 1, 100, "undo steps");
    },
  },
  {
    // A send empties the box and its history, so nothing sends twice.
    name: "undo: ⌘Z after a send does not bring the sent words back",
    async run(page) {
      await page.keyboard.type("hello");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "hello", mode: null, skills: [] }], "sent");
      await page.keyboard.press(`${mod}+z`);
      await settle(page, 150);
      eq(await draft(page), "", "after undo");
    },
  },
  {
    name: "undo: select-all and typing over chips is one step back",
    setup: { draft: `a ${tick(WEEK1)} /review` },
    async run(page) {
      await until(page, chips, 2, "chips");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.type("x");
      await until(page, draft, "x", "typed over");
      eq(await handle(page, "pickedSkills"), [], "no skill left");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, `a ${tick(WEEK1)} /review`, "undo");
      eq(await chips(page), 2, "chips back");
    },
  },

  // Every handle method.
  {
    name: "handle: insertMention swaps the @token for a chip and a space",
    async run(page) {
      await page.keyboard.type("see @wee");
      await handle(page, "insertMention", 4, WEEK1);
      await until(page, draft, `see ${tick(WEEK1)} `, "draft");
      eq((await lastEdit(page)).caret, `see ${tick(WEEK1)} `.length, "caret after the space");
      ok(await focused(page), "focus in the box");
    },
  },
  {
    name: "handle: insertSkill(start) swaps the /token; insertSkill(null) puts one at the caret, once",
    async run(page) {
      const button = page.locator('[data-spec="insert-skill"]');
      await page.keyboard.type("do /rev");
      await handle(page, "insertSkill", 3, "review");
      await until(page, draft, "do /review ", "from a token");
      await page.keyboard.type("then ");
      await button.click();
      await settle(page);
      eq(await draft(page), "do /review then ", "a skill already in the box is not added again");
      await handle(page, "clear");
      await page.keyboard.type("please");
      await button.click();
      await until(page, draft, "please /review ", "at the caret, spaced");
      ok(await focused(page), "the button took no focus");
    },
  },
  {
    // A known quirk, kept: the space before a skill chip at the end goes with it.
    name: "handle: removeSkill takes every chip of that skill out",
    setup: { draft: "a /review b /explain c /review" },
    async run(page) {
      await until(page, chips, 3, "chips");
      await handle(page, "removeSkill", "review");
      await until(page, draft, "a b /explain c", "draft");
      eq(await handle(page, "pickedSkills"), ["explain"], "pickedSkills");
    },
  },
  {
    name: "handle: insertAttachments puts chips at the caret, or at the end with no caret",
    setup: { draft: "start" },
    async run(page) {
      const late = "./attachments/late.txt";
      await page.keyboard.type(" files:");
      await handle(page, "insertAttachments", [PIC, DOC]);
      await until(page, draft, `start files: ${tick(PIC)} ${tick(DOC)} `, "at the caret");
      eq(await chips(page), 2, "chips");
      await page.locator('[data-spec="scratch"]').focus();
      await handle(page, "insertAttachments", [late]);
      await until(page, draft, `start files: ${tick(PIC)} ${tick(DOC)} ${tick(late)} `, "at the end");
    },
  },
  {
    name: "handle: removeAttachment takes that attachment's chips out",
    setup: { draft: `a ${tick(PIC)} b ${tick(DOC)} c` },
    async run(page) {
      await until(page, chips, 2, "chips");
      await handle(page, "removeAttachment", PIC);
      await until(page, draft, `a b ${tick(DOC)} c`, "draft");
    },
  },
  {
    name: "handle: removeToken drops the token up to the caret",
    async run(page) {
      await page.keyboard.type("hi /mod");
      await handle(page, "removeToken", 3);
      await until(page, draft, "hi ", "draft");
    },
  },
  {
    name: "handle: pickedSkills lists the skill chips in order",
    setup: { draft: "/explain then /review and /nope" },
    async run(page) {
      await until(page, chips, 2, "chips");
      eq(await handle(page, "pickedSkills"), ["explain", "review"], "pickedSkills");
    },
  },
  {
    name: "handle: clear empties the box; clear(true) also takes focus",
    setup: { draft: "words" },
    async run(page) {
      await page.locator('[data-spec="scratch"]').focus();
      await handle(page, "clear");
      await until(page, draft, "", "cleared");
      ok(!(await focused(page)), "clear() leaves focus where it was");
      await handle(page, "clear", true);
      ok(await focused(page), "clear(true) focuses the box");
    },
  },
  {
    name: "handle: replace swaps everything, draws chips, caret at the end",
    setup: { draft: "old" },
    async run(page) {
      await handle(page, "replace", `new ${tick(WEEK1)} /review`);
      await until(page, chips, 2, "chips");
      await page.keyboard.type("!");
      await until(page, draft, `new ${tick(WEEK1)} /review !`, "typed at the end");
    },
  },
  {
    name: "handle: prepend puts text first with a blank line, chips drawn, caret after it",
    setup: { draft: "typed" },
    async run(page) {
      await handle(page, "prepend", `back ${tick(WEEK1)}`);
      await until(page, draft, `back ${tick(WEEK1)}\n\ntyped`, "draft");
      eq(await chips(page), 1, "chips");
      await page.keyboard.type("Z");
      await until(page, draft, `back ${tick(WEEK1)}Z\n\ntyped`, "caret after the prepended text");
    },
  },
  {
    name: "handle: append adds plain text after a blank line",
    setup: { draft: "typed  " },
    async run(page) {
      await handle(page, "append", "more");
      await until(page, draft, "typed\n\nmore", "after words");
      await handle(page, "clear");
      await handle(page, "append", tick(WEEK1));
      await until(page, draft, tick(WEEK1), "into an empty box");
      eq(await chips(page), 0, "appended text is never a chip");
    },
  },

  // IME composition: the Enter that accepts a composition is the IME's.
  {
    name: "ime: Enter inside a composition (keydown with isComposing) does not send",
    async run(page) {
      await page.keyboard.type("nihon ");
      await composeAndEnter(page, "日本", "chromium");
      await settle(page, 150);
      eq(await sent(page), [], "sent");
    },
  },
  {
    name: "ime: Enter accepting a composition in WebKit's order (compositionend, then keydown 229) does not send",
    async run(page) {
      await page.keyboard.type("nihon ");
      await composeAndEnter(page, "日本", "webkit");
      await settle(page, 150);
      eq(await sent(page), [], "sent");
    },
  },

  // Code blocks.
  {
    name: "code: the third backtick mid-message opens a block, closed, between text that stays text",
    setup: { draft: "before\nafter" },
    async run(page) {
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press(`${mod}+ArrowRight`);
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("``");
      eq(await draft(page), "before\n``\nafter", "two are text");
      await page.keyboard.type("`");
      await until(page, draft, "before\n```\n\n```\nafter", "the block, closed");
      await page.keyboard.type("x = 1");
      await until(page, draft, "before\n```\nx = 1\n```\nafter", "typed into the code");
      eq((await headers(page)).length, 1, "its header");
      eq(await sent(page), [], "nothing sent");
    },
  },
  {
    name: "code: backticks after text on a line, or typed in a block, stay text",
    async run(page) {
      await page.keyboard.type("use ```");
      await settle(page);
      eq(await draft(page), "use ```", "after text");
      await handle(page, "replace", "```\nx\n```");
      await page.keyboard.press("Enter");
      await page.keyboard.type("```");
      await settle(page);
      eq((await headers(page)).length, 1, "no second block");
    },
  },
  {
    name: "code: the third backtick under a fence left open makes one block; under typed code it closes it",
    setup: { draft: "```\n" },
    async run(page) {
      await page.keyboard.type("```");
      await until(page, draft, "```\n\n```", "one empty block");
      await page.keyboard.type("x");
      await until(page, draft, "```\nx\n```", "the caret in it");
      await handle(page, "replace", "```py\nx = 1\n");
      await page.keyboard.type("```");
      await until(page, draft, "```py\nx = 1\n```", "closed as typed");
      eq((await headers(page)).length, 1, "one block");
    },
  },
  {
    name: "code: an untagged block says its guess; a tagged one does not",
    async run(page) {
      await page.keyboard.type("```");
      for (const line of ["def greet(name):", "print(name)", "return True"]) {
        await page.keyboard.type(line);
        await page.keyboard.press("Enter");
      }
      await until(page, headerText, ["Python· guessed"], "guessed");
      await handle(page, "replace", "```rust\nfn main() {}\n```");
      await until(page, headerText, ["Rust"], "tagged");
    },
  },
  {
    name: "code: the picker searches, picks with the keys, and rewrites the fence",
    setup: { draft: "look\n```py\nx = 1\n```" },
    async run(page) {
      await page.locator(`${BOX} [data-code-language]`).click();
      await page.waitForSelector('[aria-label="Search languages"]');
      eq(await page.locator('[role="option"][aria-selected="true"]').textContent(), "Python", "opens on the current language");
      ok((await page.locator('[role="option"]:has([aria-label="Current"])').textContent()).includes("Python"), "the current one is checked");
      await page.keyboard.type("ru");
      await until(page, (p) => p.locator('[role="option"]').allTextContents(), ["Rust", "Ruby"], "filtered");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await until(page, draft, "look\n```ruby\nx = 1\n```", "the fence's tag");
      eq(await page.locator('[aria-label="Search languages"]').count(), 0, "closed");
      ok(await focused(page), "focus back in the box");
      await page.keyboard.type("!");
      await until(page, draft, "look\n```ruby\nx = 1!\n```", "the caret at the end of the code");
    },
  },
  {
    name: "code: the picker's pointer highlights a row and never scrolls the list; a wheel under a still pointer keeps the highlight",
    setup: { draft: "look\n```py\nx = 1\n```" },
    async run(page) {
      await page.locator(`${BOX} [data-code-language]`).click();
      await page.waitForSelector('[aria-label="Search languages"]');
      // Half a row scrolled, so the bottom row is cut by the list's edge.
      const edge = await page.evaluate((sel) => {
        const list = document.querySelector(sel);
        list.scrollTop = list.querySelector('[role="option"]').offsetHeight / 2;
        const r = list.getBoundingClientRect();
        const cut = [...list.querySelectorAll('[role="option"]')].find((o) => {
          const b = o.getBoundingClientRect();
          return b.top < r.bottom - 2 && b.bottom > r.bottom + 2;
        });
        return { x: r.left + 40, y: (cut.getBoundingClientRect().top + r.bottom) / 2, mid: r.top + r.height / 2, cut: cut.textContent, top: list.scrollTop };
      }, PICKER_LIST);
      await page.mouse.move(edge.x, edge.mid);
      await page.mouse.move(edge.x, edge.y, { steps: 4 });
      await settle(page, 150);
      eq(await pickerRow(page), edge.cut, "the row the pointer moved onto is highlighted");
      eq(await pickerTop(page), edge.top, "and the list did not scroll to it");
      await page.mouse.move(edge.x, edge.mid, { steps: 4 });
      await settle(page);
      const held = await pickerRow(page);
      for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 25);
      await settle(page, 300);
      eq(await pickerTop(page), edge.top + 100, "the wheel alone scrolled the list");
      eq(await pickerRow(page), held, "rows sliding under the still pointer left the highlight");
    },
  },
  {
    name: "code: the picker's arrow keys bring the highlighted row into view, and a still pointer does not take it back",
    setup: { draft: "look\n```py\nx = 1\n```" },
    async run(page) {
      await page.locator(`${BOX} [data-code-language]`).click();
      await page.waitForSelector('[aria-label="Search languages"]');
      const first = await page.locator('[role="option"]').first().boundingBox();
      await page.mouse.move(first.x + 40, first.y + first.height / 2, { steps: 3 });
      await until(page, pickerRow, "Plain text", "the pointer's row");
      await page.keyboard.press("ArrowUp");
      await settle(page, 150);
      const last = await page.locator('[role="option"]').last().textContent();
      eq(await pickerRow(page), last, "wrapped to the last row");
      ok(await pickerRowShown(page), "the last row is in view");
      ok((await pickerTop(page)) > 0, "the list scrolled to it");
      await page.keyboard.press("ArrowDown");
      await settle(page, 150);
      eq(await pickerRow(page), "Plain text", "wrapped to the first row");
      ok(await pickerRowShown(page), "the first row is in view");
    },
  },
  {
    name: "code: Enter keeps the indent, Tab indents, Shift+Tab outdents, Esc then Tab leaves",
    async run(page) {
      await page.keyboard.type("```");
      await page.keyboard.type("if x:");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.type("y");
      await page.keyboard.press("Enter");
      await page.keyboard.type("z");
      await until(page, draft, "```\nif x:\n    y\n    z\n```", "indent kept");
      await page.keyboard.press("Shift+Tab");
      await until(page, draft, "```\nif x:\n    y\nz\n```", "outdented");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
      await settle(page);
      ok(!(await focused(page)), "Esc then Tab left the box");
      eq(await draft(page), "```\nif x:\n    y\nz\n```", "and wrote nothing");
    },
  },
  {
    name: "code: Backspace at the start of an empty block removes it; of a full one does nothing",
    setup: { draft: "hi" },
    async run(page) {
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("```");
      await until(page, draft, "hi\n```\n\n```", "a block");
      await page.keyboard.press("Backspace");
      await until(page, draft, "hi", "removed");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("```");
      await page.keyboard.type("x");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Backspace");
      await settle(page);
      eq(await draft(page), "hi\n```\nx\n```", "a full block stays");
    },
  },
  {
    name: "code: plain Enter in a block adds a line; ⌘↩ sends the exact fenced markdown",
    async run(page) {
      await page.keyboard.type("Why does this fail?");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("```");
      await page.keyboard.type("let a = 1");
      await page.keyboard.press("Enter");
      await page.keyboard.type("a()");
      eq(await sent(page), [], "Enter sent nothing");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "Why does this fail?\n```\nlet a = 1\na()\n```", mode: null, skills: [] }], "sent");
    },
  },
  {
    name: "code: ⌘↩ in a block sends, never flips, while a turn runs",
    setup: { running: true, draft: "```\nx\n```" },
    async run(page) {
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "```\nx\n```", mode: "steer", skills: [] }], "sent as Enter outside would");
    },
  },
  {
    name: "code: a backticked path in a block stays text; outside it is a chip",
    setup: { draft: `see ${tick(WEEK1)}\n\`\`\`\nopen(${tick(WEEK2)})\n\`\`\`` },
    async run(page) {
      await until(page, chips, 1, "one chip");
      eq(await page.locator(`${BOX} [data-path]`).getAttribute("data-path"), WEEK1, "the one outside");
      await page.keyboard.type("@we");
      await settle(page, 200);
      eq(await rowCount(page), 0, "no menu in code");
    },
  },
  {
    name: "code: arrows step over the header and through the closing fence",
    setup: { draft: "top\n```py\nx\n```\nend" },
    async run(page) {
      const caret = (p) => lastEdit(p).then((e) => e?.caret);
      const text = "top\n```py\nx\n```\nend";
      await page.keyboard.press(`${mod}+ArrowUp`);
      await page.keyboard.press(`${mod}+ArrowRight`);
      await page.keyboard.press("ArrowRight");
      await until(page, caret, text.indexOf("x"), "ArrowRight from the line above lands in the code");
      await page.keyboard.press("ArrowLeft");
      await until(page, caret, 3, "and ArrowLeft steps back over the header");
      await page.keyboard.press("ArrowDown");
      await until(page, caret, text.indexOf("x"), "ArrowDown goes into the code");
      eq(await fenceShown(page), false, "the closing fence hidden");
      await page.keyboard.press("ArrowDown");
      // Onto the line below, at the column the eye goes to (the code sits inset).
      await until(page, (p) => caret(p).then((c) => c >= text.indexOf("end")), true, "ArrowDown from the last line leaves the block");
      await page.keyboard.press(`${mod}+ArrowUp`);
      await page.keyboard.press(`${mod}+ArrowRight`);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press(`${mod}+ArrowRight`);
      await page.keyboard.press("ArrowRight");
      await until(page, fenceShown, true, "ArrowRight from the code's end reaches the fence, shown");
      await page.keyboard.press("ArrowDown");
      await until(page, fenceShown, false, "hidden again past it");
    },
  },
  {
    name: "code: typing on a fence line goes beside the block, which stays whole",
    setup: { draft: "```py\nx\n```" },
    async run(page) {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.type("after");
      await until(page, draft, "```py\nx\n```\nafter", "below");
      await page.keyboard.press(`${mod}+ArrowUp`);
      await page.keyboard.type("above");
      await until(page, draft, "above\n```py\nx\n```\nafter", "above");
    },
  },
  {
    name: "code: a block the third backtick opened undoes to the two typed, then to nothing",
    async run(page) {
      await page.keyboard.type("```");
      await until(page, draft, "```\n\n```", "the block");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "``", "back to the backticks");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "", "and to nothing");
      await page.keyboard.press(`${mod}+Shift+z`);
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "```\n\n```", "redone");
    },
  },
  {
    name: "code: a tutor's code question opens the box on an empty block in its language, caret inside",
    setup: { question: "type: code\nlanguage: python" },
    async run(page) {
      await until(page, headers, ["Python"], "a Python block");
      // Focused as a pick or a drag hands the box back: the caret at its end.
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("return 1");
      await until(page, written, ["```python\nreturn 1\n```"], "typed into the block");
    },
  },
  ...[
    { mode: "Chat", setup: {} },
    { mode: "Learn", setup: { learn: true } },
    { mode: "a written answer", setup: { question: "type: short" } },
    { mode: "a multi-part answer", setup: { question: "type: short\nparts: a, b" } },
  ].map(({ mode, setup }) => ({
    name: `code: no Text / Code menu in ${mode}`,
    setup,
    async run(page) {
      await settle(page, 200);
      eq(await page.locator('[aria-label="Text or code"], [aria-label="Code language"]').count(), 0, "no menus");
      eq(await page.getByText("Text", { exact: true }).count(), 0, "no Text label");
    },
  })),

  // Maths. With the engine loaded the maths the caret is in is edited in the
  // note's visual field; before it loads, and for maths the field cannot
  // read, the box shows the TeX source, with the keys pinned under
  // "before the engine loads".
  {
    name: "maths: $ opens an empty inline field; \\frac, Tab, a, Tab, b writes $\\frac{a}{b}$; leaving draws it and Enter sends the TeX as written",
    async run(page) {
      await page.keyboard.type("so $");
      await until(page, fieldOpen, "inline", "an empty inline field");
      eq(await draft(page), "so $$", "the pair");
      ok(await inField(page), "the field has the keys");
      await page.keyboard.type("\\frac");
      await page.keyboard.press("Tab");
      await page.keyboard.type("a");
      await page.keyboard.press("Tab");
      await page.keyboard.type("b");
      await until(page, draft, "so $\\frac{a}{b}$", "the field wrote it");
      eq(await maths(page), [], "the field stands in for the rendering");
      await page.keyboard.press("Escape");
      await until(page, fieldOpen, null, "Escape left the field");
      ok(await focused(page), "the text has the keys again");
      await page.keyboard.type(" ok");
      await until(page, draft, "so $\\frac{a}{b}$ ok", "typed on after it");
      await until(page, maths, ["inline"], "rendered");
      ok(!(await boxText(page)).includes("frac"), "no TeX on screen");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "so $\\frac{a}{b}$ ok", mode: null, skills: [] }], "sent as written");
    },
  },
  {
    // The edit model writes a script's braces: `x^2` typed is `x^{2}`.
    name: "maths: x^2 typed in the field is $x^{2}$, the field's TeX; two ArrowRights leave it and it renders",
    async run(page) {
      await page.keyboard.type("$x^2");
      await until(page, draft, "$x^{2}$", "the field's TeX");
      await page.keyboard.press("ArrowRight");
      eq(await fieldOpen(page), "inline", "the first leaves the script");
      await page.keyboard.press("ArrowRight");
      await until(page, fieldOpen, null, "the second leaves the maths");
      eq(await caretAt(page), 7, "the caret just after it");
      await page.keyboard.type(" ok");
      await until(page, draft, "$x^{2}$ ok", "typed on");
      await until(page, maths, ["inline"], "rendered");
    },
  },
  {
    name: "maths: arrows open inline maths at the end they come from and leave it the same way; the caret at its edge keeps it drawn",
    setup: { draft: "a $x^2$ b" },
    async run(page) {
      await until(page, maths, ["inline"], "rendered with the caret at the end");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      eq(await caretAt(page), 7, "the caret at its edge");
      eq(await maths(page), ["inline"], "still drawn there");
      await page.keyboard.press("ArrowLeft");
      await until(page, fieldOpen, "inline", "ArrowLeft opens it");
      ok(await inField(page), "the field has the keys");
      await page.keyboard.type("y");
      await until(page, draft, "a $x^2y$ b", "at its end");
      await page.keyboard.press("ArrowRight");
      await until(page, fieldOpen, null, "ArrowRight leaves at its end");
      eq(await caretAt(page), 8, "after the maths");
      await page.keyboard.press(`${mod}+ArrowLeft`);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await until(page, fieldOpen, "inline", "ArrowRight from before it opens it");
      await page.keyboard.type("2");
      await until(page, draft, "a $2x^2y$ b", "at its start");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await until(page, fieldOpen, null, "ArrowLeft leaves at its start");
      eq(await caretAt(page), 2, "before the maths");
      await until(page, maths, ["inline"], "drawn again");
    },
  },
  {
    name: "maths: a press on a rendering opens the field where it landed",
    setup: { draft: "a $wxyz$ b" },
    async run(page) {
      await until(page, maths, ["inline"], "rendered");
      const height = await boxHeight(page);
      const box = await page.locator(`${BOX} .cm-math`).boundingBox();
      await page.mouse.click(box.x + 2, box.y + box.height / 2);
      await until(page, fieldOpen, "inline", "the field opens");
      ok(await inField(page), "with the keys");
      eq(await boxHeight(page), height, "the line keeps its height");
      const open = await fieldBox(page);
      ok(Math.abs(open.top - Math.round(box.y)) <= 2, `the field where the rendering was: ${open.top} vs ${box.y}`);
      await page.keyboard.type("v");
      await until(page, draft, "a $vwxyz$ b", "the caret at the left end");
      await page.keyboard.press("Escape");
      await until(page, maths, ["inline"], "drawn again");
      const wide = await page.locator(`${BOX} .cm-math`).boundingBox();
      await page.mouse.click(wide.x + wide.width - 2, wide.y + wide.height / 2);
      await until(page, fieldOpen, "inline", "the field opens again");
      await page.keyboard.type("q");
      await until(page, draft, "a $vwxyzq$ b", "the caret at the right end");
    },
  },
  {
    name: "maths: focus leaving the box draws the maths the caret is in; focus back opens its field again",
    setup: { draft: "a $x^2$" },
    async run(page) {
      await page.keyboard.press("ArrowLeft");
      await until(page, fieldOpen, "inline", "the field");
      await page.locator('[data-spec="scratch"]').focus();
      await until(page, fieldOpen, null, "closed once focus leaves");
      eq(await maths(page), ["inline"], "drawn");
      await page.locator(BOX).focus();
      await until(page, fieldOpen, "inline", "open again with focus back, the caret still in it");
      ok(await inField(page), "the field has the keys");
      eq(await draft(page), "a $x^2$", "the draft untouched");
    },
  },
  {
    name: "maths: $5 and $10 stays text, and so do $ x$ and $x $",
    setup: { draft: "costs $5 and $10 total\nnot $ x$ or $x $ either" },
    async run(page) {
      await settle(page, 150);
      eq(await maths(page), [], "nothing rendered");
      await page.keyboard.press(`${mod}+ArrowLeft`);
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "costs $5 and $10 total\nnot $ x$ or $x $ either", mode: null, skills: [] }], "sent as typed");
    },
  },
  {
    name: "maths: a $$ block renders as a block; arrows open its field at the near end and leave it to the line beside; a press opens it",
    setup: { draft: "above\n$$\n\\sum_{i=1}^{n} i\n$$\nbelow" },
    async run(page) {
      await until(page, maths, ["display"], "a block");
      ok(!(await boxText(page)).includes("\\sum"), "no TeX on screen");
      await page.keyboard.press("ArrowUp");
      await until(page, fieldOpen, "block", "ArrowUp from below opens its field");
      ok(await inField(page), "the field has the keys");
      await page.keyboard.type("+1");
      await until(page, draft, "above\n$$\n\\sum_{i=1}^{n} i+1\n$$\nbelow", "at its end");
      await page.keyboard.press("ArrowDown");
      await until(page, fieldOpen, null, "ArrowDown leaves it");
      eq(await caretAt(page), "above\n$$\n\\sum_{i=1}^{n} i+1\n$$\n".length, "onto the line below");
      await page.keyboard.press(`${mod}+ArrowUp`);
      await page.keyboard.press(`${mod}+ArrowRight`);
      await page.keyboard.press("ArrowDown");
      await until(page, fieldOpen, "block", "ArrowDown from above opens it");
      await page.keyboard.type("2");
      await until(page, draft, "above\n$$\n2\\sum_{i=1}^{n} i+1\n$$\nbelow", "at its start");
      await page.keyboard.press("ArrowUp");
      await until(page, fieldOpen, null, "ArrowUp leaves it");
      eq(await caretAt(page), "above".length, "onto the line above");
      await until(page, maths, ["display"], "drawn again");
      await page.locator(`${BOX} .cm-math-display`).click();
      await until(page, fieldOpen, "block", "a press opens it");
      eq(await draft(page), "above\n$$\n2\\sum_{i=1}^{n} i+1\n$$\nbelow", "nothing written by opening");
    },
  },
  {
    name: "maths: nothing in a code block or inline code renders, nor maths around a chip",
    setup: { draft: `\`\`\`\n$x$\n$$\ny\n$$\n\`\`\`\nsee \`$z$\` and $a ${tick(WEEK1)} b$ end` },
    async run(page) {
      await until(page, chips, 1, "the chip");
      await settle(page, 150);
      eq(await maths(page), [], "no maths");
      eq((await headers(page)).length, 1, "the code block");
    },
  },
  {
    name: "maths: the caret in maths around a chip opens no field; it is text",
    setup: { draft: `$a ${tick(WEEK1)} b$` },
    async run(page) {
      await until(page, chips, 1, "the chip");
      await page.keyboard.press(`${mod}+ArrowLeft`);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await settle(page, 150);
      eq(await fieldOpen(page), null, "no field");
      await page.keyboard.type("z");
      await until(page, draft, `$az ${tick(WEEK1)} b$`, "typed as text");
    },
  },
  {
    name: "maths: $ typed in a code block is a character",
    setup: { draft: "```\nx\n```" },
    async run(page) {
      await page.keyboard.type("$");
      await until(page, draft, "```\nx$\n```", "one $");
      await page.keyboard.type("$");
      await until(page, draft, "```\nx$$\n```", "and no block");
    },
  },
  {
    name: "maths: with the @ menu open above a $$ block, arrows move the menu",
    setup: { draft: "\n$$\nx\n$$" },
    async run(page) {
      await page.keyboard.press(`${mod}+ArrowUp`);
      await until(page, maths, ["display"], "the block drawn");
      await page.keyboard.type("@");
      await until(page, (p) => rowCount(p).then((n) => n > 1), true, "the menu");
      const first = await highlighted(page);
      await page.keyboard.press("ArrowDown");
      await until(page, (p) => highlighted(p).then((h) => h !== first), true, "the highlight moved");
      eq(await caretAt(page), 1, "the caret stayed");
      eq(await maths(page), ["display"], "the block still drawn");
      await page.keyboard.press("Escape");
      await page.keyboard.press("ArrowDown");
      await until(page, fieldOpen, "block", "with the menu shut, ArrowDown opens the block's field");
      eq(await caretAt(page), "@\n$$".length, "at its start");
    },
  },
  {
    name: "maths: a chip right beside maths stays a chip, and the maths renders",
    setup: { draft: `${tick(WEEK1)}$x$ and $y$${tick(WEEK2)}` },
    async run(page) {
      await until(page, chips, 2, "two chips");
      await until(page, maths, ["inline", "inline"], "both maths rendered");
      await page.keyboard.press("ArrowLeft");
      await settle(page);
      eq(await maths(page), ["inline", "inline"], "stepping over the chip reaches the maths' edge, which keeps it drawn");
      eq(await chips(page), 2, "the chips stay");
      await page.keyboard.type("2");
      await until(page, draft, `${tick(WEEK1)}$x$ and $y$2${tick(WEEK2)}`, "typed between them");
    },
  },
  {
    name: "maths: $ before a word or after \\ is a character",
    setup: { draft: "5" },
    async run(page) {
      await page.keyboard.press(`${mod}+ArrowLeft`);
      await page.keyboard.type("$");
      await until(page, draft, "$5", "before a word");
      await handle(page, "clear", true);
      await page.keyboard.type("\\$");
      await until(page, draft, "\\$", "after \\");
    },
  },
  {
    name: "maths: $ pairs, Backspace takes an empty pair, a second $ makes a block on lines of its own",
    async run(page) {
      await page.keyboard.type("x $");
      await until(page, draft, "x $$", "a pair");
      eq(await caretAt(page), 3, "the caret inside it");
      await page.keyboard.press("Backspace");
      await until(page, draft, "x ", "Backspace takes the empty pair");
      await page.keyboard.type("$$");
      await until(page, draft, "x\n$$\n\n$$", "a block, the text before it on its own line");
      eq(await caretAt(page), "x\n$$\n".length, "the caret on its middle line");
      await until(page, fieldOpen, "block", "an empty block field");
      await page.keyboard.type("y");
      await until(page, draft, "x\n$$\ny\n$$", "typed into it");
    },
  },
  {
    name: "maths: at a line's start too, $ is an empty inline field and a second $ a block",
    async run(page) {
      await page.keyboard.type("$");
      await until(page, fieldOpen, "inline", "an inline field on the line's $$");
      await page.keyboard.type("$");
      await until(page, draft, "$$\n\n$$", "a block");
      await until(page, fieldOpen, "block", "its field");
      await page.keyboard.type("x");
      await until(page, draft, "$$\nx\n$$", "typed into it");
    },
  },
  {
    name: "maths: prices typed key by key stay text: $5 and $10",
    async run(page) {
      await page.keyboard.type("$5 and $10");
      await until(page, draft, "$5 and $10", "exactly as typed, no closing $ added");
      eq(await caretAt(page), "$5 and $10".length, "the caret after the last digit");
      eq(await maths(page), [], "nothing rendered with the caret there");
      eq(await fieldOpen(page), null, "no field");
      await page.locator('[data-spec="scratch"]').focus();
      await settle(page, 150);
      eq(await maths(page), [], "nor with the box out of focus");
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "$5 and $10", mode: null, skills: [] }], "sent as typed");
    },
  },
  {
    name: "maths: $5 typed alone is $5, the caret after the 5",
    async run(page) {
      await page.keyboard.type("$5");
      await until(page, draft, "$5", "no closing $");
      eq(await caretAt(page), 2, "the caret after the digit");
      ok(await focused(page), "the text has the keys");
      await page.keyboard.type("0");
      await until(page, draft, "$50", "the next digit after it");
    },
  },
  {
    name: "maths: $2x+1$ typed key by key is exactly that and renders",
    async run(page) {
      await page.keyboard.type("$2x+1$");
      await until(page, draft, "$2x+1$", "the digit dropped the pair's closer, the typed $ closes it");
      await page.keyboard.type(" ok");
      await until(page, draft, "$2x+1$ ok", "typed on");
      await until(page, maths, ["inline"], "rendered once the caret leaves it");
    },
  },
  {
    name: "maths: before the engine loads, $x^2$ typed key by key still pairs and steps over its closer",
    setup: { lateMaths: true },
    async run(page) {
      await page.keyboard.type("$x^2");
      await until(page, draft, "$x^2$", "paired, the caret inside");
      await page.keyboard.type("$");
      await until(page, draft, "$x^2$", "the typed $ stepped over the closer");
      eq(await caretAt(page), 5, "the caret past it");
      await page.keyboard.type(" ok");
      await until(page, maths, ["pending"], "drawn as its source");
      await page.evaluate(() => window.__loadMaths());
      await until(page, maths, ["inline"], "rendered once it loads");
    },
  },
  {
    // A price then maths on one line. The text is exactly as typed; the
    // composer's grammar (`DollarMathSyntax`) reads `$5 so $x=5$` as one span,
    // since it skips a `$` after a space and closes on the last `$`, so the
    // box draws "5 so $x=5" as one span of TeX that does not render.
    name: "maths: a price then maths on one line (costs $5 so $x=5$) is typed exactly; the box draws it as one span that does not render",
    async run(page) {
      await page.keyboard.type("costs $5 so $x=5$");
      await until(page, draft, "costs $5 so $x=5$", "exactly as typed");
      await page.keyboard.type(" ok");
      await until(page, maths, ["error"], "one span from the price's $, its TeX marked as not rendering");
      eq(await page.locator(`${BOX} .cm-math-error`).textContent(), "5 so $x=5", "its source");
    },
  },
  {
    name: "maths: before the engine loads, Enter in a $$ block adds a line, ⌘↩ sends; in inline maths and a one-line $$x$$ Enter sends",
    setup: { lateMaths: true },
    async run(page) {
      await page.keyboard.type("$$");
      await page.keyboard.type("a = 1");
      await page.keyboard.press("Enter");
      await page.keyboard.type("b");
      await until(page, draft, "$$\na = 1\nb\n$$", "Enter added a line");
      eq(await sent(page), [], "nothing sent");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "$$\na = 1\nb\n$$", mode: null, skills: [] }], "⌘↩ sent the block");
      await until(page, draft, "", "emptied");
      await page.keyboard.type("$x");
      await until(page, draft, "$x$", "inline maths, the caret in it");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((s) => s.length), 2, "Enter sent it");
      await handle(page, "replace", "$$x$$");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((s) => s.map((m) => m.text)), ["$$\na = 1\nb\n$$", "$x$", "$$x$$"], "and a one-line block");
    },
  },
  {
    name: "maths: Enter in the field: in inline maths it leaves, in a block it adds a line after it; neither sends; Enter then sends",
    async run(page) {
      await page.keyboard.type("$x");
      await page.keyboard.press("Enter");
      await until(page, fieldOpen, null, "Enter left the inline field");
      eq(await caretAt(page), 3, "the caret after the maths");
      eq(await sent(page), [], "nothing sent");
      await page.keyboard.press("Enter");
      await until(page, sent, [{ text: "$x$", mode: null, skills: [] }], "the next Enter sends");
      await page.keyboard.type("$$y");
      await until(page, draft, "$$\ny\n$$", "a block");
      await page.keyboard.press("Enter");
      await until(page, draft, "$$\ny\n$$\n", "a line after the block");
      eq(await fieldOpen(page), null, "the field closed");
      eq(await caretAt(page), "$$\ny\n$$\n".length, "the caret on the new line");
      await until(page, maths, ["display"], "the block drawn");
      eq((await sent(page)).length, 1, "nothing more sent");
      await page.keyboard.type("so");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((s) => s.map((m) => m.text)), ["$x$", "$$\ny\n$$\nso"], "sent from the text");
    },
  },
  {
    name: "maths: a block that is the whole box: ArrowDown off its last row, ArrowRight at its end and Escape make a line after it; ArrowUp off its first row and ArrowLeft at its start a line before it; one undo takes the line",
    async run(page) {
      const block = "$$\nx \\\\\ny\n$$";
      const exits = [
        [["ArrowDown"], `${block}\n`, block.length + 1],
        [["ArrowRight"], `${block}\n`, block.length + 1],
        [["Escape"], `${block}\n`, block.length + 1],
        [["ArrowUp", "ArrowUp"], `\n${block}`, 0],
        [["ArrowUp", `${mod}+ArrowLeft`, "ArrowLeft"], `\n${block}`, 0],
      ];
      for (const [keys, text, caret] of exits) {
        await handle(page, "replace", block);
        await until(page, fieldOpen, "block", `${keys}: the block's field`);
        await until(page, inField, true, `${keys}: with the keys`);
        for (const key of keys) await page.keyboard.press(key);
        await until(page, draft, text, `${keys} made a line`);
        eq(await caretAt(page), caret, `${keys}: the caret on it`);
        eq(await fieldOpen(page), null, `${keys}: the field closed`);
        ok(await focused(page), `${keys}: the text has the keys`);
        await page.keyboard.press(`${mod}+z`);
        await until(page, draft, block, `${keys}: one undo takes the line`);
      }
      eq(await sent(page), [], "nothing sent");
    },
  },
  {
    name: "maths: a block that ends the box after text: ArrowDown, ArrowRight and Escape make the line after it; ArrowUp off its first row goes to the text, making none",
    async run(page) {
      const block = "see\n$$\nx\n$$";
      for (const key of ["ArrowDown", "ArrowRight", "Escape"]) {
        await handle(page, "replace", block);
        await until(page, fieldOpen, "block", `${key}: the block's field`);
        await until(page, inField, true, `${key}: with the keys`);
        await page.keyboard.press(key);
        await until(page, draft, `${block}\n`, `${key} made the line after`);
        eq(await caretAt(page), block.length + 1, `${key}: the caret on it`);
        ok(await focused(page), `${key}: the text has the keys`);
      }
      await handle(page, "replace", block);
      await until(page, inField, true, "the field again");
      await page.keyboard.press("ArrowUp");
      await until(page, fieldOpen, null, "ArrowUp left it");
      eq(await draft(page), block, "no line made");
      eq(await caretAt(page), "see".length, "onto the text above");
    },
  },
  {
    name: "maths: + › Maths block in an empty box, written, then ArrowDown, text and Enter sends exactly the block then the text; a line made and left empty is not sent",
    async run(page) {
      let reached = false;
      for (let i = 0; i < 6 && !reached; i++) {
        await page.keyboard.press("Alt+Tab");
        reached = await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, INSERT);
      }
      ok(reached, "Tab reaches the +");
      await page.keyboard.press("Enter");
      await until(page, menuItems, ["Code block", "Maths block", "Attach file or picture"], "the menu");
      await page.keyboard.press("ArrowDown");
      await until(page, highlightedItem, "Maths block", "Maths block highlighted");
      await page.keyboard.press("Enter");
      await until(page, draft, "$$\n\n$$", "an empty block, the whole box");
      await until(page, inField, true, "its field has the keys");
      await page.keyboard.type("x^2");
      await until(page, draft, "$$\nx^{2}\n$$", "written");
      await page.keyboard.press("ArrowDown");
      await until(page, draft, "$$\nx^{2}\n$$\n", "a line after it");
      await page.keyboard.type("so");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((m) => m.map((x) => x.text)), ["$$\nx^{2}\n$$\nso"], "the block then the text");
      await page.keyboard.type("$$");
      await page.keyboard.type("y");
      await page.keyboard.press("Escape");
      await until(page, draft, "$$\ny\n$$\n", "Escape made a line after it");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((m) => m.map((x) => x.text)), ["$$\nx^{2}\n$$\nso", "$$\ny\n$$"], "sent with no blank line after");
      await page.keyboard.type("$$");
      await page.keyboard.type("z");
      await page.keyboard.press("ArrowUp");
      await until(page, draft, "\n$$\nz\n$$", "ArrowUp made a line before it");
      await page.keyboard.press("Enter");
      await until(page, (p) => sent(p).then((m) => m.at(-1)?.text), "$$\nz\n$$", "nor one before");
    },
  },
  {
    name: "maths: ⌘↩ in the field sends exactly what it shows, a \\command still being typed included",
    async run(page) {
      await page.keyboard.type("try $");
      await page.keyboard.type("\\alpha");
      eq(await draft(page), "try $$", "the command is still being typed");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "try $\\alpha$", mode: null, skills: [] }], "sent with the command in it");
      await until(page, draft, "", "emptied");
      ok(await inBox(page), "focus stays in the box");
      await page.keyboard.type("$$x+1");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, (p) => sent(p).then((s) => s.map((m) => m.text)), ["try $\\alpha$", "$$\nx+1\n$$"], "a block too");
    },
  },
  {
    name: "maths: a \\command being typed is kept by the Send button, by append and by replace's reading of the box",
    async run(page) {
      await page.keyboard.type("$\\beta");
      eq(await draft(page), "$$", "still being typed");
      await handle(page, "append", "said aloud");
      await until(page, draft, "$\\beta$\n\nsaid aloud", "append kept it");
      await handle(page, "replace", "$x$");
      await page.keyboard.press("ArrowLeft");
      await until(page, fieldOpen, "inline", "the field");
      await page.keyboard.type("\\gamma");
      await page.getByRole("button", { name: "Send message" }).click();
      await until(page, (p) => sent(p).then((s) => s.map((m) => m.text)), ["$x\\gamma$"], "the Send button sent it");
    },
  },
  {
    name: "maths: Backspace at the start of an empty $$ block removes it",
    setup: { draft: "hi" },
    async run(page) {
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("$$");
      await until(page, draft, "hi\n$$\n\n$$", "a block");
      await page.keyboard.press("Backspace");
      await until(page, draft, "hi", "removed");
    },
  },
  {
    name: "maths: before the engine loads, @ and / typed in maths open no menu",
    setup: { lateMaths: true },
    async run(page) {
      await page.keyboard.type("$@we");
      await settle(page, 200);
      eq(await draft(page), "$@we$", "in inline maths");
      eq(await rowCount(page), 0, "no @ menu");
      ok(!(await lastEdit(page)).masked.includes("@"), "masked");
      await handle(page, "clear", true);
      await page.keyboard.type("$$");
      await page.keyboard.type("a /re");
      await settle(page, 200);
      eq(await draft(page), "$$\na /re\n$$", "in a block");
      eq(await rowCount(page), 0, "no / menu");
      await handle(page, "clear", true);
      await page.keyboard.type("@we");
      await until(page, (p) => rowCount(p).then((n) => n > 0), true, "outside maths the menu opens");
    },
  },
  {
    name: "maths: @ and / typed in the field open no menu; after leaving it @ does",
    async run(page) {
      await page.keyboard.type("$@");
      await settle(page, 200);
      eq(await rowCount(page), 0, "no @ menu");
      ok(!(await lastEdit(page)).masked.includes("@"), "masked");
      await page.keyboard.type("/");
      await settle(page, 200);
      eq(await rowCount(page), 0, "no / menu");
      ok(await inField(page), "still in the field");
      await page.keyboard.press("Escape");
      await until(page, fieldOpen, null, "left");
      await page.keyboard.type(" @we");
      await until(page, (p) => rowCount(p).then((n) => n > 0), true, "in the text the menu opens");
    },
  },
  {
    name: "maths: TeX that does not render shows its source, marked",
    setup: { draft: "bad $\\frac{a$ here" },
    async run(page) {
      await until(page, maths, ["error"], "an error");
      eq(await page.locator(`${BOX} .cm-math-error`).textContent(), "\\frac{a", "its source");
    },
  },
  {
    name: "maths: maths the field cannot read is typed as TeX source; once it reads, the field takes it",
    setup: { draft: "bad $\\frac{a$ here" },
    async run(page) {
      await until(page, maths, ["error"], "drawn as an error");
      await page.keyboard.press(`${mod}+ArrowLeft`);
      for (let i = 0; i < "bad $\\frac{a".length; i++) await page.keyboard.press("ArrowRight");
      await until(page, maths, [], "its TeX shows");
      eq(await fieldOpen(page), null, "no field");
      ok(await focused(page), "the text has the keys");
      await page.keyboard.type("}{b");
      await until(page, draft, "bad $\\frac{a}{b$ here", "typed as source");
      eq(await fieldOpen(page), null, "still no field");
      await page.keyboard.type("}");
      await until(page, fieldOpen, "inline", "it reads now: the field opens on it");
      await page.keyboard.press("Escape");
      await until(page, maths, ["inline"], "and it renders once left");
      eq(await draft(page), "bad $\\frac{a}{b}$ here", "as typed");
    },
  },
  {
    name: "maths: before the engine loads maths shows its source, then renders",
    setup: { draft: "a $x^2$ b\n$$\ny\n$$\nend", lateMaths: true },
    async run(page) {
      await until(page, maths, ["pending", "pending"], "pending");
      eq(await page.locator(`${BOX} .cm-math-pending`).allTextContents(), ["x^2", "y"], "their source");
      await page.evaluate(() => window.__loadMaths());
      await until(page, maths, ["inline", "display"], "rendered once it loads");
    },
  },
  {
    name: "maths: the engine arriving with the caret in maths' TeX opens the field there",
    setup: { draft: "a $x^2$ b", lateMaths: true },
    async run(page) {
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
      eq(await caretAt(page), 6, "the caret in its TeX");
      eq(await maths(page), [], "its TeX shows");
      await page.evaluate(() => window.__loadMaths());
      await until(page, fieldOpen, "inline", "the field opens once the engine is here");
      ok(await inField(page), "with the keys");
      eq(await draft(page), "a $x^2$ b", "nothing written");
    },
  },
  {
    name: "maths: undo and redo step across a maths edit, drawn each way",
    setup: { draft: "a $x$ b" },
    async run(page) {
      await page.keyboard.type(" $y");
      await until(page, draft, "a $x$ b $y$", "typed");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "a $x$ b", "undone from inside the field");
      await until(page, maths, ["inline"], "the maths left drawn");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "a $x$ b $y$", "redone");
      await until(page, fieldOpen, "inline", "the redone maths in its field, the caret in it");
      await page.keyboard.type("+1");
      await page.keyboard.press("Escape");
      await page.keyboard.type(" c");
      await until(page, draft, "a $x$ b $y+1$ c", "typed on");
      await until(page, maths, ["inline", "inline"], "both drawn");
    },
  },
  {
    name: "maths: undo in the field: a run of keys is one step, a shortcut's expansion its own; redo puts each back; the Edit menu's Undo too",
    async run(page) {
      await page.keyboard.type("go ");
      await settle(page, 700);
      await page.keyboard.type("$sin");
      await until(page, draft, "go $\\sin$", "sin expanded");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "go $sin$", "the expansion undone, the keys kept");
      ok(await inField(page), "the field still has the keys");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "go ", "the run of keys undone");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "go $sin$", "redone");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "go $\\sin$", "and the expansion");
      await until(page, fieldOpen, "inline", "in its field");
      await page.evaluate(() => window.__editMenu(false));
      await until(page, draft, "go $sin$", "the Edit menu's Undo steps it from the field");
    },
  },
  {
    name: "maths: focus in the field is the box's; ⌘S there stashes nothing; Escape leaves inline maths and stays in the box",
    async run(page) {
      await page.keyboard.type("$x");
      ok(await inBox(page), "the box has focus");
      await page.keyboard.press(`${mod}+s`);
      await settle(page);
      eq(await draft(page), "$x$", "⌘S sets nothing aside from the field");
      eq(await stash(page), [], "the stash");
      ok(await inField(page), "the field keeps the keys");
      await page.keyboard.press("Escape");
      await until(page, fieldOpen, null, "Escape left the field");
      ok(await focused(page), "the text has focus");
      eq(await caretAt(page), 3, "after the maths");
    },
  },
  {
    name: "maths: a box opening on a $$ block opens its field; focusing the box again leaves the keys with the field, never the TeX under it",
    setup: { draft: "see\n$$\nx\n$$" },
    async run(page) {
      await until(page, fieldOpen, "block", "the caret at the end is in the block: its field");
      await until(page, inField, true, "with the keys");
      await page.evaluate(() => window.__focusBox());
      await settle(page);
      ok(await inField(page), "still the field's");
      await page.keyboard.type("y");
      await until(page, draft, "see\n$$\nxy\n$$", "typed into the maths");
    },
  },
  {
    name: "maths: a file pasted in the field, or a skill put in from outside, goes just past the maths, a block's on a line of its own",
    setup: { draft: "see $x$" },
    async run(page) {
      const pasteFile = (p, name) =>
        p.evaluate((name) => {
          const data = new DataTransfer();
          data.items.add(new File(["hello"], name, { type: "text/plain" }));
          document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
        }, name);
      await page.keyboard.press("ArrowLeft");
      await until(page, fieldOpen, "inline", "the field");
      await pasteFile(page, "notes.txt");
      await until(page, draft, "see $x$ `./attachments/notes.txt` ", "an attachment after the maths");
      eq(await chips(page), 1, "a chip");
      await handle(page, "replace", "$$\nx\n$$");
      await until(page, fieldOpen, "block", "a block's field");
      await page.locator('[data-spec="insert-skill"]').click();
      await until(page, draft, "$$\nx\n$$\n/review ", "a skill on the line after the block");
    },
  },
  {
    name: "maths: Space in the field opens its picks, a number takes one; All maths tools opens the toolbox",
    async run(page) {
      await page.keyboard.type("$");
      await until(page, fieldOpen, "inline", "the field");
      await page.keyboard.press(" ");
      await until(page, (p) => p.locator(`${BOX} .cm-math-view-popover:not([hidden]) [role="option"]`).count().then((n) => n > 0), true, "the picks");
      await page.keyboard.press("1");
      await until(page, (p) => draft(p).then((d) => d !== "$$"), true, "a pick went in");
      await page.keyboard.press(" ");
      await page.keyboard.press(" ");
      await until(page, (p) => p.locator(".cm-math-tools:not(.cm-math-tools-hidden)").count(), 1, "the toolbox");
      ok(await inField(page), "the field keeps the keys");
      await page.keyboard.press("Escape");
      await until(page, (p) => p.locator(".cm-math-tools").count(), 0, "Escape closes the toolbox first");
      eq(await fieldOpen(page), "inline", "and the field stays");
    },
  },
  {
    name: "maths: a \\command's list floats over the one-line box, whole and on screen",
    setup: { noPane: true },
    async run(page) {
      await page.keyboard.type("$\\s");
      const list = `${BOX} .cm-math-view-popover:not([hidden])`;
      await until(page, (p) => p.locator(list).count(), 1, "the list");
      const shown = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        const r = el.getBoundingClientRect();
        const editor = document.querySelector("[data-composer-editor]").getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 8);
        return { tall: r.height > editor.height, onScreen: r.top >= 0 && r.bottom <= innerHeight, hit: !!hit && el.contains(hit) };
      }, list);
      eq(shown, { tall: true, onScreen: true, hit: true }, "taller than the box, on screen, under nothing");
    },
  },
  {
    name: "maths: at the window's bottom the picks, the toolbox and the \\command list open above a block's field, in the window, clear of it, whole",
    setup: { bottom: 16 },
    async run(page) {
      await page.keyboard.type("$$");
      await page.keyboard.type("x+1");
      await until(page, fieldOpen, "block", "a block's field");
      await fieldPopups(page, "above", "on a block");
    },
  },
  {
    name: "maths: at the window's bottom the picks, the toolbox and the \\command list open above an inline field, in the window, clear of it, whole",
    setup: { bottom: 16 },
    async run(page) {
      await page.keyboard.type("so $");
      await page.keyboard.type("y");
      await until(page, fieldOpen, "inline", "an inline field");
      await fieldPopups(page, "above", "on inline maths");
    },
  },
  {
    name: "maths: in a box at its 160px cap, scrolled to a block at its end, the field's popups open above it, whole",
    setup: { bottom: 16, noPane: true, draft: `${Array.from({ length: 14 }, (_, i) => `line ${i}`).join("\n")}\n` },
    async run(page) {
      await page.keyboard.type("$$");
      await page.keyboard.type("x+1");
      await until(page, fieldOpen, "block", "a block's field");
      await settle(page, 150);
      eq(await boxHeight(page), 160, "capped");
      ok(await caretInView(page), "scrolled to the field");
      await fieldPopups(page, "above", "capped");
    },
  },
  {
    name: "maths: in the lecture dock at its narrowest, which clips, the toolbox hangs outside the box and shows whole; the lists too",
    setup: { lecture: true, bottom: 8, width: 300, clip: true },
    async run(page) {
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("$$");
      await page.keyboard.type("x+1");
      await until(page, fieldOpen, "block", "a block's field");
      await fieldPopups(page, "above", "in the dock");
    },
  },
  {
    name: "maths: in a dock 300px tall a list taller than the room above is cut to it, its rows scrolling, and stays in the window",
    setup: { lecture: true, bottom: 8, width: 300, clip: true },
    viewport: { width: 800, height: 300 },
    async run(page) {
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("$$");
      await page.keyboard.type("x+1");
      await until(page, fieldOpen, "block", "a block's field");
      await page.keyboard.press(" ");
      await placed(page, FIELD_LIST, "above", "the picks");
      const list = await page.evaluate((sel) => {
        const rows = document.querySelector(`${sel} .cm-math-view-popover-list`);
        return { scrolls: rows.scrollHeight > rows.clientHeight, top: Math.round(document.querySelector(sel).getBoundingClientRect().top) };
      }, FIELD_LIST);
      eq(list, { scrolls: true, top: 0 }, "cut to the window's top, its rows scrolling");
      for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowDown");
      const shown = await page.evaluate((sel) => {
        const rows = document.querySelector(`${sel} .cm-math-view-popover-list`).getBoundingClientRect();
        const row = document.querySelector(`${sel} [aria-selected="true"]`).getBoundingClientRect();
        return row.top >= rows.top - 0.5 && row.bottom <= rows.bottom + 0.5;
      }, FIELD_LIST);
      ok(shown, "the ninth row, highlighted, scrolled into the cut list");
      await page.keyboard.press("Escape");
      await page.keyboard.press(" ");
      await page.keyboard.press(" ");
      await placed(page, TOOLBOX, "above", "the toolbox");
    },
  },
  {
    name: "maths: in a window 300px wide the field's popups stay inside it, the picks too on their first open, while their font loads",
    setup: { bottom: 16, width: 300 },
    viewport: { width: 300, height: 800 },
    async run(page) {
      await page.keyboard.type("$$");
      await page.keyboard.type("x+1");
      await until(page, fieldOpen, "block", "a block's field");
      await fieldPopups(page, "above", "narrow");
    },
  },
  {
    name: "maths: a box of $$ blocks stops at 160px and keeps the caret in view",
    setup: {
      noPane: true,
      draft: `${Array.from({ length: 6 }, (_, i) => `step ${i}\n$$\n\\sum_{k=1}^{n} k^${i}\n$$`).join("\n")}\nlast`,
    },
    async run(page) {
      await until(page, maths, Array(6).fill("display"), "six blocks");
      await settle(page, 150);
      eq(await boxHeight(page), 160, "capped");
      ok(await caretInView(page), "the caret at the end in view");
      await page.keyboard.press(`${mod}+ArrowUp`);
      await settle(page, 150);
      ok(await caretInView(page), "and at the top");
      await page.keyboard.press("ArrowDown");
      await until(page, fieldOpen, "block", "ArrowDown opens the first block's field");
      eq((await maths(page)).length, 5, "the others drawn");
      await settle(page, 150);
      ok(await caretInView(page), "the field's caret in view");
    },
  },
  {
    name: "maths: a tall block's field takes the rendering's place and keeps its caret in view as it moves; the box stays capped",
    setup: {
      noPane: true,
      draft: `top\n$$\n${Array.from({ length: 12 }, (_, i) => `x_{${i}} = ${i}`).join(" \\\\\n")}\n$$\nend`,
    },
    async run(page) {
      await until(page, maths, ["display"], "a tall block");
      await settle(page, 150);
      eq(await boxHeight(page), 160, "capped");
      const drawn = await page.evaluate((sel) => {
        const r = document.querySelector(`${sel} .cm-math-display`).getBoundingClientRect();
        return { top: Math.round(r.top), height: Math.round(r.height) };
      }, BOX);
      await page.keyboard.press("ArrowUp");
      await until(page, fieldOpen, "block", "its field, from below");
      await settle(page, 150);
      const open = await fieldBox(page);
      ok(Math.abs(open.height - drawn.height) <= 1, `the field is the rendering's height: ${open.height} vs ${drawn.height}`);
      ok(Math.abs(open.top - drawn.top) <= 1, `in its place: ${open.top} vs ${drawn.top}`);
      ok(await caretInView(page), "the caret at its end in view");
      for (let i = 0; i < 11; i++) await page.keyboard.press("ArrowUp");
      await settle(page, 150);
      ok(await caretInView(page), "and on its first row");
      eq(await boxHeight(page), 160, "still capped");
      eq(await draft(page), `top\n$$\n${Array.from({ length: 12 }, (_, i) => `x_{${i}} = ${i}`).join(" \\\\\n")}\n$$\nend`, "nothing written");
    },
  },
  {
    name: "maths: the lecture dock's box edits maths in the field",
    setup: { lecture: true },
    async run(page) {
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("so $");
      await until(page, fieldOpen, "inline", "an inline field");
      await page.keyboard.type("y_1");
      await until(page, draft, "so $y_{1}$", "written by the field");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "so $y_{1}$", mode: null, skills: [] }], "⌘↩ sent it");
    },
  },
  {
    name: "maths: a written answer's box edits maths in the field",
    setup: { question: "type: multipart\nparts: a, b" },
    async run(page) {
      await page.locator('[role="textbox"][aria-label="Part (a)"]').click();
      await page.keyboard.type("$$");
      await until(page, (p) => p.locator('[role="textbox"][aria-label="Part (a)"] .cm-math-view-block').count(), 1, "a block field in part (a)");
      await page.keyboard.type("z");
      await until(page, written, ["$$\nz\n$$", ""], "the answer holds its TeX");
    },
  },

  // Line breaks as \r.
  {
    name: "cr: a CRLF paste lands as line breaks, at the end of the box",
    setup: { draft: "start" },
    async run(page) {
      await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData("text/plain", "one\r\ntwo\rthree");
        document.querySelector('[role="textbox"][aria-label="Message"]').dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await until(page, draft, "startone\ntwo\nthree", "pasted");
      await page.keyboard.type("!");
      await until(page, draft, "startone\ntwo\nthree!", "the caret after it");
    },
  },
  {
    name: "cr: a stored draft with CRLF loads, its chip in place",
    setup: { draft: `a\r\nb\r\nsee ${tick(WEEK1)} ok` },
    async run(page) {
      await until(page, chips, 1, "chips");
      eq(await page.locator(`${BOX} [data-path]`).getAttribute("data-path"), WEEK1, "the chip's path");
      await page.keyboard.type("!");
      await until(page, draft, `a\nb\nsee ${tick(WEEK1)} ok!`, "read back with \\n");
    },
  },

  // Reports at mount, empty copies.
  {
    name: "mount: a stored draft ending in an @word opens no menu until the student types",
    setup: { draft: "notes from @lec" },
    async run(page) {
      await settle(page, 300);
      eq(await rowCount(page), 0, "no menu at mount");
      await page.keyboard.type("t");
      await until(page, (p) => bodyText(p).then((t) => /No matching files|Week/.test(t)), true, "typing opens it");
    },
  },
  {
    name: "clipboard: copy and cut with nothing selected put nothing on the clipboard and take nothing",
    setup: { draft: "keep me" },
    async run(page) {
      await copyPlain(page, "before");
      await page.keyboard.press(`${mod}+c`);
      await page.keyboard.press(`${mod}+x`);
      eq(await draft(page), "keep me", "nothing cut");
      eq(await clipboardText(page), "before", "the clipboard as it was");
    },
  },

  // Height.
  {
    name: "height: the box grows a line at a time up to half the pane, then scrolls with the caret",
    async run(page) {
      const h1 = await boxHeight(page);
      await page.keyboard.type("one");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("two");
      await settle(page);
      ok((await boxHeight(page)) > h1, "a second line grows the box");
      for (let i = 0; i < 40; i++) await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("last");
      await settle(page, 150);
      const capped = await boxHeight(page);
      ok(capped <= 360 && capped >= 200, `capped at the pane's half: ${capped}`);
      ok(await page.evaluate((sel) => {
        const caret = document.getSelection()?.getRangeAt(0).getBoundingClientRect();
        const box = document.querySelector(sel)?.closest("[data-composer-editor]")?.getBoundingClientRect();
        return !!caret && !!box && caret.bottom <= box.bottom + 1 && caret.top >= box.top - 1;
      }, BOX), "the caret's line is in view");
    },
  },
  {
    name: "height: Expand opens the box at its cap, even empty; Collapse lets it go",
    async run(page) {
      const rest = await boxHeight(page);
      await page.locator('button[aria-label="Expand"]').click();
      await settle(page, 150);
      const open = await boxHeight(page);
      ok(open >= 200 && open > rest, `expanded: ${open}`);
      await page.locator('button[aria-label="Collapse"]').click();
      await settle(page, 150);
      eq(await boxHeight(page), rest, "collapsed");
    },
  },
  {
    name: "height: with no pane to share, the box stops at 160px",
    setup: { noPane: true },
    async run(page) {
      for (let i = 0; i < 20; i++) await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("x");
      await settle(page, 150);
      eq(await boxHeight(page), 160, "height");
    },
  },

  // Links.
  {
    name: "links: a typed link is drawn once the space after it is typed, and stays text in the draft",
    async run(page) {
      await page.keyboard.type("see https://example.com/a");
      await settle(page);
      eq(await links(page), [], "not while typing it");
      await page.keyboard.type(" ok");
      await until(page, links, ["https://example.com/a"], "after the space");
      eq(await draft(page), "see https://example.com/a ok", "draft");
    },
  },
  {
    name: "links: a pasted markdown link shows its words; the draft keeps it whole",
    async run(page) {
      await copyPlain(page, "read [the docs](https://example.com/docs) first");
      await page.keyboard.press(`${mod}+v`);
      await until(page, links, ["the docs"], "drawn as its words");
      eq(await draft(page), "read [the docs](https://example.com/docs) first", "draft");
    },
  },

  // The + insert menu.
  {
    name: "insert: the + opens its menu by click; Escape closes it and focus is back in the box, the caret kept",
    setup: { draft: "hello world" },
    async run(page) {
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      eq(await page.locator(INSERT).getAttribute("aria-label"), "Insert", "named");
      await page.locator(INSERT).click();
      await until(page, menuItems, ["Code block", "Maths block", "Attach file or picture"], "three items");
      await page.keyboard.press("Escape");
      await until(page, menuItems, [], "closed");
      await until(page, focused, true, "focus back in the box");
      await page.keyboard.type("!");
      await until(page, draft, "hello wor!ld", "at the caret the box kept");
    },
  },
  {
    name: "insert: the menu has three plain items and no submenu",
    async run(page) {
      await page.locator(INSERT).click();
      await until(page, menuItems, ["Code block", "Maths block", "Attach file or picture"], "three items");
      eq(await page.locator(`${ROOT_MENU} [aria-haspopup]`).count(), 0, "no item opens a submenu");
      await page.getByRole("menuitem", { name: "Code block" }).hover();
      await settle(page, 200);
      eq(await page.locator('[role="menu"]').count(), 1, "hovering Code block opens nothing");
      eq(await page.locator(PICKER_LIST).count(), 0, "and no list");
    },
  },
  {
    name: "insert: the + is in the tab order; Enter opens, Enter on Code block inserts a block and opens its picker on its field; arrows move, Enter picks",
    setup: { draft: "x" },
    async run(page) {
      // WebKit on macOS tabs to buttons with Option held (or with Keyboard
      // navigation on in System Settings).
      let reached = false;
      for (let i = 0; i < 6 && !reached; i++) {
        await page.keyboard.press("Alt+Tab");
        reached = await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, INSERT);
      }
      ok(reached, "Tab reaches the +");
      await watchMenus(page);
      await page.keyboard.press("Enter");
      await until(page, menuItems, ["Code block", "Maths block", "Attach file or picture"], "opened by Enter");
      await until(page, highlightedItem, "Code block", "the first item highlighted");
      await page.keyboard.press("Enter");
      await until(page, draft, "x\n```\n\n```", "an empty block on lines of its own, plain by default");
      await until(page, searchFocused, true, "its picker's search field has focus");
      await until(page, menuItems, [], "the menu closed");
      eq(await pickerOn(page), 0, "the new block's picker");
      eq(await pickerRow(page), "Plain text", "highlighted on the block's language");
      await settle(page, 300);
      ok(await searchFocused(page), "the menu's close left the field its focus");
      await page.keyboard.press("ArrowDown");
      eq(await pickerRow(page), "Python", "ArrowDown moved the highlight");
      await page.keyboard.press("Enter");
      await until(page, draft, "x\n```python\n\n```", "the pick rewrote the fence");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("y = 2");
      await until(page, draft, "x\n```python\ny = 2\n```", "typed into the block");
      eq(await menuSeen(page), false, "no mention menu showed");
    },
  },
  {
    name: "insert: Code block by click inserts a block and opens its picker on its language; a row picked rewrites it, the caret in its code; the next block opens in that language",
    async run(page) {
      await page.keyboard.type("hello");
      await watchMenus(page);
      await insertCode(page);
      eq(await draft(page), "hello\n```\n\n```", "the fence, on lines of its own");
      eq(await pickerOn(page), 0, "the new block's picker");
      eq(await pickerRow(page), "Plain text", "highlighted on its language");
      ok((await page.locator(`${PICKER_LIST} [role="option"]:has([aria-label="Current"])`).textContent()).includes("Plain text"), "checked");
      await settle(page, 300);
      ok(await searchFocused(page), "the click's release and the menu's close left the field its focus");
      await clickRow(page, "Rust");
      await until(page, headers, ["Rust"], "a Rust header");
      eq(await draft(page), "hello\n```rust\n\n```", "the fence's tag");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("fn main() {}");
      await until(page, draft, "hello\n```rust\nfn main() {}\n```", "typed code lands in it");
      await insertCode(page);
      eq(await draft(page), "hello\n```rust\nfn main() {}\n```\n```rust\n\n```", "the next block in the last pick");
      eq(await pickerOn(page), 1, "the new block's picker, not the first's");
      eq(await pickerRow(page), "Rust", "highlighted on its language");
      eq((await pickerRows(page))[0], "Rust", "the default first");
      await page.keyboard.press("Escape");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      eq(await menuSeen(page), false, "no mention menu showed");
    },
  },
  {
    name: "insert: in the new block's picker typing filters; py and Enter give a Python block, the caret in its code",
    setup: { draft: "x" },
    async run(page) {
      await insertCode(page);
      await page.keyboard.type("py");
      eq(await searchText(page), "py", "the keys went into the field");
      await until(page, pickerRow, "Python", "Python highlighted");
      await page.keyboard.press("Enter");
      await until(page, draft, "x\n```python\n\n```", "a Python block");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "the picker closed");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("a = 1");
      await until(page, draft, "x\n```python\na = 1\n```", "the caret in its code");
    },
  },
  {
    name: "insert: Escape closes the new block's picker, the block as inserted and the caret in its code; the box still counts as focused",
    setup: { draft: "$a$ hi" },
    async run(page) {
      await watchMenus(page);
      await insertCode(page);
      await page.keyboard.press("Escape");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      eq(await draft(page), "$a$ hi\n```\n\n```", "the block kept");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("z");
      await until(page, draft, "$a$ hi\n```\nz\n```", "the caret in its code");
      eq(await menuSeen(page), false, "no mention menu showed");
      await page.keyboard.press(`${mod}+ArrowUp`);
      await page.keyboard.press("ArrowRight");
      await until(page, fieldOpen, "inline", "the maths at the start opens its field, the box focused");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await until(page, fieldOpen, null, "ArrowRight past its end leaves it");
      await page.keyboard.press(`${mod}+ArrowDown`);
      await page.keyboard.type("@");
      await until(page, rowCount, 6, "an @ after the block opens the menu");
    },
  },
  {
    name: "insert: a press in the text closes the new block's picker, the block kept, the caret where pressed",
    setup: { draft: "hello world" },
    async run(page) {
      await insertCode(page);
      const line = await page.locator(`${BOX} .cm-line`).first().boundingBox();
      await page.mouse.click(line.x + line.width - 4, line.y + line.height / 2);
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("!");
      await until(page, draft, "hello world!\n```\n\n```", "the block kept, the caret at the press");
    },
  },
  {
    name: "insert: three backticks typed open a block and no picker",
    async run(page) {
      await page.keyboard.type("```");
      await until(page, headers, ["Plain text"], "a block");
      await settle(page, 250);
      eq(await page.locator(PICKER_LIST).count(), 0, "no picker");
      ok(await focused(page), "focus in the box");
      await page.keyboard.type("q");
      await until(page, draft, "```\nq\n```", "the caret in its code");
    },
  },
  {
    name: "insert: the new block's picker shows about six rows in one scroller",
    setup: { draft: "```py\nx\n```" },
    async run(page, log) {
      await insertCode(page);
      const size = await listSize(page);
      log(`list: ${size.height}px, rows ${size.row}px, ${(size.height / size.row).toFixed(2)} rows showing of ${size.rows}`);
      ok(size.scrolls, "it scrolls");
      ok(size.height / size.row >= 5.5 && size.height / size.row <= 7, `about six rows (${(size.height / size.row).toFixed(2)})`);
      const scrolling = await page.evaluate(
        () =>
          [...document.querySelectorAll("[data-language-picker], [data-language-picker] *")].filter((el) => {
            const y = getComputedStyle(el).overflowY;
            return (y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight + 1;
          }).length,
      );
      eq(scrolling, 1, "one scroll area in the picker");
    },
  },
  {
    name: "insert: the languages sent most lead the picker, after the default; a py fence is Python, an untagged one nothing; a reload keeps the order",
    async run(page) {
      await sendText(page, "first\n```java\nclass A {}\n```");
      await sendText(page, "```py\nx = 1\n```");
      await sendText(page, "again\n```java\nclass B {}\n```\nand\n```java\nclass C {}\n```");
      await sendText(page, "plain\n```\nno tag\n```");
      eq(await storedUses(page), { java: 2, python: 1 }, "two Java messages, one Python; the untagged fence counted nothing");
      const expected = ["Plain text", "Java", "Python", "R", "MATLAB", "C", "C++"];
      for (const pass of ["before", "after"]) {
        if (pass === "after") {
          await page.reload();
          await page.waitForFunction(() => window.__ready === true && window.__handle != null);
          await page.waitForTimeout(100);
        }
        await page.evaluate(() => window.__focusBox());
        await insertCode(page);
        await until(page, (p) => pickerRows(p).then((r) => r.slice(0, 7)), expected, `the new block's picker's order ${pass} a reload`);
        await page.keyboard.press("Escape");
        await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed and gone");
        await handle(page, "replace", "```rust\nfn main() {}\n```");
        await page.locator(`${BOX} [data-code-language]`).click();
        await until(page, (p) => pickerRows(p).then((r) => r.slice(0, 7)), expected, `the header picker's order ${pass} a reload`);
        eq(await pickerRow(page), "Rust", "it opens on the block's language");
        ok((await page.locator(`${PICKER_LIST} [role="option"]:has([aria-label="Current"])`).textContent()).includes("Rust"), "checked");
        await page.keyboard.press("Escape");
        await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "the picker gone");
      }
      await page.locator(`${BOX} [data-code-language]`).click();
      await page.keyboard.type("j");
      await until(page, (p) => pickerRows(p).then((r) => r[0]), "Java", "with a query the used match leads");
      await page.keyboard.press("Enter");
      await until(page, draft, "```java\nfn main() {}\n```", "the pick rewrote the fence");
    },
  },
  {
    name: "insert: a pick in a header's picker is the language the + menu's block opens in; three backticks agree",
    setup: { draft: "```py\nx\n```" },
    async run(page) {
      await page.locator(`${BOX} [data-code-language]`).click();
      await page.keyboard.type("hask");
      await page.keyboard.press("Enter");
      await until(page, headers, ["Haskell"], "picked");
      await insertCode(page);
      eq(await headers(page), ["Haskell", "Haskell"], "the new block in Haskell");
      eq(await pickerOn(page), 1, "its picker open");
      eq(await pickerRow(page), "Haskell", "highlighted on Haskell");
      eq((await pickerRows(page))[0], "Haskell", "the default first");
      await page.keyboard.press("Escape");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      await page.keyboard.press(`${mod}+ArrowDown`);
      await page.keyboard.type("```");
      await until(page, headers, ["Haskell", "Haskell", "Haskell"], "three backticks agree");
    },
  },
  {
    name: "insert: in Practice the new block opens in the open question's language, after the answer's code, its picker on it",
    setup: { practice: true, question: "type: code\nlanguage: python" },
    async run(page) {
      await until(page, headers, ["Python"], "the answer box opens on a Python block");
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("x = 1");
      await insertCode(page);
      await until(page, written, ["```python\nx = 1\n```\n```python\n\n```"], "a Python block after the answer's code");
      eq(await pickerOn(page), 1, "the new block's picker");
      eq(await pickerRow(page), "Python", "highlighted on Python");
      eq((await pickerRows(page))[0], "Python", "the question's language first");
      await page.keyboard.press("Escape");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, written, ["```python\nx = 1\n```\n```python\n\n```\n$$\n\n$$"], "a maths block after the new block, in the answer");
    },
  },
  {
    name: "insert: Maths block opens an empty block field with the caret in it; \\frac, a, b fill it; it renders once the field is left",
    async run(page) {
      await page.keyboard.type("see");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "see\n$$\n\n$$", "a block under the line");
      await until(page, fieldOpen, "block", "its field");
      await until(page, inField, true, "focus in the field");
      eq(await caretAt(page), "see\n$$\n".length, "the box's caret on its middle line");
      eq(await maths(page), [], "no rendering");
      ok(await page.locator(`${BOX} .cm-math-hint:not([hidden])`).isVisible(), "the empty block's hint");
      await page.keyboard.type("\\frac");
      await page.keyboard.press("Tab");
      await page.keyboard.type("a");
      await page.keyboard.press("Tab");
      await page.keyboard.type("b");
      await until(page, draft, "see\n$$\n\\frac{a}{b}\n$$", "the field wrote it");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowUp");
      await until(page, fieldOpen, null, "ArrowUp off its top row leaves it");
      eq(await caretAt(page), "see".length, "onto the line above");
      await until(page, maths, ["display"], "rendered");
      await page.keyboard.press(`${mod}+Enter`);
      await until(page, sent, [{ text: "see\n$$\n\\frac{a}{b}\n$$", mode: null, skills: [] }], "⌘↩ sends it");
    },
  },
  {
    name: "insert: mid-line, the line splits round the block, whose picker opens; Enter keeps its language",
    setup: { draft: "before after" },
    async run(page) {
      await page.keyboard.press(`${mod}+ArrowLeft`);
      for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
      await insertCode(page);
      await until(page, draft, "before\n```\n\n```\nafter", "text before and after on lines of their own");
      eq(await pickerOn(page), 0, "its picker");
      await page.keyboard.press("Enter");
      await until(page, (p) => p.locator(PICKER_LIST).count(), 0, "closed");
      eq(await draft(page), "before\n```\n\n```\nafter", "the language kept");
      eq(await caretAt(page), "before\n```\n".length, "the caret inside");
      await page.keyboard.type("z");
      await until(page, draft, "before\n```\nz\n```\nafter", "typed in it");
      await page.keyboard.press("Backspace");
      for (const line of ["def greet(name):", "print(name)", "return True"]) {
        await page.keyboard.type(line);
        await page.keyboard.press("Enter");
      }
      await until(page, headerText, ["Python· guessed"], "the header drawn again with its guess");
      await settle(page, 250);
      eq(await page.locator(PICKER_LIST).count(), 0, "and its picker not opened again");
    },
  },
  {
    name: "insert: with the caret in a code block the new block goes after it",
    setup: { draft: "```js\nx\n```" },
    async run(page) {
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "```js\nx\n```\n$$\n\n$$", "after the code block, not in it");
      eq(await caretAt(page), "```js\nx\n```\n$$\n".length, "the caret in the maths");
    },
  },
  {
    name: "insert: with the caret in a code block a new code block goes after it, and the new block's picker opens",
    setup: { draft: "```js\nx\n```" },
    async run(page) {
      await insertCode(page);
      await until(page, draft, "```js\nx\n```\n```\n\n```", "after the code block, not in it");
      eq(await pickerOn(page), 1, "the new block's picker, not the first's");
      eq(await pickerRow(page), "Plain text", "on the new block's language");
      await page.keyboard.press("Enter");
      await until(page, focused, true, "focus in the box");
      eq(await caretAt(page), "```js\nx\n```\n```\n".length, "the caret in the new block");
    },
  },
  {
    name: "insert: with the caret in inline maths the new block goes after it, its picker open",
    setup: { draft: "a $x+y$ b" },
    async run(page) {
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
      eq(await caretAt(page), 6, "the caret in the TeX");
      await insertCode(page);
      await until(page, draft, "a $x+y$\n```\n\n```\nb", "after the maths, the rest of the line below");
      eq(await pickerOn(page), 0, "its picker");
      await page.keyboard.press("Escape");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.type("c");
      await until(page, draft, "a $x+y$\n```\nc\n```\nb", "the caret in its code");
    },
  },
  {
    name: "insert: with the caret against a chip the new block goes after it",
    setup: { draft: `see ${tick(WEEK1)} now` },
    async run(page) {
      await until(page, chips, 1, "the chip");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
      eq(await caretAt(page), 4, "the caret before the chip");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, `see ${tick(WEEK1)}\n$$\n\n$$\nnow`, "after the chip");
      eq(await chips(page), 1, "the chip whole");
    },
  },
  {
    name: "insert: with the caret against a chip a new code block goes after it, its picker open",
    setup: { draft: `see ${tick(WEEK1)} now` },
    async run(page) {
      await until(page, chips, 1, "the chip");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
      eq(await caretAt(page), 4, "the caret before the chip");
      await insertCode(page);
      await until(page, draft, `see ${tick(WEEK1)}\n\`\`\`\n\n\`\`\`\nnow`, "after the chip");
      eq(await chips(page), 1, "the chip whole");
      eq(await pickerOn(page), 0, "its picker");
    },
  },
  {
    name: "insert: one undo takes the block out; redo puts it back",
    async run(page) {
      await page.keyboard.type("hi");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "hi\n$$\n\n$$", "inserted");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "hi", "one undo");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "hi\n$$\n\n$$", "redone");
    },
  },
  {
    name: "insert: a language picked after a code block's insert is an undo step of its own; undo and redo open no picker",
    async run(page) {
      await page.keyboard.type("hi");
      await insertCode(page);
      await clickRow(page, "Rust");
      await until(page, draft, "hi\n```rust\n\n```", "picked");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "hi\n```\n\n```", "one undo takes the pick back");
      await page.keyboard.press(`${mod}+z`);
      await until(page, draft, "hi", "the next takes the block out");
      await settle(page, 200);
      eq(await page.locator(PICKER_LIST).count(), 0, "no picker left open");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "hi\n```\n\n```", "redo puts the block back");
      await settle(page, 250);
      eq(await page.locator(PICKER_LIST).count(), 0, "and opens no picker");
      ok(await focused(page), "focus in the box");
      await page.keyboard.press(`${mod}+Shift+z`);
      await until(page, draft, "hi\n```rust\n\n```", "then the pick");
      await settle(page, 250);
      eq(await page.locator(PICKER_LIST).count(), 0, "still no picker");
      await handle(page, "replace", "```go\nx\n```");
      await settle(page, 250);
      eq(await page.locator(PICKER_LIST).count(), 0, "nor for a block a replace brings");
    },
  },
  {
    name: "insert: Backspace in an inserted empty block removes it",
    setup: { draft: "hi" },
    async run(page) {
      await insertCode(page);
      await page.keyboard.press("Escape");
      await until(page, draft, "hi\n```\n\n```", "a block");
      await until(page, focused, true, "focus in the box");
      await page.keyboard.press("Backspace");
      await until(page, draft, "hi", "removed");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "hi\n$$\n\n$$", "a maths block");
      await page.keyboard.press("Backspace");
      await until(page, draft, "hi", "removed too");
    },
  },
  {
    name: "insert: after a pick the pointer moving off the shutting menu leaves focus in the box, and the + opens again at once",
    async run(page) {
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await page.mouse.move(5, 5, { steps: 4 });
      await page.keyboard.type("a");
      await until(page, draft, "$$\na\n$$", "the key reached the box");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "$$\na\n$$\n$$\n\n$$", "the menu opened again and picked");
      await page.keyboard.press("Backspace");
      await until(page, draft, "$$\na\n$$", "focus in the box");
    },
  },
  {
    name: "insert: after Code block the pointer moving off the shutting menu leaves the picker's field its focus",
    setup: { draft: "x" },
    async run(page) {
      await insertCode(page);
      await page.mouse.move(5, 5, { steps: 4 });
      await settle(page, 300);
      ok(await searchFocused(page), "the field kept its focus");
      await page.keyboard.type("go");
      await page.keyboard.press("Enter");
      await until(page, draft, "x\n```go\n\n```", "the keys reached the field");
    },
  },
  {
    name: "insert: in a multi-part answer the block goes into the part last focused, and Escape returns there",
    setup: { question: "type: multipart\nparts: a, b" },
    async run(page) {
      await page.locator('[role="textbox"][aria-label="Part (b)"]').click();
      await page.keyboard.type("b:");
      await page.locator(INSERT).click();
      await page.keyboard.press("Escape");
      await until(page, (p) => p.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Part (b)", "Escape gave part (b) its focus back");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, written, ["", "b:\n$$\n\n$$"], "in part (b)");
    },
  },
  {
    name: "insert: in a multi-part answer a code block goes into the part last focused and opens its picker there",
    setup: { question: "type: multipart\nparts: a, b" },
    async run(page) {
      await page.locator('[role="textbox"][aria-label="Part (b)"]').click();
      await page.keyboard.type("b:");
      await insertCode(page);
      await until(page, written, ["", "b:\n```\n\n```"], "in part (b)");
      eq(await page.locator('[role="textbox"][aria-label="Part (b)"] [data-code-language][aria-expanded="true"]').count(), 1, "part (b)'s block's picker");
      await page.keyboard.press("Enter");
      await until(page, (p) => p.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Part (b)", "focus back in part (b)");
      await page.keyboard.type("c");
      await until(page, written, ["", "b:\n```\nc\n```"], "the caret in its code");
    },
  },
  {
    name: "insert: in a narrow pane the control row wraps, the + and Send both inside the box",
    setup: { width: 300 },
    async run(page) {
      const inside = await page.evaluate((sel) => {
        const frame = document.querySelector("[data-composer-frame]").getBoundingClientRect();
        const plus = document.querySelector(sel).getBoundingClientRect();
        const send = [...document.querySelectorAll("[data-composer-frame] button")].at(-1).getBoundingClientRect();
        const within = (r) => r.width > 0 && r.left >= frame.left && r.right <= frame.right && r.bottom <= frame.bottom;
        return { plus: within(plus), send: within(send) };
      }, INSERT);
      eq(inside, { plus: true, send: true }, "nothing cut off");
    },
  },
  {
    name: "insert: at the window's bottom the new block's picker stays in the window",
    setup: { bottom: 16, draft: "hi" },
    async run(page) {
      await insertCode(page);
      await settle(page, 250);
      const at = await pickerPlace(page);
      ok(at.inWindow, `in the window at ${at.rect}`);
    },
  },
  {
    name: "insert: in a box at its 160px cap, a block put in at the top opens its picker in the window",
    setup: { bottom: 16, noPane: true, draft: Array.from({ length: 14 }, (_, i) => `line ${i}`).join("\n") },
    async run(page) {
      await page.keyboard.press(`${mod}+ArrowUp`);
      await insertCode(page);
      await until(page, (p) => draft(p).then((d) => d.startsWith("```\n\n```\nline 0")), true, "a block at the top");
      await settle(page, 250);
      eq(await boxHeight(page), 160, "capped");
      const at = await pickerPlace(page);
      ok(at.inWindow, `in the window at ${at.rect}`);
    },
  },
  {
    name: "insert: Attach opens a file chooser; a chosen file becomes an attachment chip at the caret",
    setup: { draft: "read this:" },
    async run(page) {
      await page.locator(INSERT).click();
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("menuitem", { name: "Attach file or picture" }).click(),
      ]);
      ok(chooser.isMultiple(), "several at once");
      await chooser.setFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
      await until(page, draft, "read this: `./attachments/notes.txt` ", "a chip at the caret");
      eq(await chips(page), 1, "drawn as a chip");
      ok(await focused(page), "focus in the box");
    },
  },
  {
    name: "insert: the lecture dock has the same menu; a block's pick is the next block's language",
    setup: { lecture: true },
    async run(page) {
      await page.evaluate(() => window.__focusBox());
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "$$\n\n$$", "a maths block");
      await page.keyboard.type("y");
      await page.keyboard.press(`${mod}+ArrowDown`);
      await insertCode(page);
      await clickRow(page, "Go");
      await until(page, headers, ["Go"], "a Go block");
      await until(page, draft, "$$\ny\n$$\n```go\n\n```", "after the maths");
      await insertCode(page);
      await until(page, draft, "$$\ny\n$$\n```go\n\n```\n```go\n\n```", "the next block in Go");
      eq(await pickerOn(page), 1, "the new block's picker");
      eq(await pickerRow(page), "Go", "highlighted on Go");
    },
  },

  {
    name: "compact: an empty bar stays one 44px row with + on the left, even when its placeholder overflows a narrow pane",
    setup: { compact: true, width: 280, placeholder: "Ask about MULT20015. @ files, / skills" },
    async run(page) {
      const bar = await page.evaluate(() => {
        const frame = document.querySelector("[data-composer-frame]")?.getBoundingClientRect();
        const plus = document.querySelector("[data-insert-menu]")?.getBoundingClientRect();
        const editor = document.querySelector("[data-composer-editor]")?.getBoundingClientRect();
        const send = document.querySelector('button[aria-label="Send message"]')?.getBoundingClientRect();
        return {
          frame: frame?.height ?? 0,
          editor: editor?.height ?? 0,
          plusLeft: !!plus && !!editor && plus.right <= editor.left + 1 && plus.top < editor.bottom,
          inline: !!editor && !!send && send.top < editor.bottom,
        };
      });
      ok(bar.editor <= 18, `empty one-line editor height ${bar.editor}`);
      ok(bar.frame <= 48, `compact bar height ${bar.frame}`);
      ok(bar.plusLeft, "+ sits to the left of the placeholder on the same row");
      ok(bar.inline, "controls stay beside the placeholder");
    },
  },
  {
    name: "compact: wrapping or inserting from + stacks the controls below (+ at left, send at right), and shortening or clearing unstacks",
    setup: { compact: true, width: 420, placeholder: "Ask about MULT20015. @ files, / skills" },
    async run(page) {
      const stacked = () =>
        page.evaluate(() => {
          const plus = document.querySelector("[data-insert-menu]")?.getBoundingClientRect();
          const editor = document.querySelector("[data-composer-editor]")?.getBoundingClientRect();
          const send = document.querySelector('button[aria-label="Send message"]')?.getBoundingClientRect();
          return !!plus && !!editor && !!send && plus.top >= editor.bottom && send.top >= editor.bottom;
        });
      eq(await stacked(), false, "starts on one row");
      await page.keyboard.type("first line");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("second line");
      await until(page, stacked, true, "stacks on two lines");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.type("short");
      await until(page, stacked, false, "unstacks once shortened to one line");
      await page.keyboard.type(" " + "word ".repeat(24));
      await until(page, stacked, true, "stacks when a long line wraps");
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press("Backspace");
      await until(page, stacked, false, "unstacks when cleared to empty");
      await page.locator(INSERT).click();
      await page.getByRole("menuitem", { name: "Maths block" }).click();
      await until(page, draft, "$$\n\n$$", "inserts maths block from +");
      await until(page, stacked, true, "stacks when a block is inserted");
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.__handle?.clear());
      await until(page, stacked, false, "unstacks when cleared after a block");
      ok((await boxHeight(page)) <= 18, "empty editor returns to one line");
    },
  },

  // Keystroke latency.
  ...[
    { where: "chat", setup: {}, breakKey: "Shift+Enter", open: [] },
    // A code block, where Return is the line break.
    { where: "code block", setup: {}, breakKey: "Enter", open: ["```", "Enter"] },
    // Text after inline maths and a $$ block, both rendered.
    {
      where: "beside maths",
      setup: { draft: "Let $f(x) = x^2 + \\frac{1}{x}$ and\n$$\n\\int_0^1 f(x)\\,dx\n$$\nthen" },
      breakKey: "Shift+Enter",
      open: [],
    },
    // Text after a 40-line Python block, which is parsed and coloured.
    {
      where: "after a 40-line block",
      setup: { draft: `${"```python\n" + Array.from({ length: 40 }, (_, i) => `x${i} = [n * ${i} for n in range(10)]  # line ${i}`).join("\n") + "\n```"}\nafter` },
      breakKey: "Shift+Enter",
      open: [],
    },
  ].map(({ where, setup, breakKey, open }) => ({
    name: `latency (${where}): ${breakKey} and Backspace ×10, keydown to paint, p95 ≤ ${LATENCY.p95} ms, max ≤ ${LATENCY.max} ms`,
    setup,
    async run(page, log) {
      if (open.length) {
        await page.keyboard.type(open[0]);
        await page.keyboard.press(open[1]);
      }
      await page.keyboard.type("The first line of what I want to ask");
      await page.keyboard.press(breakKey);
      await page.keyboard.type("and a second line under it");
      await page.waitForTimeout(300);
      for (const key of [breakKey, "Backspace"]) {
        const xs = await keyLatency(page, key, 10);
        eq(xs.length, 10, `${key} samples`);
        const p95 = pct(xs, 95);
        const max = Math.max(...xs);
        log(`${key}: p50 ${pct(xs, 50).toFixed(1)}, p95 ${p95.toFixed(1)}, max ${max.toFixed(1)} ms`);
        ok(p95 <= LATENCY.p95 && max <= LATENCY.max, `${key} over budget: p95 ${p95.toFixed(1)}, max ${max.toFixed(1)}`);
      }
      eq(await sent(page), [], "nothing sent");
    },
  })),
  {
    name: "Show me: off on a new install, Space or Enter flips it, and each send carries it as it was",
    async run(page) {
      const pill = page.locator('button[role="switch"][aria-label="Show me"]');
      eq(await pill.getAttribute("aria-checked"), "false", "off on a new install");
      await page.keyboard.type("first");
      await page.keyboard.press("Enter");
      await pill.focus();
      await page.keyboard.press("Space");
      eq(await pill.getAttribute("aria-checked"), "true", "Space turns it on");
      await page.evaluate(() => window.__focusBox());
      await page.keyboard.type("second");
      await page.keyboard.press("Enter");
      eq(await page.evaluate(() => window.__showMeSent), [false, true], "each send carries the switch as it was");
      await pill.focus();
      await page.keyboard.press("Enter");
      eq(await pill.getAttribute("aria-checked"), "false", "Enter turns it off");
    },
  },
  {
    name: "Show me: after the settings button with its label at the Chat page's width, a 24px icon pill in a 360px pane",
    async run(page) {
      const at = (width) =>
        page.evaluate(() => {
          const pill = document.querySelector('button[role="switch"][aria-label="Show me"]')?.getBoundingClientRect();
          const settings = document.querySelector("[data-chat-settings]")?.getBoundingClientRect();
          return { w: Math.round(pill?.width ?? 0), h: Math.round(pill?.height ?? 0), after: !!pill && !!settings && pill.left >= settings.right };
        });
      const wide = await at();
      ok(wide.after, "the pill follows the settings button");
      ok(wide.w > 60 && wide.h === 24, `a labelled 24px pill at 720px, got ${JSON.stringify(wide)}`);
      await page.evaluate(() => (document.querySelector("#root > div").style.width = "360px"));
      await until(page, () => at().then((r) => r.w), 24, "the label goes below a 26rem row");
      eq((await at()).h, 24, "and the pill stays 24px tall");
    },
  },
  {
    name: "Show me: the compact bar has it as an icon pill before its settings button",
    setup: { compact: true, width: 420 },
    async run(page) {
      const r = await page.evaluate(() => {
        const pill = document.querySelector('button[role="switch"][aria-label="Show me"]')?.getBoundingClientRect();
        const settings = document.querySelector('button[aria-label="Settings"]')?.getBoundingClientRect();
        return { w: Math.round(pill?.width ?? 0), before: !!pill && !!settings && pill.right <= settings.left };
      });
      ok(r.before, "the pill sits before the settings button");
      eq(r.w, 32, "as wide as the bar's other buttons");
    },
  },
];
