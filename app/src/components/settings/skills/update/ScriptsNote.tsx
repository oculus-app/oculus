import { Warning } from "@phosphor-icons/react";

/** The warning under an update's files when the new commit carries scripts:
 *  an agent can run them with a chat's access. Nothing when there are none. */
export function ScriptsNote({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="flex items-start gap-2 text-xs text-foreground">
      <Warning size={14} weight="fill" className="mt-px shrink-0 text-warning" aria-hidden />
      <span>
        This skill has <span className="tabular-nums">{count}</span> {count === 1 ? "script" : "scripts"}. Your agent
        can run {count === 1 ? "it" : "them"} with the access a chat has.{" "}
        <span className="text-muted-foreground">Update it only if you trust where it comes from.</span>
      </span>
    </p>
  );
}
