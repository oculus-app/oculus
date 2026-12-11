/** The window's three readings of a selection. */
export type Mode = "full" | "keyTerms" | "original";

/** The modes that ask the model, in the order the window lists them. */
export type ModelMode = Exclude<Mode, "original">;

export const MODES: { id: Mode; label: string }[] = [
  { id: "full", label: "Full" },
  { id: "keyTerms", label: "Key terms" },
  { id: "original", label: "Original" },
];
