import { markets } from "../src/markets";
import fs from "node:fs";
markets().then((x) => {
  console.log(
    Object.keys(x.series),
    x.series.BTC?.length,
    x.series.BTC?.at(-1),
    x.amm,
  );
  if (x.series.BTC?.length > 10)
    fs.writeFileSync("src/history.json", JSON.stringify(x));
});
