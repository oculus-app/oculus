import { SearchGlyph } from "@/components/search/SearchList";
import type { SearchItem, SearchSection } from "@/lib/search";
import { withSameDayTimes } from "@/lib/search/sameDay";
import { GroupTitle, NavRow } from "./NavRow";
import { SubjectMeta } from "./SubjectDot";

/** What typing shows: the palette's grouped results as rows. Every row's
 *  index runs on across the groups, so the arrows cross them. */
export function ResultsView({
  sections,
  onPick,
}: {
  sections: SearchSection[];
  onPick: (item: SearchItem, newTab: boolean) => void;
}) {
  let offset = 0;
  // Lectures of one day are told apart across every group, as Recent does.
  const detail = new Map(
    withSameDayTimes(sections.flatMap((s) => s.items).filter((i) => i.at)).map((i) => [i.key, i.detail]),
  );
  return (
    <>
      {sections.map((section, si) => {
        const start = offset;
        offset += section.items.length;
        return (
          <section key={section.heading} aria-labelledby={`search-g${si}`}>
            <GroupTitle id={`search-g${si}`} count={section.items.length}>
              {section.heading}
            </GroupTitle>
            {section.items.map((item, ii) => (
              <NavRow
                key={item.key}
                index={start + ii}
                lead={<SearchGlyph spec={item.icon} />}
                title={item.label}
                sub={
                  item.snippet && (
                    <span className="block truncate">
                      {item.snippet.map((part, pi) => (
                        <span key={pi} className={part.hit ? "font-semibold text-tag-indigo-text" : undefined}>
                          {part.text}
                        </span>
                      ))}
                    </span>
                  )
                }
                meta={item.code ? <SubjectMeta code={item.code} detail={detail.get(item.key) ?? item.detail} /> : item.meta}
                onOpen={(newTab) => onPick(item, newTab)}
              />
            ))}
          </section>
        );
      })}
    </>
  );
}
