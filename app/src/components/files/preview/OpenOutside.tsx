import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { fileViewProblem } from "@/lib/files/fileView";
import { cn } from "@/lib/utils";

/**
 * The no-viewer page's **Open in *App*** button, and the one module in
 * `app/src` that hands a library file to another app (`open_outside`;
 * `app/tests/repo/filesStayInApp.test.ts` holds every other file to that).
 * Rust names the app (`default_app`), once per page; none on Windows and
 * Linux, or when nothing is registered for the type. See docs/viewers.md,
 * "A file with no viewer has its own page".
 */

/** The app the system would open a file with. */
export interface DefaultApp {
  name: string;
}

/** `default_app` for the data-dir file at `path`: `undefined` while it is
 *  asked, `null` for none (or a refusal, which the page states itself). */
export function useDefaultApp(path: string): DefaultApp | null | undefined {
  const [state, setState] = useState<{ path: string; app: DefaultApp | null } | null>(null);
  useEffect(() => {
    let live = true;
    invoke<DefaultApp | null>("default_app", { relativePath: path }).then(
      (app) => live && setState({ path, app: app?.name ? app : null }),
      () => live && setState({ path, app: null }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state?.path === path ? state.app : undefined;
}

/** The button's words: the app by name, else where the file goes. */
export function openOutsideLabel(app: DefaultApp | null | undefined): string {
  return app ? `Open in ${app.name}` : "Open outside Oculus";
}

/** Opens `path` in the app `default_app` named. Rejects with `file_view`'s
 *  `outside-library` or `not-found`, or the system's sentence. */
function openOutside(path: string): Promise<void> {
  return invoke<void>("open_outside", { relativePath: path });
}

/**
 * The primary pill. While `default_app` is asked it reads "Open outside
 * Oculus" and still opens; a long name truncates, whole in the title.
 */
export function OpenOutsideButton({
  path,
  app,
  onProblem,
  className,
}: {
  path: string;
  app: DefaultApp | null | undefined;
  /** Before the click (null) and with its failure, if it fails. */
  onProblem: (problem: string | null) => void;
  className?: string;
}) {
  const label = openOutsideLabel(app);
  return (
    <Button
      title={label}
      className={cn("max-w-full min-w-0", className)}
      onClick={() => {
        onProblem(null);
        openOutside(path).catch((e) => onProblem(fileViewProblem(String(e))));
      }}
    >
      <ArrowSquareOut size={14} aria-hidden />
      <span className="min-w-0 truncate">{label}</span>
    </Button>
  );
}
