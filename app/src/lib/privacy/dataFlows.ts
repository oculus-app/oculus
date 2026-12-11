/**
 * Every place Oculus sends anything, for onboarding's acknowledgment and
 * Settings → About & Licenses (docs/onboarding.md). There is no Oculus server,
 * account or telemetry; everything here is the student's own university or a
 * service they choose. `README.md` ("Where your data goes") says the same and
 * changes with this list.
 */
export interface DataFlow {
  /** Who receives it. */
  service: string;
  /** The hosts, named so IT can recognise them. */
  hosts: string;
  /** What is sent. */
  what: string;
  /** When it is sent, and what turns it off. */
  when: string;
}

export const DATA_FLOWS: readonly DataFlow[] = [
  {
    service: "Your university",
    hosts: "Its Canvas, Ed Discussion, Echo360 and sign-in pages",
    what: "Your own session and requests for your subjects' pages, files, threads and recordings, paced and named Oculus.",
    when: "Each sync, and when you open something from them.",
  },
  {
    service: "MinerU cloud (in the PRC)",
    hosts: "mineru.net, cdn-mineru.openxlab.org.cn",
    what: "Every PDF, and each Office document as a PDF, to turn it into text. MinerU gives no guarantee that uploads or results are deleted.",
    when: "With the cloud parser and a MinerU token. Local MinerU keeps PDFs on this computer.",
  },
  {
    service: "Voyage AI",
    hosts: "api.voyageai.com",
    what: "Pictures of your PDFs' pages, and your search questions, to search them.",
    when: "Only with a Voyage key.",
  },
  {
    service: "Groq",
    hosts: "api.groq.com",
    what: "Lecture audio and dictation recordings to transcribe, and dictated text to tidy.",
    when: "Only with a Groq key, when Groq is the engine you pick.",
  },
  {
    service: "Your AI agent's provider",
    hosts: "Anthropic, OpenAI, Google, or the provider opencode uses",
    what: "Whatever the agent reads from your library to answer you. Classmates' names in Ed threads are replaced before they are saved.",
    when: "Each chat, under that provider's own terms.",
  },
  {
    service: "Calendar links you subscribe to",
    hosts: "The host of each .ics address you add (Google Calendar, Outlook, iCloud, …)",
    what: "A request for that calendar, which the address itself identifies. Nothing of yours is sent; Oculus only reads it.",
    when: "Only for links you add in Settings → Calendars, on each calendar sync and refresh.",
  },
  {
    service: "YouTube and Vimeo",
    hosts: "www.youtube.com, vimeo.com (oEmbed)",
    what: "The address of a video embedded in a course page, to show its title and thumbnail.",
    when: "When a page with such a video is shown.",
  },
  {
    service: "Skill updates",
    hosts: "codeload.github.com",
    what: "Requests for the repositories of agent skills already installed on this computer.",
    when: "Only when you check for or apply skill updates in Settings.",
  },
  {
    service: "Remote MCP server and plugin icons",
    hosts: "The host of each remote MCP server or plugin listed in Settings",
    what: "A request for that site's favicon. Nothing of yours is uploaded.",
    when: "Only when you open Settings → Skills and MCP with remote servers or plugins configured.",
  },
  {
    service: "Downloads and update checks",
    hosts: "npm, Homebrew, the agents' own sites, Hugging Face, GitHub, LibreOffice",
    what: "Requests for agent CLIs, models (Whisper, narration, S1-mini) and LibreOffice. Nothing of yours is uploaded.",
    when: "When you install, update or download one.",
  },
];

/** The one line that frames the list. */
export const NO_OCULUS_SERVER =
  "Oculus has no server, no account and no telemetry. Your library stays on this computer; it leaves only for the services below.";

/** What onboarding asks the student to accept, beside the list. */
export const ACADEMIC_INTEGRITY =
  "Use Oculus within your university's rules: its IT and acceptable-use policies, and its academic-integrity rules on AI. The agent helps you study; work you submit must be your own, and where your subject asks, say how you used AI.";

/** The terms Oculus comes under, as onboarding states them. */
export const TERMS =
  "Oculus is free software under the Apache License 2.0, provided as is, without warranty. Settings → About & Licenses has the full text and the third-party notices.";
