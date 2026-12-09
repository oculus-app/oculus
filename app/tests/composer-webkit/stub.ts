// A fake Tauri for the composer spec: imported before any app module, it
// answers the commands the composer and its hooks call, over a small fixed
// library (`FILES`) and skill catalogue (`SKILLS`).

export const SUBJECT = { id: 1, code: "TEST1001_2026_SM2" };
export const SKILLS = ["review", "explain", "summarise"];

const FILES = [
  { path: "Course/Pages/Week_1_notes.md", type: "md" },
  { path: "Course/Pages/Week_2_notes.md", type: "md" },
  { path: "Course/Files/Lecture_3_slides.pdf", type: "pdf" },
  { path: "Exam prep/summary.md", type: "md" },
].map((f, i) => {
  const relative_path = `courses/${SUBJECT.code}/${f.path}`;
  return {
    id: 100 + i,
    subject_id: SUBJECT.id,
    subject_code: SUBJECT.code,
    filename: relative_path.split("/").pop()!,
    relative_path,
    category: null,
    type: f.type,
    seen: 10 - i,
  };
});

const FOLDERS = ["Course/Pages/", "Course/Files/", "Exam prep/"].map((p) => ({
  path: `courses/${SUBJECT.code}/${p}`,
  name: p.replace(/\/$/, "").split("/").pop()!,
  subject_id: SUBJECT.id,
  subject_code: SUBJECT.code,
}));

/** `%word%` LIKE patterns, case-insensitive, all of them. */
const likes = (values: unknown[]) =>
  values.filter((v): v is string => typeof v === "string" && v.startsWith("%") && v.endsWith("%")).map((v) => v.slice(1, -1).toLowerCase());
const matches = (name: string, words: string[]) => words.every((w) => name.toLowerCase().includes(w));
const strip = ({ seen: _seen, type: _type, ...f }: (typeof FILES)[number]) => f;

const settings: Record<string, string> = { onboarding: JSON.stringify({ done: true }) };

function select(sql: string, args: unknown[]): unknown[] {
  const s = sql.replace(/\s+/g, " ");
  if (/FROM settings WHERE key/.test(s)) {
    const key = String(args[0]);
    return key in settings ? [{ value: settings[key] }] : [];
  }
  if (/COUNT\(\*\) AS n FROM files/.test(s)) return [{ n: 0 }];
  // listMentionFolder: one level under a path.
  if (/substr\(f\.relative_path, 1, length\(\$1\)\) = \$1/.test(s)) {
    const base = String(args[0]);
    const under = FILES.filter((f) => f.relative_path.startsWith(base)).map((f) => ({ f, rest: f.relative_path.slice(base.length) }));
    if (/^WITH d AS/.test(s.trim())) {
      const names = [...new Set(under.filter((u) => u.rest.includes("/")).map((u) => u.rest.split("/")[0]))];
      return names.map((name) => ({ path: `${base}${name}/`, name, subject_id: SUBJECT.id, subject_code: SUBJECT.code }));
    }
    return under.filter((u) => u.f.type === "md" && !u.rest.includes("/")).map((u) => strip(u.f));
  }
  if (/^WITH d AS/.test(s.trim())) {
    const words = likes(args);
    return FOLDERS.filter((f) => matches(f.name, words));
  }
  if (/FROM files f JOIN subjects s/.test(s) && /f\.file_type = 'md' OR f\.parse_status = 'quality'/.test(s)) {
    const words = likes(args);
    return FILES.filter((f) => f.type === "md" && matches(f.filename, words))
      .sort((a, b) => b.seen - a.seen)
      .slice(0, 8)
      .map(strip);
  }
  return [];
}

const w = window as unknown as Record<string, unknown>;
const calls: string[] = [];
w.__calls = calls;

let callbackId = 1;
async function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  calls.push(cmd);
  switch (cmd) {
    case "get_db_url":
      return "sqlite:.oculus/oculus.db";
    case "get_data_dir":
      return "/data";
    case "plugin:sql|load":
      return "sqlite:oculus.db";
    case "plugin:sql|select":
      return select(String(args.query), (args.values as unknown[]) ?? []);
    case "plugin:sql|execute": {
      const sql = String(args.query);
      const values = (args.values as unknown[]) ?? [];
      if (/INSERT INTO settings/.test(sql)) settings[String(values[0])] = String(values[1]);
      return [1, 0];
    }
    case "plugin:event|listen":
      return callbackId++;
    case "harness_skills":
      return SKILLS.map((name) => ({
        name,
        description: `The ${name} skill`,
        path: `/skills/${name}/SKILL.md`,
        source: "oculus",
        userInvocable: true,
      }));
    case "harness_claude_models":
      return [
        {
          value: "claude-sonnet-5-5",
          resolvedModel: "claude-sonnet-5-5",
          displayName: "Sonnet 5.5",
          description: "Sonnet 5.5",
          supportedEffortLevels: ["low", "medium", "high"],
        },
      ];
    case "harness_capabilities":
      return ["claude", "codex", "opencode", "antigravity"].map((provider) => ({
        provider,
        questions: true,
        interrupt: true,
        rewind: "native",
        sharedProcess: false,
        activeSteering: true,
        steerByRestart: false,
        modelSwitchInSession: true,
        providerHandoff: true,
        approvals: true,
        autoReview: false,
        sessionGrants: true,
        modeSwitchInSession: true,
      }));
    case "harness_sign_in_status":
      return { provider: args.provider, signedIn: true, account: "test", error: null };
    case "harness_health":
      return [];
    case "harness_attach_image":
      // Rust names the file; the spec keeps the name it was attached by.
      return `./attachments/${String(args.name).replace(/[^A-Za-z0-9._-]/g, "_")}`;
    case "dictation_status":
      return { available: false };
    case "harness_thread_attachments":
    case "harness_attachments_exist":
    case "harness_updates":
    case "harness_codex_models":
    case "harness_antigravity_models":
    case "harness_opencode_models":
    case "harness_opencode_models_if_running":
      return [];
    default:
      return null;
  }
}

w.__TAURI_INTERNALS__ = {
  invoke,
  transformCallback: (cb: unknown) => {
    const id = callbackId++;
    w[`_${id}`] = cb;
    return id;
  },
  unregisterCallback: () => {},
  convertFileSrc: (p: string) => p,
  metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
};
w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
w.__TAURI_OS_PLUGIN_INTERNALS__ = { platform: "macos", os_type: "macos", family: "unix", arch: "aarch64", version: "26.0", eol: "\n", exe_extension: "" };
