/**
 * A Space, as far as v2 needs one yet: a name and the directory it is.
 *
 * Same shape on disk as v1 (docs/adr/0002), so a Space is found the way v1 finds
 * it: a directory directly under the Spaces root, named with one word.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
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

/** A Space as v1's sidebar lists it. */
export interface SpaceRow {
  name: string;
  hasBrief: boolean;
}

/**
 * Every Space under the root, by name.
 *
 * A dot-directory, a file, or a name that is not one word is not a Space — the
 * same rule as `spaceIn`, so anything listed can be opened.
 */
export function listSpaces(spacesRoot: string): SpaceRow[] {
  if (!existsSync(spacesRoot)) return [];
  return readdirSync(spacesRoot)
    .filter((name) => SPACE_NAME.test(name))
    .filter((name) => statSync(join(spacesRoot, name)).isDirectory())
    .sort()
    .map((name) => ({ name, hasBrief: existsSync(join(spacesRoot, name, "AGENTS.md")) }));
}

/** Why the list is empty, in a sentence the sidebar shows. */
export function explainEmpty(spacesRoot: string): string {
  if (!existsSync(spacesRoot)) return `spaces root ${spacesRoot} does not exist (MINERVA_SPACES_ROOT).`;
  return `spaces root ${spacesRoot} has no Space: a Space is a directory directly inside it, named with one word.`;
}
