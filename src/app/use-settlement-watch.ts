import { useEffect, useRef } from "react";
import { now, STATUS, tradeId } from "../protocol";
import { ledger } from "../vault/ledger";
import { isOver, type Deal } from "../vault/model";

const CHECK_MS = 10_000;

// Somebody else can act on these without this browser: settle an expired trade,
// accept an offer, or accept a bid.
function canChange(deal: Deal, time: number) {
  if (isOver(deal)) return false;
  if (deal.status === STATUS.unknown) return deal.until > time;
  return (
    deal.terms.expiry <= time || deal.exits.some(({ until }) => until > time)
  );
}

// Check quietly, and report only a real change.
export function useSettlementWatch(
  deals: Deal[] | undefined,
  onChange: () => void,
) {
  const latest = useRef({ deals, onChange });
  useEffect(() => {
    latest.current = { deals, onChange };
  });
  useEffect(() => {
    const timer = setInterval(async () => {
      const due = (latest.current.deals ?? []).filter((deal) =>
        canChange(deal, now()),
      );
      const changed = await Promise.all(
        due.map(async (deal) => {
          const status = await ledger
            .status(tradeId(deal.terms))
            .catch(() => deal.status);
          return status !== deal.status;
        }),
      );
      if (changed.includes(true)) latest.current.onChange();
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, []);
}
