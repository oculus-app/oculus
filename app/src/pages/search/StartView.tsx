import { useNavigate } from "react-router-dom";
import { openBeside } from "@/lib/shell/tabRouters";
import { GOTO_PAGES } from "@/lib/search/gotoPages";
import { opensBeside, SEARCH_MODES, searchModeHref } from "@/lib/search/searchTab";
import type { Subject } from "@/lib/db";
import { useTabStore } from "@/stores/shell/tabStore";
import { GroupTitle, NavRow } from "./NavRow";
import { MODE_INFO, SOURCE_COUNT, TYPE_COUNT } from "./modes";
import { SubjectMeta } from "./SubjectDot";
import { useRecentRows } from "./useRecentRows";

/** The start page: the four modes as rows, then what was opened last. */
export function StartView({ subjects, current, ready }: { subjects: Subject[]; current: Subject[]; ready: boolean }) {
  const navigate = useNavigate();
  const addTab = useTabStore((s) => s.addTab);
  const shown = useRecentRows(subjects);

  const counts: Record<(typeof SEARCH_MODES)[number]["id"], string | undefined> = {
    types: `${TYPE_COUNT} types`,
    // Nothing until the subjects are read, never "0".
    subjects: ready ? `${current.length} this term` : undefined,
    goto: `${GOTO_PAGES.length} pages`,
    content: `${SOURCE_COUNT} sources`,
  };

  return (
    <>
      <GroupTitle id="search-modes">Search in</GroupTitle>
      <div role="group" aria-labelledby="search-modes">
        {SEARCH_MODES.map((m, i) => {
          const Glyph = MODE_INFO[m.id].icon;
          const href = searchModeHref(m.id);
          return (
            <NavRow
              key={m.id}
              mode
              index={i}
              href={href}
              lead={<Glyph size={16} />}
              title={m.label}
              sub={MODE_INFO[m.id].description}
              meta={counts[m.id]}
              onOpen={(newTab) => (newTab ? addTab(href) : navigate(href))}
            />
          );
        })}
      </div>
      {shown.length > 0 && (
        <>
          <GroupTitle id="search-recent">Recent</GroupTitle>
          <div role="group" aria-labelledby="search-recent">
            {shown.map((row, i) => (
              <NavRow
                key={row.key}
                index={SEARCH_MODES.length + i}
                href={row.path}
                lead={row.icon}
                title={row.title}
                meta={
                  row.code && <SubjectMeta code={row.code} detail={row.detail} />
                }
                onOpen={(newTab) => {
                  if (newTab) addTab(row.path);
                  else if (opensBeside(row.path)) openBeside(row.path);
                  else navigate(row.path);
                }}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
