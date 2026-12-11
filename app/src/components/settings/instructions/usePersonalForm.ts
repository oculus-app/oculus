import { useCallback, useEffect, useRef, useState } from "react";
import { getStudentInstructions, setStudentInstructions } from "@/lib/harness/studentInstructions";
import { canvasName, getSavedName, saveName } from "@/lib/profile/name";

interface Saved {
  name: string;
  instructions: string;
}

/** How long "Saved" shows after a save. */
const SAVED_MS = 2500;

/**
 * Settings → Instructions' state: the name Oculus calls the student by and
 * their instructions for agents, read together and saved together.
 */
export function usePersonalForm() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [fromCanvas, setFromCanvas] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([getSavedName(), getStudentInstructions()])
      .then(([n, i]) => {
        setSaved({ name: n, instructions: i });
        setName(n);
        setInstructions(i);
      })
      .catch((e) => setLoadError(String(e)));
    canvasName().then(setFromCanvas, () => setFromCanvas(null));
  }, []);

  useEffect(() => {
    load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const dirty =
    saved !== null && (name.trim() !== saved.name || instructions.trim() !== saved.instructions);

  const save = async () => {
    if (!saved || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const next = { name: name.trim(), instructions: instructions.trim() };
      if (next.name !== saved.name) await saveName(next.name);
      if (next.instructions !== saved.instructions) await setStudentInstructions(next.instructions);
      setSaved(next);
      setName(next.name);
      setInstructions(next.instructions);
      setJustSaved(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setJustSaved(false), SAVED_MS);
    } catch (e) {
      setSaveError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return {
    loaded: saved !== null,
    loadError,
    retry: load,
    name,
    setName,
    instructions,
    setInstructions,
    fromCanvas,
    dirty,
    saving,
    saveError,
    justSaved,
    save,
  };
}
