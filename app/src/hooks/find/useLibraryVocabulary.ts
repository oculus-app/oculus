import { useEffect, useState } from "react";
import { libraryVocabulary, type LibraryVocabulary } from "@/lib/search/vocabulary";

/** The library's words once `enabled` (a query long enough to be misspelt),
 *  read again each time it turns on, which moves nothing when nothing changed. */
export function useLibraryVocabulary(enabled: boolean): LibraryVocabulary | null {
  const [vocabulary, setVocabulary] = useState<LibraryVocabulary | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    libraryVocabulary()
      .then((v) => live && setVocabulary(v))
      .catch((e) => console.error("[oculus] vocabulary", e));
    return () => {
      live = false;
    };
  }, [enabled]);
  return vocabulary;
}
