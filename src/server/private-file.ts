import { randomUUID } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";

// Write beside the destination so an interrupted write leaves the previous
// checkpoint intact, even on the first run after a restart.
export function writePrivateJson(path: string, value: unknown) {
  const temporary = path + "." + randomUUID() + ".tmp";
  writeFileSync(temporary, JSON.stringify(value), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(temporary, path);
}
