/**
 * A Space, as far as v2 needs one yet: a name and the directory it is.
 *
 * Same shape on disk as v1 (docs/adr/0002), so a Space is found the way v1 finds
 * it: a directory directly under the Spaces root, named with one word.
 */

import { statSync } from "node:fs";
import { join, resolve } from "node:path";

export interface Space {
  readonly name: string;
  /** Absolute, resolved. */
  readonly dir: string;
}

const SPACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The Space called `name` under `spacesRoot`, or a sentence saying why not. */
export function spaceIn(spacesRoot: string, name: string): Space {
  if (!SPACE_NAME.test(name) || name === "." || name === "..") {
    throw new Error(`"${name}" is not a Space name: one word of letters, digits, ".", "_" or "-".`);
  }
  const dir = resolve(join(spacesRoot, name));
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    // reported below
  }
  if (!isDir) throw new Error(`There is no Space "${name}" under ${spacesRoot}.`);
  return { name, dir };
}
