/** A skill's `SKILL.md` frontmatter (`name`, `description` and the rest), read
 *  the way `harness_skills` reads it (`app/src-tauri/src/harness/app/skills.rs`):
 *  `key: value` pairs between `---` lines, a value continuing on indented
 *  lines. Anything else is not frontmatter, and the text renders whole. */
export function splitSkillFrontmatter(text: string): { fields: [string, string][] | null; body: string } {
  const none = { fields: null, body: text };
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trimEnd() !== "---") return none;
  const fields: [string, string][] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimEnd();
    if (trimmed === "---" || trimmed === "...") {
      return fields.length ? { fields, body: lines.slice(i + 1).join("\n") } : none;
    }
    if (!trimmed.trim() || trimmed.startsWith("#")) continue;
    if (/^[ \t]/.test(line)) {
      const last = fields[fields.length - 1];
      if (!last) return none;
      last[1] = last[1] ? `${last[1]} ${trimmed.trim()}` : trimmed.trim();
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(trimmed);
    if (!pair) return none;
    const value = /^[>|][-+]?$/.test(pair[2]) ? "" : pair[2].replace(/^(["'])(.*)\1$/, "$2");
    fields.push([pair[1], value]);
  }
  return none;
}

/** The frontmatter above a skill's text: its name as the title, its
 *  description, then any other fields as a small list. */
export function SkillHeader({ fields }: { fields: [string, string][] }) {
  const get = (key: string) => fields.find(([k]) => k === key)?.[1];
  const rest = fields.filter(([k]) => k !== "name" && k !== "description");
  return (
    <header className="not-prose mb-5 border-b border-border-subtle pb-4">
      {get("name") && <p className="font-display text-base font-semibold text-foreground">{get("name")}</p>}
      {get("description") && <p className="mt-1 text-sm text-muted-foreground">{get("description")}</p>}
      {rest.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          {rest.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </header>
  );
}
