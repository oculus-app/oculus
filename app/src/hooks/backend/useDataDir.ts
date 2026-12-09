import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

// The data dir, for building asset URLs. Asked once per app, not per caller:
// a long chat thread would otherwise make one IPC call per bubble.
let cached = "";
let inflight: Promise<string> | null = null;

/** The data dir outside React, e.g. to resolve a library-relative path. */
export function loadDataDir(): Promise<string> {
  if (!inflight) {
    inflight = invoke<string>("get_data_dir")
      .then((d) => {
        if (typeof d !== "string" || d.length === 0) {
          inflight = null;
          return "";
        }
        cached = d.replace(/\\/g, "/").replace(/\/$/, "");
        return cached;
      })
      .catch(() => {
        inflight = null;
        return "";
      });
  }
  return inflight;
}

export function useDataDir() {
  const [dataDir, setDataDir] = useState(cached);

  useEffect(() => {
    if (cached) return;
    let live = true;
    loadDataDir().then((d) => {
      if (live) setDataDir(d);
    });
    return () => {
      live = false;
    };
  }, []);

  return dataDir;
}
