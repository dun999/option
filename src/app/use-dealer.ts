import { useEffect, useState } from "react";
import { dealerStatus, type DealerStatus } from "../vault/dealer-client";

const ONLINE_CHECK_MS = 30_000;
// A dealer that is still starting should appear without a reload.
const OFFLINE_CHECK_MS = 5_000;

export function useDealer() {
  const [dealer, setDealer] = useState<DealerStatus>();
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const status = await dealerStatus();
      if (!active) return;
      setDealer(status);
      timer = setTimeout(refresh, status ? ONLINE_CHECK_MS : OFFLINE_CHECK_MS);
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  return dealer;
}
