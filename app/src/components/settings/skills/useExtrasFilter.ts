import { useMemo, useState } from "react";

import { NO_FILTER, filterCount, type ExtrasFilter, type ExtrasOff, type Narrowing } from "@/lib/harness/extras";

/**
 * A tab's filter. On and Off are judged by the switches as they stood when
 * the filter was last set, so a row switched while it shows stays where it
 * is until the filter next changes.
 */
export function useExtrasFilter(off: ExtrasOff) {
  const [filter, setFilterState] = useState<ExtrasFilter>(NO_FILTER);
  const [basis, setBasis] = useState<ExtrasOff | null>(null);
  const setFilter = (next: ExtrasFilter) => {
    setFilterState(next);
    setBasis(next.status === "any" ? null : off);
  };
  const narrow = useMemo<Narrowing | undefined>(
    () => (filterCount(filter) === 0 ? undefined : { filter, off: basis ?? off }),
    [filter, basis, off],
  );
  return { filter, setFilter, narrow };
}
