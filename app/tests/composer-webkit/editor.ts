// The editor under test. `build.ts` routes every import of the composer's
// `mentions/MentionInput` through `probe.tsx`, which renders this one, so a
// new editor behind `MentionInputHandle` is tested by changing this line.
export { MentionInput as Editor } from "@/components/harness/mentions/MentionInput";
