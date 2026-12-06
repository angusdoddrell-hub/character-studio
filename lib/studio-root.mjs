import path from "node:path";
import { existsSync } from "node:fs";

const cwd = process.cwd();
const parent = path.resolve(cwd, "../..");
export const studioRoot =
  path.basename(cwd) === "standalone" &&
  path.basename(path.dirname(cwd)) === ".next" &&
  existsSync(path.join(parent, "worker", "index.mjs"))
    ? parent
    : cwd;
