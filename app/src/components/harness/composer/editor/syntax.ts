import { Language, LanguageSupport, languageDataProp, syntaxHighlighting } from "@codemirror/language";
import { commonmarkLanguage } from "@codemirror/lang-markdown";
import type { Input, PartialParse, TreeFragment } from "@lezer/common";
import type { MarkdownParser } from "@lezer/markdown";
import { EditorView } from "@codemirror/view";

import { lineSafeFragments } from "@/components/documents/editor/core/fragments";
import { DollarMathSyntax } from "@/components/documents/editor/math/mathSyntax";
import { CodeLanguages } from "@/components/documents/editor/syntax/codeLanguages";
import { codeStyle } from "@/components/documents/editor/theme/codeStyle";

/**
 * The composer's grammar: CommonMark with `$…$` and `$$…$$` maths
 * (`DollarMathSyntax`, which `maths.ts` draws) and each fenced block's code
 * parsed in its own language (`CodeLanguages`, which loads a grammar the
 * first time a block names it; the block is plain until it lands). Only the
 * code is coloured: the message's own markdown, maths included, stays as typed.
 */
const parser = (commonmarkLanguage.parser as MarkdownParser).configure([DollarMathSyntax, CodeLanguages]);

// Lezer reuses fragments at the start of the doc that an edit within its
// first lines should have dropped (`lineSafeFragments`).
const createParse = parser.createParse.bind(parser);
parser.createParse = (input: Input, fragments: readonly TreeFragment[], ranges): PartialParse =>
  createParse(input, lineSafeFragments(input, fragments), ranges);

const composerLanguage = new Language(commonmarkLanguage.data, parser, [], "markdown");

/** The grammar and the code palette (`codeStyle`), scoped to nested code. */
export const composerSyntax = [
  new LanguageSupport(composerLanguage),
  syntaxHighlighting({
    style: (t) => codeStyle.style(t),
    scope: (type) => type.prop(languageDataProp) !== commonmarkLanguage.data,
  }),
  EditorView.styleModule.of(codeStyle.module!),
];
