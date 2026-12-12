import { describe, expect, test } from "bun:test";
import {
  LANGUAGE_CODES,
  codeFromLocale,
  defaultTarget,
  isLanguageCode,
  languageName,
  nativeName,
} from "@/lib/translate/languages";
import { resolvePrefs } from "@/stores/translate/translatePrefsStore";
import { needsCall } from "@/lib/translate/entries";

describe("the language list", () => {
  test("has no duplicates and names every code", () => {
    expect(new Set(LANGUAGE_CODES).size).toBe(LANGUAGE_CODES.length);
    expect(languageName("vi")).toBe("Vietnamese");
    expect(languageName("en")).toBe("English");
    expect(nativeName("vi")).toBe("Tiếng Việt");
    expect(nativeName("en")).toBeNull();
    expect(isLanguageCode("vi")).toBe(true);
    expect(isLanguageCode("xx")).toBe(false);
    expect(isLanguageCode(null)).toBe(false);
  });
});

describe("the Mac's language", () => {
  test("maps a locale to a listed code", () => {
    expect(codeFromLocale("vi-VN")).toBe("vi");
    expect(codeFromLocale("fr_CA")).toBe("fr");
    expect(codeFromLocale("zh-Hans-CN")).toBe("zh-Hans");
    expect(codeFromLocale("zh-TW")).toBe("zh-Hant");
    expect(codeFromLocale("pt-PT")).toBe("pt-PT");
    expect(codeFromLocale("pt-BR")).toBe("pt-BR");
    expect(codeFromLocale("tl")).toBe("fil");
    expect(codeFromLocale("tlh")).toBeNull();
    expect(codeFromLocale(undefined)).toBeNull();
  });

  test("seeds the target unless it is the learning language", () => {
    expect(defaultTarget("vi-VN", "en")).toBe("vi");
    expect(defaultTarget("en-AU", "en")).toBeNull();
    expect(defaultTarget("en-AU", "fr")).toBe("en");
  });

  test("stored choices win and bad ones fall back", () => {
    expect(resolvePrefs(null, null, "vi-VN")).toEqual({ learning: "en", target: "vi" });
    expect(resolvePrefs("de", "ja", "vi-VN")).toEqual({ learning: "de", target: "ja" });
    expect(resolvePrefs("nope", "nope", "en-US")).toEqual({ learning: "en", target: null });
  });
});

describe("a window's kept results", () => {
  test("a mode is asked once, and again only after it failed", () => {
    expect(needsCall({}, "full")).toBe(true);
    expect(needsCall({ full: { status: "loading", requestId: 1 } }, "full")).toBe(false);
    expect(needsCall({ full: { status: "done", text: "x" } }, "full")).toBe(false);
    expect(needsCall({ full: { status: "error", message: "no" } }, "full")).toBe(true);
    expect(needsCall({ full: { status: "done", text: "x" } }, "keyTerms")).toBe(true);
  });
});
