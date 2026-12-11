import { invoke } from "@tauri-apps/api/core";
import { buildVocabulary, type VocabEntry, type Vocabulary } from "./suggest";

/** What `library_vocabulary` returns (`app/src-tauri/src/lectures/vocabulary.rs`);
 *  the lists are null when `since` was still current. */
interface Reply {
  stamp: string;
  course: VocabEntry[] | null;
  lectures: VocabEntry[] | null;
}

/** The library's words: everything the course holds, and what the lectures say. */
export interface LibraryVocabulary {
  course: Vocabulary;
  lectures: Vocabulary;
}

let held: { stamp: string; value: LibraryVocabulary } | undefined;
let inFlight: Promise<LibraryVocabulary> | undefined;

/**
 * The library's vocabulary. The words stay in Rust (rebuilt when a page, a
 * title or a transcript changes) and here under their stamp, so a call while
 * nothing changed moves no words.
 */
export function libraryVocabulary(): Promise<LibraryVocabulary> {
  inFlight ??= invoke<Reply>("library_vocabulary", { since: held?.stamp ?? null })
    .then((reply) => {
      if (reply.course && reply.lectures) {
        held = {
          stamp: reply.stamp,
          value: {
            course: buildVocabulary(reply.course),
            lectures: buildVocabulary(reply.lectures, { substring: true }),
          },
        };
      } else if (held) held.stamp = reply.stamp;
      return held!.value;
    })
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
}
