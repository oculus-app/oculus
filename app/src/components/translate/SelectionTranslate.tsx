import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Gear, Translate } from "@phosphor-icons/react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { navigateActive } from "@/lib/shell/tabRouters";
import { languageName } from "@/lib/translate/languages";
import { captureSelection, type Captured } from "@/lib/translate/scope";
import { copyText } from "@/lib/utils";
import { useTranslatePrefs } from "@/stores/translate/translatePrefsStore";
import { TranslateWindow, type TranslateTarget } from "./TranslateWindow";

/**
 * Right-click on selected content (docs/ui.md#translating-a-selection) opens
 * the app's own menu in place of WebKit's: Copy, Translate, and Translate
 * keeping key terms. A right-click anywhere else is left alone. Radix's
 * context menu opens only from a right-click on its trigger, so the capturing
 * listener keeps the selection and re-sends the click to a zero-size trigger
 * at the same point.
 */
export function SelectionTranslate() {
  const trigger = useRef<HTMLSpanElement>(null);
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [opening, setOpening] = useState<{ x: number; y: number } | null>(null);
  const [opened, setOpened] = useState<TranslateTarget | null>(null);
  const prefs = useTranslatePrefs();
  const { load } = prefs;

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (e.target === trigger.current) return;
      const found = captureSelection(window.getSelection(), e.clientX, e.clientY);
      if (!found) return;
      e.preventDefault();
      e.stopPropagation();
      setCaptured(found);
      setOpening({ x: e.clientX, y: e.clientY });
    };
    document.addEventListener("contextmenu", onContextMenu, true);
    return () => document.removeEventListener("contextmenu", onContextMenu, true);
  }, []);

  useEffect(() => {
    if (!opening || !trigger.current) return;
    trigger.current.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: opening.x, clientY: opening.y }),
    );
    setOpening(null);
  }, [opening]);

  const translate = useCallback(
    (mode: TranslateTarget["mode"]) => {
      if (!captured || !prefs.target) return;
      setOpened({ ...captured, mode, target: prefs.target, learning: prefs.learning });
    },
    [captured, prefs.target, prefs.learning],
  );

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span ref={trigger} aria-hidden className="pointer-events-none fixed top-0 left-0 size-0" />
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem icon={<Copy size={14} />} hint="⌘C" onSelect={() => captured && void copyText(captured.text)}>
            Copy
          </ContextMenuItem>
          <ContextMenuSeparator />
          {prefs.target ? (
            <>
              <ContextMenuItem icon={<Translate size={14} />} onSelect={() => translate("full")}>
                Translate
              </ContextMenuItem>
              <ContextMenuItem icon={<Translate size={14} />} onSelect={() => translate("keyTerms")}>
                Translate, keep key terms in {languageName(prefs.learning)}
              </ContextMenuItem>
            </>
          ) : (
            <ContextMenuItem icon={<Gear size={14} />} onSelect={() => navigateActive("/settings/translation")}>
              Choose a language to translate into…
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {opened && <TranslateWindow key={`${opened.mode}:${opened.text}`} selection={opened} onClose={() => setOpened(null)} />}
    </>
  );
}
