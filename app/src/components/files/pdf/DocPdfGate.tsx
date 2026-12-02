import { useEffect, useRef, useState, type ReactNode } from "react";
import { fileView } from "@/lib/files/fileView";
import { useLibreOfficeStore } from "@/lib/office/libreOffice";
import { LibreOfficeCard } from "./LibreOfficeCard";
import { PdfConverting, PdfNotice } from "./PdfNotice";
import { PdfEndToolbar } from "./toolbarEnd";

type Gate =
  | { state: "checking" | "converting" }
  | { state: "ready"; pdf: string }
  | { state: "failed"; error: string };

/**
 * An Office file is shown as the PDF LibreOffice makes of it: `file_view`
 * names it (beside a library file, in a cache folder for an agent's)
 * and converts first when it is missing, or joins the parse already
 * converting it. `children` draws the PDF at the path Rust names; a failure
 * says why, with Convert again. With no LibreOffice the card offers it
 * (`LibreOfficeCard`), and the file converts by itself once one is found.
 */
export function DocPdfGate({ path, children }: { path: string; children: (pdf: string) => ReactNode }) {
  const [gate, setGate] = useState<Gate>({ state: "checking" });
  const [attempt, setAttempt] = useState(0);
  const found = useLibreOfficeStore((s) => s.status?.found === true);
  const needs = gate.state === "failed" && gate.error === "no-libreoffice";

  useEffect(() => {
    let live = true;
    setGate({ state: "checking" });
    fileView(path, () => live && setGate({ state: "converting" })).then(
      ({ face }) => {
        if (!live) return;
        if (face.type === "pdf") setGate({ state: "ready", pdf: face.path });
        else setGate({ state: "failed", error: "There is no PDF of this file to show." });
      },
      (e) => live && setGate({ state: "failed", error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [path, attempt]);

  // Once per arrival, so a file Rust still can't convert doesn't loop.
  const retried = useRef(false);
  useEffect(() => {
    if (!found) retried.current = false;
    else if (needs && !retried.current) {
      retried.current = true;
      setAttempt((n) => n + 1);
    }
  }, [found, needs]);

  if (gate.state === "ready") return <>{children(gate.pdf)}</>;
  return (
    <div className="flex h-full flex-1 flex-col">
      <PdfEndToolbar />
      <div className="relative min-h-0 flex-1">
        {gate.state === "converting" && <PdfConverting />}
        {needs && <LibreOfficeCard path={path} onConvert={() => setAttempt((n) => n + 1)} />}
        {gate.state === "failed" && !needs && (
          <PdfNotice error={gate.error} path={path} office converting onAction={() => setAttempt((n) => n + 1)} />
        )}
      </div>
    </div>
  );
}
