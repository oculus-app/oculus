import { useCallback, useEffect, useState } from "react";
import { Warning } from "@phosphor-icons/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { expiryDate, resultCertState, type ResultCertState } from "@/lib/pipeline/resultCert";

/**
 * A warning while MinerU's result CDN certificate is expired: results either
 * download through the exception the student turned on, or, with it off (the
 * default), are blocked until they turn it on or MinerU renews. Re-read on
 * every parse event: each download's handshake updates the state, so it goes
 * once MinerU renews.
 */
export function ResultCertWarning() {
  const [state, setState] = useState<ResultCertState | null>(null);

  const refresh = useCallback(() => {
    resultCertState()
      .then(setState)
      .catch((cause) => console.error("result certificate state failed", cause));
  }, []);

  useEffect(refresh, [refresh]);
  useTauriEvent("parse-status", refresh);

  if (state?.certificate !== "expired") return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="flex items-center gap-1 text-[11px] text-warning">
          <Warning size={13} weight="fill" />
          {state.bypassing ? "Expired certificate" : "Parse results blocked"}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {state.bypassing
          ? `MinerU's download server certificate expired ${expiryDate(state)}. Oculus is accepting it anyway for parse results, as you chose; everything else about it is still checked. Turn this off in Settings → Parsing.`
          : `MinerU's download server certificate expired ${expiryDate(state)}, so parse results can't download. Accept it in Settings → Parsing, or switch to local MinerU there.`}
      </TooltipContent>
    </Tooltip>
  );
}
