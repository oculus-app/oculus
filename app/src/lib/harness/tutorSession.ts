/**
 * A tutoring session as its replies tell it: the `~~~tutor-session` and
 * `~~~tutor-map` blocks, which of a chat's sessions is the current one, and
 * which map a reply draws. Pure; `foldTutor` (`tutorCards.ts`) reads it along
 * with the question cards. docs/harness.md, "The session and its lesson map".
 */
import { oneOf, readBlock } from "./tutorBlocks";

const STAGES = ["probe", "plan", "teach", "practice", "close", "ended"] as const;
export type SessionStage = (typeof STAGES)[number];

const MODES = ["learn", "practice"] as const;
export type SessionMode = (typeof MODES)[number];

const STATUSES = ["todo", "current", "passed", "told", "skipped"] as const;
export type NodeStatus = (typeof STATUSES)[number];

export interface MapNode {
  id: string;
  status: NodeStatus;
  label: string;
}

/** `nodes` are in teaching order; an edge's first node is needed before its
 *  second. */
export interface LessonMapData {
  nodes: MapNode[];
  edges: [string, string][];
}

/** One `tutor-session` block. Null is a field it leaves unsaid. */
export interface SessionBlock {
  stage: SessionStage;
  mode: SessionMode | null;
  goal: string | null;
  step: string | null;
  problem: number | null;
  hints: number | null;
  target: string | null;
  /** The body's lines; weak spots in the block that ends a session. */
  notes: string[];
}

export const COUNTED = ["correct", "partly", "incorrect", "unknown", "shown"] as const;
export type CountedVerdict = (typeof COUNTED)[number];
export type ResultCounts = Record<CountedVerdict, number>;

export const noCounts = (): ResultCounts => ({ correct: 0, partly: 0, incorrect: 0, unknown: 0, shown: 0 });

/** The chat's latest session. Null is what its latest block leaves unsaid. */
export interface TutorSession {
  stage: SessionStage | null;
  mode: SessionMode | null;
  goal: string | null;
  /** The id of the map node being taught. */
  step: string | null;
  problem: number | null;
  /** The highest hint level given on the problem, 0 to 5. */
  hints: number | null;
  /** What an ended practice problem tested; never while one is open. */
  target: string | null;
  /** Once the session has ended. */
  weak: string[];
  /** The latest map, with `step` as its current node. */
  map: LessonMapData | null;
  /** Check and practice questions, each by its latest verdict. */
  counts: ResultCounts;
}

/** A field's text, null where it says `none` or nothing. */
const said = (value: string | undefined) => (!value || value.toLowerCase() === "none" ? null : value);

export function parseSession(source: string): SessionBlock | null {
  const { fields, body } = readBlock(source);
  const stage = oneOf(STAGES, fields.stage);
  if (!stage) return null;
  const problem = fields.problem ?? "";
  const hints = fields.hints ?? "";
  return {
    stage,
    mode: oneOf(MODES, fields.mode) ?? null,
    goal: said(fields.goal),
    step: said(fields.step),
    problem: /^[1-9]\d{0,2}$/.test(problem) ? Number(problem) : null,
    hints: /^[0-5]$/.test(hints) ? Number(hints) : null,
    target: said(fields.target),
    notes: body
      .split("\n")
      .map((line) => line.trim().replace(/^[-*][ \t]+/, ""))
      .filter((line) => said(line)),
  };
}

const NODE = /^([A-Za-z][\w-]*)[ \t]+\[[ \t]*([A-Za-z]+)[ \t]*\][ \t]+(.+)$/;
const EDGE = /^([A-Za-z][\w-]*)[ \t]*-->[ \t]*([A-Za-z][\w-]*)$/;

/** A whole map, or null where any line cannot be read, an id is used twice or
 *  an edge names no node. */
export function parseMap(source: string): LessonMapData | null {
  const nodes: MapNode[] = [];
  const edges: [string, string][] = [];
  for (const raw of readBlock(source).body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const edge = EDGE.exec(line);
    if (edge) {
      edges.push([edge[1], edge[2]]);
      continue;
    }
    const node = NODE.exec(line);
    const status = oneOf(STATUSES, node?.[2]);
    if (!node || !status || nodes.some((n) => n.id === node[1])) return null;
    nodes.push({ id: node[1], status, label: node[3].trim() });
  }
  const known = new Set(nodes.map((n) => n.id));
  return nodes.length && edges.every(([a, b]) => known.has(a) && known.has(b)) ? { nodes, edges } : null;
}

/** What a map draws apart from its statuses: its steps in order, and links. */
const shape = ({ nodes, edges }: LessonMapData) =>
  JSON.stringify([nodes.map((n) => [n.id, n.label]), edges.map(([a, b]) => `${a} ${b}`).sort()]);

/** `step` wins over a `current` mark on another node. */
function atStep(map: LessonMapData, step: string | null): LessonMapData {
  const marked = (n: MapNode) => n.status === "current" && n.id !== step;
  if (!map.nodes.some((n) => n.id === step) || !map.nodes.some(marked)) return map;
  const nodes = map.nodes.map((n): MapNode =>
    n.id === step ? { ...n, status: "current" } : marked(n) ? { ...n, status: "todo" } : n,
  );
  return { ...map, nodes };
}

