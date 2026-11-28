/**
 * Space files on local disk (docs/adr/0003).
 *
 * Only what docs/issues/0001 reads — the Space Brief. A path is relative to the
 * Space and may not leave it; v1's fuller rule (`src/memory.ts` there) arrives
 * when Memory does.
 */

import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import type { SpaceFilesFor } from "./seams.ts";

export const localSpaceFiles: SpaceFilesFor = (space) => ({
  async readText(path) {
    const full = resolve(space.dir, path);
    const rel = relative(space.dir, full);
    if (isAbsolute(path) || rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`${path} is outside the Space ${space.name}.`);
    }
    try {
      return await readFile(full, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  },
});
