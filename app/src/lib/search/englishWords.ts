import { sortedHasPrefix, type WordList } from "./suggest";

/**
 * `englishWords.txt` decoded: the common English words "did you mean" treats
 * as real, so a word the course never uses is not "corrected". The file is
 * front-coded (each line's first digit is how many letters it shares with the
 * line before); its header gives the source and licence.
 */
export function parseEnglishWords(text: string): WordList {
  const words: string[] = [];
  let previous = "";
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    const word = previous.slice(0, Number(line[0])) + line.slice(1);
    words.push(word);
    previous = word;
  }
  return { hasPrefix: (prefix) => sortedHasPrefix(words, prefix) };
}

let loaded: Promise<WordList> | undefined;

/** The list, read on first use: it is a separate chunk of about 170 KB. */
export function loadEnglishWords(): Promise<WordList> {
  loaded ??= import("./englishWords.txt?raw").then((m) => parseEnglishWords(m.default));
  return loaded;
}
