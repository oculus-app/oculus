import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { useParseStore } from "@/stores/sync/parseStore";

/**
 * LibreOffice, which makes an Office file's PDF: where it is and the copy
 * Oculus downloads on request (`sync/office/commands.rs`). One store, so the
 * viewer's card and Settings → Parsing show the same download, and two
 * viewers waiting on it share it. Status is asked when one of them mounts
 * (`useLibreOffice`), never at start; it runs `soffice --version` locally and
 * nothing else. See docs/parsing.md, "Office documents and LibreOffice".
 */

/** Rust's `PROGRESS_EVENT`. */
export const LIBREOFFICE_PROGRESS_EVENT = "libreoffice-progress";

/** LibreOffice's own download page, which picks the build for the OS: where
 *  Oculus downloads no copy of its own (Windows, Linux). */
export const LIBREOFFICE_DOWNLOAD = "https://www.libreoffice.org/download/download-libreoffice/";

export interface LibreOfficeProgress {
  phase: "downloading" | "installing";
  received: number;
  total: number;
}

/** `libreoffice_status`. */
export interface LibreOfficeStatus {
  found: boolean;
  /** The `soffice` a conversion would run. */
  path: string | null;
  /** `26.8.3.2`, from `soffice --version`. */
  version: string | null;
  /** The copy Oculus downloaded, which Settings can remove. */
  managed: boolean;
  downloading: LibreOfficeProgress | null;
  /** The download's size; null where Oculus downloads none. */
  downloadBytes: number | null;
}

/** The `libreoffice-progress` payload. */
export interface LibreOfficeEvent {
  phase: "downloading" | "installing" | "complete" | "cancelled" | "error";
  received: number;
  total: number;
  error?: string;
}

interface LibreOfficeState {
  /** Null until first asked. */
  status: LibreOfficeStatus | null;
  /** The download running now, from the event or the status. */
  live: LibreOfficeProgress | null;
  /** The last download's failure, until the next start. A cancel is none. */
  failed: string | null;
  /** A status or Remove call that failed. */
  problem: string | null;
  cancelling: boolean;
  removing: boolean;
  refresh: () => Promise<void>;
  /** Starts the download, or joins the one already running. */
  download: () => Promise<void>;
  cancel: () => Promise<void>;
  remove: () => Promise<void>;
  /** One `libreoffice-progress` event. */
  progressed: (event: LibreOfficeEvent) => void;
}

/** This session's own `libreoffice_download` call, while it runs. */
let running: Promise<void> | null = null;
let asking: Promise<void> | null = null;

export const useLibreOfficeStore = create<LibreOfficeState>((set, get) => {
  /** Takes a status. A download Rust is running that this session did not
   *  start (the page reloaded mid-download) is shown from it; the event
   *  carries it on. Found lifts the parse failures it caused. */
  const take = (status: LibreOfficeStatus) => {
    set({ status, problem: null, ...(running ? {} : { live: status.downloading }) });
    if (status.found) useParseStore.getState().libreOfficeArrived();
  };

  return {
    status: null,
    live: null,
    failed: null,
    problem: null,
    cancelling: false,
    removing: false,

    refresh: () => {
      asking ??= invoke<LibreOfficeStatus>("libreoffice_status")
        .then(take, (e) => set({ problem: String(e) }))
        .finally(() => {
          asking = null;
        });
      return asking;
    },

    download: () => {
      if (running) return running;
      const total = get().status?.downloadBytes ?? 0;
      set({ failed: null, live: get().live ?? { phase: "downloading", received: 0, total } });
      const run = invoke<LibreOfficeStatus>("libreoffice_download").then(
        (status) => {
          running = null;
          set({ live: null, cancelling: false });
          take(status);
        },
        (e) => {
          running = null;
          const sentence = String(e);
          set({ live: null, cancelling: false, failed: sentence === "cancelled" ? null : sentence });
        },
      );
      running = run;
      return run;
    },

    cancel: async () => {
      set({ cancelling: true });
      // The download's own call ends with `cancelled` once its files are gone.
      const stopped = await invoke<boolean>("libreoffice_cancel").catch(() => false);
      if (!stopped && !running) {
        set({ cancelling: false, live: null });
        await get().refresh();
      }
    },

    remove: async () => {
      set({ removing: true });
      try {
        take(await invoke<LibreOfficeStatus>("libreoffice_remove"));
      } catch (e) {
        set({ problem: String(e) });
      } finally {
        set({ removing: false });
      }
    },

    progressed: (event) => {
      const { phase, received, total } = event;
      if (phase === "downloading" || phase === "installing") {
        // A late event after this session's call settled draws nothing.
        if (!running && !get().live) return;
        set({ live: { phase, received, total } });
        return;
      }
      // This session's own call settles itself, with the status.
      if (running) return;
      // Every mounted listener hears the end; only the first acts on it.
      if (!get().live) return;
      set({ live: null, cancelling: false, failed: phase === "error" ? (event.error ?? "The download failed.") : null });
      if (phase === "complete") void get().refresh();
    },
  };
});

const MIB = 1024 * 1024;

/** "117 of 286 MB", in Drive's units (`fmtBytes`). */
export function progressText({ received, total }: LibreOfficeProgress): string {
  return `${Math.floor(received / MIB)} of ${Math.round(total / MIB)} MB`;
}

/** 0 to 100 for the bar; full while installing. */
export function progressValue({ phase, received, total }: LibreOfficeProgress): number {
  if (phase === "installing") return 100;
  return total > 0 ? Math.min(100, (received / total) * 100) : 0;
}

/** "LibreOffice 26.8.3": the release, without its build number. */
export function versionText(version: string | null): string {
  return version ? `LibreOffice ${version.split(".").slice(0, 3).join(".")}` : "LibreOffice";
}

/** Where it is, short: the folder holding `LibreOffice.app` on macOS, else
 *  the folder of `soffice` (without Windows' `program`). */
export function whereText(path: string): string {
  const app = path.match(/^(.*)[/\\][^/\\]+\.app(?:[/\\]|$)/);
  if (app) return app[1] || "/";
  const dir = path.replace(/[/\\][^/\\]*$/, "");
  return dir.replace(/[/\\]program$/i, "") || path;
}
