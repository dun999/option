import { useEffect, useState } from "react";
import { dealerStatus, type DealerStatus } from "../vault/dealer-client";

const REFRESH_MS = 30_000;

export function useDealer() {
  const [dealer, setDealer] = useState<DealerStatus>();
  useEffect(() => {
    let active = true;
    async function refresh() {
      const status = await dealerStatus();
      if (active) setDealer(status);
    }
    void refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return dealer;
}
