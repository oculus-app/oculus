import type { ExportIo } from "./run";

/** `io` with `wrote` set by any write a run makes to Calendar, its mappings,
 *  its row or a note, so a run that changed nothing can stay quiet. */
export function trackWrites(io: ExportIo): ExportIo & { readonly wrote: boolean } {
  let wrote = false;
  const did = <T>(result: T): T => {
    wrote = true;
    return result;
  };
  return {
    ...io,
    get wrote() {
      return wrote;
    },
    createCalendar: (slot) => io.createCalendar(slot).then(did),
    insertCalendar: (input) => io.insertCalendar(input).then(did),
    apply: (identifier, batch) => io.apply(identifier, batch).then(did),
    updateCalendar: (id, patch) => io.updateCalendar(id, patch).then(did),
    deleteCalendar: (id) => io.deleteCalendar(id).then(did),
    writeMappings: (id, rows, deletes) =>
      io.writeMappings(id, rows, deletes).then((r) => (rows.length + deletes.length > 0 ? did(r) : r)),
    clearMappings: (id) => io.clearMappings(id).then(did),
    createNote: (input) => io.createNote(input).then(did),
    updateNote: (id, input, seen) => io.updateNote(id, input, seen).then((ok) => (ok ? did(ok) : ok)),
    deleteNote: (id, seen) => io.deleteNote(id, seen).then((ok) => (ok ? did(ok) : ok)),
  };
}
