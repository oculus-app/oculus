import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { PageGlide } from "@/components/ui/layout/PageGlide";
import { pageKey, rowStep, slideFrom, type SettingsPage } from "./pages";

/**
 * The settings popover's body: one page at a time, in place (`PageGlide`,
 * which sizes the frame to the page and slides a new one in).
 *
 * Each page takes focus as it shows (`focusPage`); Up and Down walk the
 * list's rows, Right opens one, Left goes back from a page. Escape is the
 * popover's, which calls `onBack` from a page (`pageKey`).
 */
export function PageFrame({
  page,
  from,
  slide,
  onBack,
  children,
}: {
  page: SettingsPage;
  /** The page the list was reached back from, whose row takes focus. */
  from: SettingsPage | null;
  /** The student has moved between pages since the popover opened, so the
   *  page slides in; the first page shows with the popover's own entrance. */
  slide: boolean;
  onBack: () => void;
  children: ReactNode;
}) {
  const [pageEl, setPageEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (pageEl) focusPage(pageEl, page, from);
  }, [pageEl, page, from]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (page === "root") {
      const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-settings-row]")];
      const at = rows.indexOf(target);
      if (at < 0) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        target.click();
        return;
      }
      const next = rowStep(e.key, at, rows.length);
      if (next == null) return;
      e.preventDefault();
      rows[next].focus();
      return;
    }
    // Escape is handled by the popover (`onEscapeKeyDown`).
    if (e.key === "Escape") return;
    const editing = target.matches("input, textarea, [contenteditable=true]");
    if (pageKey(page, e.key, { editing, handled: e.defaultPrevented }) === "back") {
      e.preventDefault();
      onBack();
    }
  };

  return (
    <PageGlide page={page} slide={slide} from={slideFrom(page)} pageRef={setPageEl} onKeyDown={onKeyDown}>
      {children}
    </PageGlide>
  );
}

/** Focus inside a page that just showed: on the list, the row for the page
 *  left, else the first row; a model page's search box, else its chosen
 *  model, else its first control; a page of choices' chosen one; the usage
 *  page's back control, its only one. */
function focusPage(el: HTMLElement, page: SettingsPage, from: SettingsPage | null) {
  const pick = (selector: string) => el.querySelector<HTMLElement>(selector);
  const target =
    page === "root"
      ? ((from && pick(`[data-settings-row="${from}"]`)) ?? pick("[data-settings-row]"))
      : page === "model"
        ? (pick("[data-model-search]") ?? pick('[aria-current="true"]') ?? pick("button:not([data-page-back])"))
        : page === "usage"
          ? pick("[data-page-back]")
          : (pick('[aria-pressed="true"]') ?? pick("[data-page-back]"));
  target?.focus({ preventScroll: true });
}
