/** One filled shape of a mark. */
export interface MarkPath {
  d: string;
  /** Its colour, or null to draw it in the text colour. */
  fill: string | null;
}

/** A language's mark: filled paths, in order, on a square viewBox. */
export interface LanguageMark {
  /** Its name where it comes from, e.g. Simple Icons' "GNU Bash". */
  title: string;
  source: "Simple Icons" | "Devicon" | "Phosphor";
  /** The copyright notice its licence requires be kept with it. */
  notice?: string;
  /** The side of its viewBox, `0 0 size size`. */
  size: number;
  paths: readonly MarkPath[];
}
