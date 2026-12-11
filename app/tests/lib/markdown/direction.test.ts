import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CompactMd } from "@/components/markdown/MdComponents";

const draw = (text: string) => renderToStaticMarkup(createElement(CompactMd, { text }));

describe("a reply's reading direction", () => {
  test("Arabic and Hebrew blocks run right to left", () => {
    expect(draw("القيمة الذاتية عدد.")).toMatch(/<p [^>]*dir="rtl"/);
    expect(draw("ערך עצמי הוא מספר.")).toMatch(/<p [^>]*dir="rtl"/);
    expect(draw("- القيمة الذاتية")).toMatch(/<ul [^>]*dir="rtl"[\s\S]*<li [^>]*dir="rtl"/);
    expect(draw("> القيمة")).toMatch(/<blockquote [^>]*dir="rtl"/);
    expect(draw("| القيمة |\n| --- |\n| عدد |")).toMatch(/<table [^>]*dir="rtl"/);
  });

  test("other scripts run left to right, each block by its own first letter", () => {
    for (const text of ["An eigenvalue.", "特征值是一个数。", "Giá trị riêng.", "고유값은 수입니다."]) {
      expect(draw(text)).toMatch(/<p [^>]*dir="ltr"/);
    }
    const mixed = draw("القيمة\n\nAn eigenvalue.");
    expect(mixed).toMatch(/<p [^>]*dir="rtl"[\s\S]*<p [^>]*dir="ltr"/);
  });

  test("code and maths before the first word do not decide", () => {
    expect(draw("`A` هي مصفوفة")).toMatch(/<p [^>]*dir="rtl"/);
    expect(draw("$A$ هي مصفوفة")).toMatch(/<p [^>]*dir="rtl"/);
  });
});
