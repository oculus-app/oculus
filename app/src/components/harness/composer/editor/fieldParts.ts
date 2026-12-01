import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { mathTools } from "@/components/documents/editor/math/tools/mathTools";
import { popoverTooltips } from "@/components/documents/editor/theme/popover-tooltips";

/**
 * The visual field's own code and its toolbox, which the composer loads on
 * first use (`field.ts`) rather than with the chat page: the field itself
 * (`MathFieldWidget` over `rustField` and `mathView`) behind
 * `fieldDecoration`, and the toolbox with its look.
 */

export { fieldDecoration } from "@/components/documents/editor/math/field/mathField";

export const toolbox: Extension = [mathTools(), EditorView.theme(popoverTooltips)];
