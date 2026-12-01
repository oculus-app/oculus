import { Books, Funnel, PushPin, type Icon } from "@phosphor-icons/react";
import type { SourceSetting } from "@/lib/harness";

/** Each setting's glyph, in the menu and on the composer's button. */
export const SOURCE_ICON: Record<SourceSetting, Icon> = {
  subject: Books,
  focus: PushPin,
  only: Funnel,
};
