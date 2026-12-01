// The editor under test. `run.mjs` routes every import of the composer's
// editor through `probe.tsx`, which renders this one, so another editor
// behind `MentionInputHandle` is tested by changing this line.
export { ComposerEditor as Editor } from "@/components/harness/composer/editor/ComposerEditor";
