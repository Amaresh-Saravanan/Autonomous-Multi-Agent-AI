// Copies MapLibre's worker files from node_modules into public/ before dev
// and build, so the worker the map loads always matches the installed
// library (a stale copy kept an old, vulnerable version in production).
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "node_modules", "maplibre-gl", "dist");
for (const name of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) {
  copyFileSync(join(dist, name), join(root, "public", name));
}