/** A reply's session blocks, in order, and where it sits in the thread. */
export interface SessionReply {
  /** Its place among the rows. */
  at: number;
  run: number | null;
  sessions: { key: string; block: SessionBlock }[];
  maps: { key: string; map: LessonMapData }[];
}

/** An ended session's summary card: the block that draws it, and the rows
 *  (`start` up to `end`) whose results it counts. */
export interface EndedSession {
  key: string;
  start: number;
  end: number;
  session: Omit<TutorSession, "counts">;
}

interface Running {
  /** The first row of this session; its results are counted from here. */
  start: number;
  latest: SessionBlock | null;
  mode: SessionMode | null;
  /** The run that ended it. */
  endedBy: string | null;
  map: LessonMapData | null;
  /** The map block this session draws last. */
  drawn: { key: string; run: string } | null;
  /** The run of its latest session block. */
  run: number | null;
  /** The block that ends it, which draws its summary. */
  card: { key: string; reply: string } | null;
}

const begin = (start: number): Running => ({
  start,
  latest: null,
  mode: null,
  endedBy: null,
  map: null,
  drawn: null,
  run: null,
  card: null,
});

/** What a session's blocks say of it, all but its counts. */
function told({ latest, map }: Running): Omit<TutorSession, "counts"> {
  const stage = latest?.stage ?? null;
  const step = latest?.step ?? null;
  return {
    stage,
    mode: latest?.mode ?? null,
    goal: latest?.goal ?? null,
    step,
    problem: latest?.problem ?? null,
    hints: latest?.hints ?? null,
    target: latest?.target ?? null,
    weak: stage === "ended" ? latest!.notes : [],
    map: map && atStep(map, step),
  };
}

/**
 * Follows a thread's replies in order. A new session starts at a session block
 * of the other mode, or, once one has ended, at a later reply's first session
 * block that is not `ended`.
 */
export function followSession() {
  const all: Running[] = [];
  let session: Running | null = null;
  const open = (start: number) => {
    all.push((session = begin(start)));
    return session;
  };
  /** The map blocks that draw, by key. */
  const maps = new Map<string, LessonMapData>();

  return {
    maps,
    read({ at, run, sessions, maps: written }: SessionReply): void {
      if (!sessions.length && !written.length) return;
      const reply = run == null ? `row ${at}` : `run ${run}`;
      let now = session ?? open(0);
      for (const { key, block } of sessions) {
        const over = now.endedBy != null && now.endedBy !== reply && block.stage !== "ended";
        const switched = !!block.mode && !!now.mode && block.mode !== now.mode;
        if (over || switched) now = open(at);
        now.latest = block;
        now.run = run;
        now.mode = block.mode ?? now.mode;
        if (block.stage === "ended") {
          now.endedBy ??= reply;
          // The first reply to end it draws the card, at its last such block.
          if (!now.card || now.card.reply === reply) now.card = { key, reply };
        } else {
          now.endedBy = null;
          now.card = null;
        }
      }
      for (const { key, map } of written) {
        const changed = !now.map || shape(now.map) !== shape(map);
        // A reply written twice, or redrawn within a run, keeps one drawing.
        const redrawn = now.drawn?.run === reply;
        if (redrawn) maps.delete(now.drawn!.key);
        if (changed || redrawn) {
          maps.set(key, map);
          now.drawn = { key, run: reply };
        }
        now.map = map;
      }
    },
    /** The latest session, null where no block has told one. `start` is the
     *  first row it counts, `run` its latest session block's, and `drawn` and
     *  `card` the keys of its newest map and of its summary card. */
    latest() {
      if (!session) return null;
      const { start, run, drawn, card } = session;
      return { start, run, drawn: drawn?.key ?? null, card: card?.key ?? null, session: told(session) };
    },
    /** Each ended session's summary card, oldest first. */
    ended(): EndedSession[] {
      return all.flatMap((s, i) =>
        s.card ? [{ key: s.card.key, start: s.start, end: all[i + 1]?.start ?? Infinity, session: told(s) }] : [],
      );
    },
  };
}

const entities: Record<string, string> = { "#": "#35;", '"': "#quot;", "<": "#lt;", ">": "#gt;", "&": "#amp;", "`": "#96;", $: "#36;" };

/** Words a node's box shows for its status, so shade is never the only mark. */
export const STATUS_MARK: Record<NodeStatus, string> = {
  todo: "To do",
  current: "Current",
  passed: "Passed",
  told: "Told",
  skipped: "Skipped",
};

/** The map as a mermaid flowchart. Node ids are the app's own, and a label is
 *  text only: nothing in it reaches mermaid's grammar, markdown or maths. */
export function lessonMapSource({ nodes, edges }: LessonMapData): string {
  const ids = new Map(nodes.map((n, i) => [n.id, `s${i}`]));
  const label = (text: string) => text.replace(/[#"<>&`$]/g, (c) => entities[c]);
  return [
    "flowchart TD",
    ...nodes.map((n) => `${ids.get(n.id)}["${label(n.label)}<br/>${STATUS_MARK[n.status]}"]:::lesson-${n.status}`),
    ...edges.map(([a, b]) => `${ids.get(a)} --> ${ids.get(b)}`),
  ].join("\n");
}
