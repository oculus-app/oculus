import { describe, expect, test } from "bun:test";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { renderToStaticMarkup } from "react-dom/server";
import { remarkCourseCap, SHOWN } from "@/components/markdown/course/cap";
import { courseRefsOf, groupCourseItems } from "@/components/markdown/course/refs";

const REC = "courses/COMP10002/Course/Recordings";
const L14 = `${REC}/2024-08-21-lecture-14-quicksort`;
const PDF = "courses/COMP10002/Course/Files/lec05.pdf";
const slide = (page: number) => `![Slide ${page}](${PDF}#page=${page})`;
const clip = (from: number) => `![Clip ${from}](${L14}#t=${from}-${from + 60})`;

/** What a reply draws, block by block: `slide`, `clips:N` or `chip`, and
 *  `text` for any other paragraph. */
function drawn(markdown: string): string[] {
  const out: string[] = [];
  renderToStaticMarkup(
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkCourseCap]}
      components={{
        p: ({ children }) => {
          const items = courseRefsOf(children);
          if (!items) out.push("text");
          else for (const g of groupCourseItems(items)) out.push(g.kind === "clips" ? `clips:${g.items.length}` : g.kind);
          return null;
        },
        img: ({ node: _node, ...p }) => <img {...p} />,
      }}
    >
      {markdown}
    </ReactMarkdown>,
  );
  return out;
}

describe("a reply shows at most one slide and three clips", () => {
  test("the caps", () => {
    expect(SHOWN).toEqual({ slide: 1, clip: 3 });
  });

  test("a second slide, in its own paragraph, stays a chip", () => {
    expect(drawn(`Look here:\n\n${slide(40)}\n\nAnd here:\n\n${slide(41)}`)).toEqual(["text", "slide", "text", "chip"]);
  });

  test("four clips together: a run of three, the fourth its chip", () => {
    expect(drawn([clip(100), clip(200), clip(300), clip(400)].join("\n"))).toEqual(["clips:3", "chip"]);
  });

  test("clips count across the reply, not per paragraph", () => {
    const md = `${clip(100)}\n${clip(200)}\n\nThen:\n\n${clip(300)}\n\nAnd:\n\n${clip(400)}`;
    expect(drawn(md)).toEqual(["clips:2", "text", "clips:1", "text", "chip"]);
  });

  test("one slide and three clips all show", () => {
    expect(drawn(`${slide(40)}\n\n${[clip(1), clip(100), clip(200)].join("\n")}`)).toEqual(["slide", "clips:3"]);
  });

  test("a picture inside a sentence is a chip and uses up nothing", () => {
    expect(drawn(`See ${slide(39)} first.\n\n${slide(40)}`)).toEqual(["text", "slide"]);
  });
});
