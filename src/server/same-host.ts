// Browsers send an Origin with every POST. Other sites must not be able to
// spend the sponsor's fees or the dealer's quotes. Local scripts send none.
export function sameHost(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  return (
    URL.canParse(origin) && new URL(origin).host === req.headers.get("host")
  );
}
