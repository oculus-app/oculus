import { useEffect } from "react";

import { Section } from "@/components/settings/shared/section";
import { SettingRow } from "@/components/settings/shared/SettingRow";
import { useTranslatePrefs } from "@/stores/translate/translatePrefsStore";
import { LanguagePicker } from "./LanguagePicker";

/**
 * Settings → Translation: the language the courses are taught in, and the
 * student's own. Right-clicking selected text translates from the first into
 * the second (docs/ui.md#translating-a-selection); the model is the
 * Translation row in Settings → Jobs. Choosing a language only saves it:
 * nothing here calls a model.
 */
export function TranslationSection() {
  const { learning, target, load, setLearning, setTarget } = useTranslatePrefs();
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Section
      title="Translation"
      description="Select text anywhere in your courses, notes or chats and right-click it to translate."
    >
      <div>
        <SettingRow
          label="Learning language"
          hint="The language your courses are taught in. Text is translated from this, and key terms stay in it."
        >
          <LanguagePicker value={learning} label="Learning language" placeholder="Choose a language" onPick={(c) => void setLearning(c)} />
        </SettingRow>
        <SettingRow
          label="Translate to"
          hint="Your own language. Translations and explanations of code are written in it."
        >
          <LanguagePicker value={target} label="Translate to" placeholder="Choose your language" onPick={(c) => void setTarget(c)} />
        </SettingRow>
      </div>
    </Section>
  );
}
