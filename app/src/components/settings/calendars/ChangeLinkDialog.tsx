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
import {
  changeCalendarLinkAddress,
  formatLinkDialogError,
} from "@/lib/planning/calendar";
import type { DbExternalCalendar } from "@/lib/db";

/**
 * Replaces a saved link calendar's secret address without ever showing the
 * existing one. Fetches once before replacing; on failure the saved address
 * and events stay untouched.
 */
export function ChangeLinkDialog({
  calendar,
  open,
  onOpenChange,
}: {
  calendar: DbExternalCalendar;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setUrl("");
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
    changeCalendarLinkAddress(calendar.id, trimmed)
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
          <DialogTitle>Change calendar address</DialogTitle>
          <DialogDescription>
            Paste a new address for {calendar.name}. Oculus never shows the saved address.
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
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
