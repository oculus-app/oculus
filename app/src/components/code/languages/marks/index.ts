import { DEVICON } from "./devicon";
import { PHOSPHOR } from "./phosphor";
import { SIMPLE_ICONS } from "./simpleIcons";

/**
 * Every language mark, vendored rather than a dependency: these are the only
 * brand icons the app draws. Simple Icons first; Devicon for the brands
 * Simple Icons does not carry (Java's cup, MATLAB, C#); Phosphor for SQL,
 * which has no logo.
 */
export const LANGUAGE_MARKS = { ...SIMPLE_ICONS, ...DEVICON, ...PHOSPHOR };

export type MarkKey = keyof typeof LANGUAGE_MARKS;
export type { LanguageMark, MarkPath } from "./types";
