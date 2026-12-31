// Count requests per minute, for each client and for everyone together. One
// visitor must not be able to use up the fee sponsor or the dealers.
export function createLimiter(
  { perClient, total }: { perClient: number; total: number },
  now: () => number,
) {
  let resetAt = 0;
  let all = 0;
  const clients = new Map<string, number>();
  return function allow(client?: string) {
    if (now() >= resetAt) {
      resetAt = now() + 60;
      all = 0;
      clients.clear();
    }
    if (client !== undefined) {
      const count = (clients.get(client) ?? 0) + 1;
      clients.set(client, count);
      if (count > perClient) return false;
    }
    return ++all <= total;
  };
}

// The address as the hosting proxy reports it. Visitors can forge any other
// header, so nothing is trusted unless the operator names one. The keeper and
// the dealers call from the same machine and send none.
export function clientAddress(req: Request) {
  const header = process.env.CLIENT_IP_HEADER;
  return (header && req.headers.get(header)) || undefined;
}
