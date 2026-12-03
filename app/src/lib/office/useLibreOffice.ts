import { useEffect } from "react";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { LIBREOFFICE_PROGRESS_EVENT, useLibreOfficeStore, type LibreOfficeEvent } from "./libreOffice";

/** For the viewer's card and the Settings row: asks the status once on
 *  mount (the store shares a call in flight) and hears the download's
 *  progress while mounted. */
export function useLibreOffice() {
  useTauriEvent<LibreOfficeEvent>(LIBREOFFICE_PROGRESS_EVENT, (e) =>
    useLibreOfficeStore.getState().progressed(e.payload),
  );
  useEffect(() => {
    void useLibreOfficeStore.getState().refresh();
  }, []);
  return useLibreOfficeStore();
}
