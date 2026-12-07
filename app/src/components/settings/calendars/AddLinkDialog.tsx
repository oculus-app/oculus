import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TagColorSwatches } from "@/components/projects/tags/TagColorSwatches";
import {
  addCalendarLink,
  formatLinkDialogError,
} from "@/lib/planning/calendar";
import type { TagColor } from "@/lib/planning/projects";
import type { AddCalendarDialogProps } from "./sources";

/**
 * Adds a secret `.ics` calendar link: fetches once before saving so an
 * unreadable address shows inline without creating a row. Leaving Name blank
 * uses the feed's `X-WR-CALNAME` (or "Calendar link" if absent).
 */
export function AddLinkDialog({ open, onOpenChange }: AddCalendarDialogProps) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("indigo");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setUrl("");
      setName("");
      setColor("indigo");
      setError(null);
      setSaving(false);
    }
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    addCalendarLink({ url: trimmed, name, color })
      .then(() => {
        setUrl("");
        onOpenChange(false);
      })
      .catch((err) => {
        setError(formatLinkDialogError(err));
      })
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a calendar link</DialogTitle>
          <DialogDescription>
            Oculus reads its events on each sync and never writes to it.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3.5">
          <label className="block">
            <span className="mb-1 block text-xs text-foreground">Address</span>
            <Input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={url}
              disabled={saving}
              onChange={(e) => {
                setUrl(e.target.value);
                if (error) setError(null);
              }}
              placeholder="https://… or webcal://…"
            />
            <span className="mt-1 block text-[11px] text-muted-foreground">
              Kept in the keychain, like a password.
            </span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-foreground">Name</span>
            <Input
              value={name}
              disabled={saving}
              onChange={(e) => setName(e.target.value)}
              placeholder="University timetable"
            />
          </label>
          <div>
            <span className="mb-1 block text-xs text-foreground">Colour</span>
            <TagColorSwatches
              value={color}
              onChange={setColor}
              label="Calendar colour"
              className="-ml-1"
            />
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!url.trim() || saving}>
              {saving ? "Adding…" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
