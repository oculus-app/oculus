/**
 * The kinds of question a tutoring chat may ask, as the composer's control and
 * the tutor's types card offer them, and the messages the card sends. No type
 * chosen is Suggested: the tutor proposes some first. Pure. docs/harness.md,
 * "A chat chooses its question types".
 */

/** `TutorType` in `harness/tutor.rs`, in the order a list is saved. */
export type TutorType = "choice" | "short" | "numeric" | "multipart" | "code";

export const TUTOR_TYPES: { type: TutorType; label: string }[] = [
  { type: "choice", label: "Multiple choice" },
  { type: "short", label: "Short answer" },
  { type: "numeric", label: "Numeric" },
  { type: "multipart", label: "Multi-part" },
  { type: "code", label: "Code" },
];

export const SUGGESTED = "Suggested";

/** `types` once each, in order, anything else dropped. Empty is Suggested. */
export const orderTypes = (types: readonly string[]): TutorType[] =>
  TUTOR_TYPES.map((t) => t.type).filter((type) => types.includes(type));

/** `types` as a command or a first message carries them: Suggested is none,
 *  since Rust refuses an empty list. */
export const sentTypes = (types: TutorType[]): TutorType[] | undefined => (types.length ? types : undefined);

/** A thread's saved list (`harness_threads.tutor_types`). */
export const readTutorTypes = (stored: string | null | undefined): TutorType[] => orderTypes(stored?.split(",") ?? []);

/** `types` with `type` ticked or unticked; unticking the last is Suggested. */
export const toggleType = (types: readonly TutorType[], type: TutorType): TutorType[] =>
  orderTypes(types.includes(type) ? types.filter((t) => t !== type) : [...types, type]);

export const typeNames = (types: readonly TutorType[]) =>
  orderTypes(types).map((type) => TUTOR_TYPES.find((t) => t.type === type)!.label);

/** The control's words: Suggested, the one type's name, or how many. */
export function typesLabel(types: readonly TutorType[]): string {
  const names = typeNames(types);
  if (!names.length) return SUGGESTED;
  return names.length === 1 ? names[0] : `${names.length} types`;
}

const USE = "Use these question types: ";
export const KEEP_TYPES_MESSAGE = "Keep my current question types";
const KEEP = `${KEEP_TYPES_MESSAGE}: `;

/** What Use these sends, once the types are saved. */
export const typesMessage = (types: readonly TutorType[]) => `${USE}${typeNames(types).join(", ")}`;

/** What Keep current sends: the types in force, so the card keeps showing
 *  them after a later switch. */
export const keepMessage = (types: readonly TutorType[]) => `${KEEP}${typeNames(types).join(", ")}`;

/** `kept` carries the types it kept where the message named them. */
export type TypesReply = { kept: true; types?: TutorType[] } | { kept: false; types: TutorType[] };

/** The types a card ticks: the student's ticks (the proposal at first) while
 *  it waits or was passed, what they chose once answered, and, after Keep
 *  current, the types it kept (`saved`, the types in force, for a message that
 *  names none), since the proposal was not taken. */
export function cardTicks(
  state: "waiting" | "passed" | TypesReply,
  ticked: readonly TutorType[],
  saved: readonly TutorType[],
): TutorType[] {
  if (typeof state === "string") return [...ticked];
  return [...(state.kept ? (state.types ?? saved) : state.types)];
}

/** What a student's message answers a types card with; null for any other. */
export function parseTypesReply(message: string | null | undefined): TypesReply | null {
  const line = message?.trim();
  if (!line) return null;
  if (line === KEEP_TYPES_MESSAGE) return { kept: true };
  const kept = line.startsWith(KEEP);
  if (!kept && !line.startsWith(USE)) return null;
  const named = line.slice((kept ? KEEP : USE).length).split(", ");
  const types = named.map((name) => TUTOR_TYPES.find((t) => t.label === name)?.type);
  if (!types.every((type) => type != null)) return null;
  return kept ? { kept: true, types: orderTypes(types) } : { kept: false, types: orderTypes(types) };
}
