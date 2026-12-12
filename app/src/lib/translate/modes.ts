import { plainKeyTerms } from "./markers";

/** The window's two readings of a selection, in the order it lists them. */
export type Mode = "full" | "keyTerms";

export const MODES: { id: Mode; label: string }[] = [
  { id: "full", label: "Full" },
  { id: "keyTerms", label: "Key terms" },
];

/** What Copy takes: the reading without the key-term markers. */
export function plainReading(mode: Mode, text: string): string {
  return mode === "keyTerms" ? plainKeyTerms(text) : text;
}
