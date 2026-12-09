import { useCallback, useEffect, useState } from "react";
import { ArrowsClockwise, WarningCircle } from "@phosphor-icons/react";

import { DataFlowList } from "@/components/privacy/DataFlowList";
import { Section, StatRow } from "@/components/settings/shared/section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { getAbout, type About } from "@/lib/about/about";
import { ACADEMIC_INTEGRITY, NO_OCULUS_SERVER } from "@/lib/privacy/dataFlows";

/** Settings → About & Licenses: the version, Oculus's license, where data
 *  goes, and the third-party notices bundled beside the app. */
export default function SettingsAboutPage() {
  const [about, setAbout] = useState<About | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    getAbout()
      .then(setAbout)
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(load, [load]);

  return (
    <>
      <Section title="Version">
        <StatRow label="Oculus" value={about?.version ?? (error ? "—" : "…")} />
      </Section>

      {error && (
        <Alert variant="destructive" className="mt-4">
          <WarningCircle aria-hidden />
          <AlertTitle>Couldn't read the license texts</AlertTitle>
          <AlertDescription>
            <p data-selectable>{error}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={load}>
              <ArrowsClockwise aria-hidden />
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <Separator className="my-7" />

      <Section title="Where your data goes" description={NO_OCULUS_SERVER}>
        <DataFlowList />
        <p className="mt-4 text-xs/relaxed text-muted-foreground">{ACADEMIC_INTEGRITY}</p>
      </Section>

      <Separator className="my-7" />

      <Section title="License" description="Oculus is licensed under the Apache License 2.0.">
        <LicenseText label="Oculus license" text={about?.license} failed={error !== null} />
      </Section>

      <Separator className="my-7" />

      <Section
        title="Third-party notices"
        description="The fonts, programs and libraries bundled with Oculus, and their licenses. The same text ships beside the app as THIRD-PARTY-NOTICES.txt."
      >
        <LicenseText label="Third-party notices" text={about?.notices} failed={error !== null} />
      </Section>
    </>
  );
}

/** A license in its own scroller. Focusable so the keyboard can scroll it. */
function LicenseText({ label, text, failed }: { label: string; text?: string; failed: boolean }) {
  if (text === undefined) {
    if (failed) return <p className="text-xs text-muted-foreground">Not available.</p>;
    return <Skeleton className="h-64 w-full" aria-label={`Loading ${label.toLowerCase()}`} />;
  }
  return (
    <pre
      data-selectable
      tabIndex={0}
      aria-label={label}
      className="max-h-80 overflow-auto rounded-md border border-border-subtle bg-muted/40 p-3 font-mono text-xs/relaxed whitespace-pre-wrap text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {text}
    </pre>
  );
}
