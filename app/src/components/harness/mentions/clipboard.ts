import { skillText } from "@/lib/harness/skills";
import { chunksText, type Chunk } from "./chunks";

/** The flavour a copy from a composer carries beside its plain text: the
 *  selection's chunks, so a paste into a composer keeps its mentions,
 *  attachments and skills as chips. */
const CHUNKS_TYPE = "application/x-oculus-composer";

/**
 * Writes a selection to `data` as the message spells it (a skill is `/name`,
 * a mention its backticked path) and as chunks, so a paste into a composer
 * keeps its chips.
 */
export function writeSelection(data: DataTransfer, chunks: Chunk[]): void {
  data.setData("text/plain", chunksText(chunks));
  data.setData(CHUNKS_TYPE, JSON.stringify(chunks));
}

function asChunk(value: unknown, skills: ReadonlySet<string> | null): Chunk | null {
  if (typeof value !== "object" || value === null) return null;
  const c = value as Record<string, unknown>;
  if (c.kind === "text" && typeof c.text === "string") return { kind: "text", text: c.text };
  if (c.kind === "link" && typeof c.raw === "string") return { kind: "link", raw: c.raw };
  if ((c.kind === "chip" || c.kind === "attachment") && typeof c.path === "string") return { kind: c.kind, path: c.path };
  if (c.kind === "skill" && typeof c.name === "string") {
    // A skill no longer installed pastes as its words.
    return skills?.has(c.name) ? { kind: "skill", name: c.name } : { kind: "text", text: skillText(c.name) };
  }
  return null;
}

/** The chunks a composer copied, when they hold a chip or link; null for any
 *  other clipboard, and for plain words, which paste as text does. */
export function copiedChunks(data: DataTransfer, skills: ReadonlySet<string> | null): Chunk[] | null {
  const raw = data.getData(CHUNKS_TYPE);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const chunks = parsed.map((v) => asChunk(v, skills));
    if (chunks.some((c) => c == null) || chunks.every((c) => c?.kind === "text")) return null;
    return chunks as Chunk[];
  } catch {
    return null;
  }
}
