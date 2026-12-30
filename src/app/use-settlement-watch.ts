import { useEffect, useRef } from "react";
import { now, tradeId } from "../protocol";
import type { Deal } from "../vault/model";
import { ledger } from "../vault/sync";

const CHECK_MS = 10_000;

// Either trader can settle, so an expired position can change without any
// action in this browser. Check quietly and report only a real change.
export function useSettlementWatch(
  deals: Deal[] | undefined,
  onSettled: () => void,
) {
  const latest = useRef({ deals, onSettled });
  useEffect(() => {
    latest.current = { deals, onSettled };
  });
  useEffect(() => {
    const timer = setInterval(async () => {
      const due = (latest.current.deals ?? []).filter(
        (deal) => deal.status === 1 && deal.terms.expiry <= now(),
      );
      const statuses = await Promise.all(
        due.map((deal) =>
          ledger.status(tradeId(deal.terms)).catch(() => undefined),
        ),
      );
      if (statuses.includes(2)) latest.current.onSettled();
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, []);
}
