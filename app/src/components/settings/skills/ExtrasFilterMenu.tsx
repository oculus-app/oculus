import { ToggleLeft, ToggleRight } from "@phosphor-icons/react";

import type { Provider } from "@/lib/harness";
import {
  NO_FILTER,
  filterCount,
  toggled,
  type ExtrasFilter,
  type LastChatFilter,
} from "@/lib/harness/extras";
import { providerLabel } from "@/lib/harness/registry";
import { ChipRow, ToggleChip } from "@/components/ui/filter/ChipRow";
import { FilterMenu, FilterReset, FilterSection } from "@/components/ui/filter/FilterMenu";
import { ProviderMark } from "@/components/icons/ProviderMark";
import { TRANSPORT_ICON, TRANSPORT_LABEL } from "./glyphs";
import { LAST_CHAT } from "./parts";

const TRANSPORTS = ["command", "remote"] as const;
const LAST_CHATS: readonly LastChatFilter[] = ["connected", "needs-sign-in", "failed", "off", "unused"];

/**
 * The Filter button of either tab: On or Off, and the agents that load a
 * row; with `servers`, also how a server runs and what its last chat said.
 * Each chip carries the glyph its rows draw. The tab holds the filter and
 * `passesFilter` gives it meaning.
 */
export function ExtrasFilterMenu({
  filter,
  onChange,
  agents,
  servers = false,
}: {
  filter: ExtrasFilter;
  onChange: (next: ExtrasFilter) => void;
  /** The agents to offer, in the order the rows draw their marks. */
  agents: readonly Provider[];
  servers?: boolean;
}) {
  const count = filterCount(filter);
  const status = (value: "on" | "off") => onChange({ ...filter, status: filter.status === value ? "any" : value });

  return (
    <FilterMenu count={count} align="start">
      <FilterSection title="Status">
        <ChipRow>
          <ToggleChip selected={filter.status === "on"} onClick={() => status("on")}>
            <ToggleRight size={14} weight="fill" />
            On
          </ToggleChip>
          <ToggleChip selected={filter.status === "off"} onClick={() => status("off")}>
            <ToggleLeft size={14} />
            Off
          </ToggleChip>
        </ChipRow>
      </FilterSection>

      {agents.length > 1 && (
        <FilterSection title="Agent">
          <ChipRow>
            {agents.map((agent) => (
              <ToggleChip
                key={agent}
                selected={filter.agents.includes(agent)}
                onClick={() => onChange({ ...filter, agents: toggled(filter.agents, agent) })}
              >
                <ProviderMark provider={agent} className="size-3.5" />
                {providerLabel(agent)}
              </ToggleChip>
            ))}
          </ChipRow>
        </FilterSection>
      )}

      {servers && (
        <>
          <FilterSection title="Runs as">
            <ChipRow>
              {TRANSPORTS.map((transport) => {
                const Glyph = TRANSPORT_ICON[transport];
                return (
                  <ToggleChip
                    key={transport}
                    selected={filter.transports.includes(transport)}
                    onClick={() => onChange({ ...filter, transports: toggled(filter.transports, transport) })}
                  >
                    <Glyph size={14} />
                    {TRANSPORT_LABEL[transport]}
                  </ToggleChip>
                );
              })}
            </ChipRow>
          </FilterSection>
          <FilterSection title="Last chat">
            <ChipRow>
              {LAST_CHATS.map((value) => {
                const { label, icon: Glyph } = LAST_CHAT[value];
                return (
                  <ToggleChip
                    key={value}
                    selected={filter.lastChat.includes(value)}
                    onClick={() => onChange({ ...filter, lastChat: toggled(filter.lastChat, value) })}
                  >
                    {Glyph && <Glyph size={14} />}
                    {label}
                  </ToggleChip>
                );
              })}
            </ChipRow>
          </FilterSection>
        </>
      )}

      <FilterReset label="Clear filters" disabled={count === 0} onReset={() => onChange(NO_FILTER)} />
    </FilterMenu>
  );
}
