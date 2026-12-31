import { useEffect, useState } from "react";
import { dealerStatuses, type DealerStatus } from "../vault/dealer-client";

const ONLINE_CHECK_MS = 30_000;
// A dealer that is still starting should appear without a reload.
const OFFLINE_CHECK_MS = 5_000;

export function useDealers() {
  const [dealers, setDealers] = useState<DealerStatus[]>([]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const ready = (await dealerStatuses()).filter((dealer) => dealer.ready);
      if (!active) return;
      setDealers(ready);
      timer = setTimeout(
        refresh,
        ready.length ? ONLINE_CHECK_MS : OFFLINE_CHECK_MS,
      );
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  return dealers;
}
