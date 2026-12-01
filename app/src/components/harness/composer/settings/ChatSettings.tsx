import { memo, useState } from "react";
import { ListChecks, SlidersHorizontal } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Subject } from "@/lib/db";
import { displayCode } from "@/lib/format/format";
import { MODE_LABEL, modeChoices, sourceLabel, TUTOR_LABEL, typesLabel, type Provider } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { ModeIcon, ModeNote, PermissionModeChoices } from "../PermissionModeControl";
import { SOURCE_ICON } from "../sources/sourceIcons";
import { SourcePicker } from "../sources/SourcePicker";
import { SourcesList } from "../sources/SourcesList";
import { useChatSources } from "../sources/useChatSources";
import { TUTOR_ICON, TutorModeChoices } from "../TutorModeChoices";
import { TutorTypesChoices } from "../TutorTypesChoices";
import { usePermissionMode } from "../usePermissionMode";
import { useTutorMode } from "../useTutorMode";
import { useTutorTypes } from "../useTutorTypes";
import { PageFrame } from "./PageFrame";
import type { SettingsPage } from "./pages";
import { PageHeader, SettingsRow } from "./SettingsRow";

type ChatPage = Exclude<SettingsPage, "model" | "usage">;

/**
 * The full composer's one settings button, beside the model picker: the
 * compact composer's menu (`PageFrame`, `SettingsRow`) holding what the chat
 * runs under. Its rows are the mode (Chat, Learn or Practice; `tutor`), the
 * study sources, the question types while tutoring, and the permission mode;
 * each opens its page in place. The button is the sliders in brand while
 * tutoring, with the mode's name unless the session chip above the box
 * already says it (`chip`).
 */
export const ChatSettings = memo(function ChatSettings({
  threadId,
  draftKey,
  provider,
  subjectId,
  subjects,
  unscoped,
  tutor,
  sources: sourced,
  chip,
}: {
  threadId: number | null;
  draftKey: string;
  provider: Provider;
  /** null is the general chat: the whole library. */
  subjectId: number | null;
  subjects: Subject[];
  /** A new chat with no subject or General chosen yet. */
  unscoped: boolean;
  /** The chat can tutor, so the mode has a row. */
  tutor: boolean;
  /** The chat names study sources, so they have a row. */
  sources: boolean;
  /** The session chip is showing, and names the mode. */
  chip: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<ChatPage>("root");
  /** The page the list was reached back from, so its row takes focus. */
  const [from, setFrom] = useState<SettingsPage | null>(null);
  const [moved, setMoved] = useState(false);
  /** The sources page shows its picker, which holds `query`. */
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [returned, setReturned] = useState(false);

  const mode = useTutorMode(threadId, draftKey);
  const types = useTutorTypes(threadId, draftKey);
  const chat = useChatSources(threadId, draftKey, subjectId);
  const permission = usePermissionMode(threadId, provider);
  const tutoring = tutor && mode.mode !== "chat";
  const general = subjectId == null;
  const code = subjects.find((s) => s.id === subjectId)?.code;
  const { sources } = chat;
  const setting = (!unscoped && sources?.setting) || "subject";
  const SourceIcon = SOURCE_ICON[setting];
  const ModeGlyph = TUTOR_ICON[mode.mode];

  const toList = () => {
    setAdding(false);
    setReturned(true);
    setQuery("");
  };
  const clear = () => {
    mode.clear();
    types.clear();
    chat.clear();
    permission.clear();
  };
  const go = (next: ChatPage) => {
    if (next === "root") setFrom(page);
    if (next === "sources") chat.refresh();
    clear();
    setMoved(true);
    setAdding(false);
    setReturned(false);
    setQuery("");
    setPage(next);
  };
  const back = () => go("root");
  const close = () => {
    setOpen(false);
    setPage("root");
    setFrom(null);
    setMoved(false);
    setAdding(false);
    setReturned(false);
    setQuery("");
    clear();
  };

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-chat-settings
              aria-label={tutoring ? `Chat settings, ${TUTOR_LABEL[mode.mode]}` : "Chat settings"}
              className={cn(
                "h-6 shrink-0 gap-1 px-1.5 text-xs font-normal",
                tutoring ? "text-brand hover:text-brand" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />
              {tutoring && !chip && TUTOR_LABEL[mode.mode]}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Chat settings</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="group/settings w-auto overflow-hidden p-0"
        // Each page focuses its own control (`PageFrame`).
        onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          if (page === "root") return;
          e.preventDefault();
          // Escape on the picker clears its search, then leaves it.
          if (page === "sources" && adding) {
            if (!query) toList();
            return;
          }
          back();
        }}
      >
        <PageFrame page={page} from={from} slide={moved} onBack={back}>
          {page === "root" ? (
            <div className="flex w-64 flex-col p-1">
              {tutor && (
                <SettingsRow
                  page="mode"
                  icon={<ModeGlyph className="size-3.5" aria-hidden />}
                  label="Mode"
                  value={TUTOR_LABEL[mode.mode]}
                  onOpen={go}
                />
              )}
              {sourced && (
              <SettingsRow
                page="sources"
                icon={<SourceIcon className="size-3.5" aria-hidden />}
                label="Sources"
                value={unscoped ? "Choose a subject first" : sources ? sourceLabel(sources, general) : null}
                disabled={unscoped}
                onOpen={go}
              />
              )}
              {tutoring && (
                <SettingsRow
                  page="types"
                  icon={<ListChecks className="size-3.5" aria-hidden />}
                  label="Question types"
                  value={typesLabel(types.types)}
                  onOpen={go}
                />
              )}
              <SettingsRow
                page="permission"
                icon={<ModeIcon mode={permission.mode} />}
                label="Permission mode"
                value={MODE_LABEL[permission.mode]}
                onOpen={go}
              />
            </div>
          ) : page === "mode" ? (
            <div className="w-72">
              <PageHeader title="Mode" onBack={back} />
              <TutorModeChoices tutor={mode} onPicked={close} />
            </div>
          ) : page === "types" ? (
            <div className="w-64">
              <PageHeader title="Question types" onBack={back} />
              <TutorTypesChoices chosen={types} />
            </div>
          ) : page === "permission" ? (
            <div className="w-72">
              <PageHeader
                title="Permission mode"
                onBack={back}
                trailing={<ModeNote note={modeChoices(permission.caps).note} />}
              />
              <PermissionModeChoices
                caps={permission.caps}
                mode={permission.mode}
                busy={permission.busy}
                refused={permission.refused}
                onPick={(next) => permission.pick(next, close)}
              />
            </div>
          ) : (
            <div className="w-72">
              {!adding && <PageHeader title="Sources" onBack={back} />}
              {chat.refused && (
                <div role="alert" className="border-b border-border-subtle px-3 py-2 text-[11px] leading-relaxed text-destructive">
                  {chat.refused}
                </div>
              )}
              {adding && sources ? (
                <SourcePicker
                  subjectId={subjectId}
                  items={sources.items}
                  query={query}
                  onQuery={setQuery}
                  onChange={(items) => chat.change({ ...sources, items })}
                  onBack={toList}
                />
              ) : (
                <SourcesList
                  sources={sources}
                  listed={chat.listed}
                  code={code ? displayCode(code) : null}
                  onChange={chat.change}
                  onAdd={() => setAdding(true)}
                  focusAdd={returned}
                />
              )}
            </div>
          )}
        </PageFrame>
      </PopoverContent>
    </Popover>
  );
});
