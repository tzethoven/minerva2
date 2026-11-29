/**
 * Module State: the durable documents a Module keeps for itself.
 *
 * `state/<name>.json` inside the Module's own directory, one whole document per
 * write, last write wins (docs/adr/0016). Files rather than a store Minerva owns,
 * because the Model's `write` and `edit` are already fenced to the Space
 * (docs/adr/0012): "add a new workout template" from the chat needs no new tool
 * and no endpoint, and the owner can `cat` the result.
 *
 * **The name is a name, not a path.** One safe segment, `.json` added by Minerva
 * — so there is no path from a Module to anywhere but its own `state/`, and the
 * refusal a confused Model gets is a sentence rather than a traversal. The
 * confinement underneath is `confineToSpace` all the same, because the segment
 * being safe does not stop the *file* being a symlink pointing out of the Space.
 *
 * What a Module *is* — discovery, the one rule, the files the shell mounts — is
 * `src/modules.ts`. This file takes a `Module` from it and nothing else.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { moduleById, type Module } from "./modules.ts";
import {
  confineToSpace,
  readTextFileInSpace,
  type Space,
  type SpaceFileRefusal,
} from "./spaces.ts";

/** Where a Module keeps its Module State, inside its own directory. */
export const MODULE_STATE_DIR = "state";

/** The extension every state document has on disk. It is not part of its name. */
export const MODULE_STATE_EXT = ".json";

/**
 * The largest one state document may be.
 *
 * The cap is here so a runaway write is refused at the write, where the Module
 * can say so, rather than discovered as a document too big to parse on the next
 * mount. A document approaching it is a Module accreting a log, and a log the
 * owner wants to keep is Memory (docs/adr/0002) or a second document — so the
 * limit is roomy for JSON a Model writes and small enough to notice.
 */
export const MODULE_STATE_LIMIT = 256 * 1024;

/**
 * The one sentence an oversized document gets.
 *
 * Both caps refuse the same thing and the Module can act on neither differently:
 * one trips as the body arrives (`readBodyOrRefuse` in `src/server.ts`), the other
 * after it is parsed and re-serialised here. So the wording is written once, and
 * it says what to do instead — which is the part a Module displays
 * (docs/issues/0040).
 */
export function stateTooBig(name: string, bytes?: number): string {
  const size = bytes === undefined ? "" : `${bytes} bytes, `;
  return (
    `Too big to keep as state (${size}limit ${MODULE_STATE_LIMIT} bytes): ${name}. ` +
    `Split it, or ask Minerva to write it to Memory.`
  );
}

/**
 * A document name: one segment, no separators, no leading dot.
 *
 * Deliberately not `SAFE_NAME` in `src/spaces.ts`, which it nearly matches: that
 * one names a directory on the host and this one a document base name, and their
 * refusals say different things on purpose (docs/issues/0041).
 */
const STATE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** What a state read answers with: the parsed document, or that there is none. */
export interface ModuleStateDocument {
  name: string;
  /** Absent when the document has never been written. Not an error. */
  value?: unknown;
  /** False when there is no such document, so `undefined` and `null` stay different. */
  found: boolean;
}

/**
 * The document name a Module asked for, as a base name.
 *
 * A trailing `.json` is accepted and stripped, because the same document is a
 * file the owner sees as `today.json` and a name the Module reads as `today`, and
 * a Model that has just written the file will spell it either way. Everything
 * else about the name is refused rather than sanitised: a name that had to be
 * cleaned up is a name that meant something else.
 */
function stateName(name: unknown): { base: string } | SpaceFileRefusal {
  if (typeof name !== "string" || name.trim() === "") {
    return { error: "A state document needs a name" };
  }
  const asked = name.trim();
  const base = asked.toLowerCase().endsWith(MODULE_STATE_EXT)
    ? asked.slice(0, -MODULE_STATE_EXT.length)
    : asked;
  if (!STATE_NAME.test(base)) {
    return {
      error:
        `Not a state document name: ${asked}. ` +
        `A name is one word of letters, digits, \`.\`, \`_\` or \`-\` — ` +
        `a Module reaches only its own ${MODULE_STATE_DIR}/, so a name is not a path.`,
    };
  }
  return { base };
}

/**
 * Resolve a Module's `state/`, creating it when the caller is about to write.
 *
 * Created on first write and not before: a Module that only ever reads leaves no
 * empty directory in the Space, and `modules/workout/state/` appearing is a
 * signal the owner can read — this Module has kept something.
 */
function stateDir(
  space: Space,
  module: Module,
  create: boolean,
): { path: string; requested: string } | SpaceFileRefusal {
  const requested = join(module.path, MODULE_STATE_DIR);
  if (create && !existsSync(join(space.dir, requested))) {
    try {
      mkdirSync(join(space.dir, requested), { recursive: true });
    } catch {
      return { error: `Could not create ${requested}` };
    }
  }
  const confined = confineToSpace(space, requested);
  if ("error" in confined) return confined;
  try {
    if (!statSync(confined.path).isDirectory()) return { error: `Not a directory: ${requested}` };
  } catch {
    return { error: `No such directory in this Space: ${requested}` };
  }
  return { path: confined.path, requested };
}

/**
 * One document's file, checked to be this Module's own.
 *
 * The directory is confined and so is the file, separately: a `state/` inside the
 * Space can hold a `today.json` that is a symlink to somewhere else entirely, and
 * that is the case a check on the directory alone waves through. A symlink is
 * refused outright rather than followed even when it lands inside the Space,
 * because a state document is a file Minerva rewrites in place and following one
 * would write through it.
 */
function stateFile(
  space: Space,
  module: Module,
  name: string,
  create: boolean,
): { path: string; segments: string[]; requested: string; exists: boolean } | SpaceFileRefusal {
  const named = stateName(name);
  if ("error" in named) return named;
  const dir = stateDir(space, module, create);
  if ("error" in dir) return dir;

  const file = `${named.base}${MODULE_STATE_EXT}`;
  const requested = join(dir.requested, file);
  const path = join(dir.path, file);

  let link;
  try {
    link = lstatSync(path);
  } catch {
    return { path, segments: [], requested, exists: false };
  }
  if (link.isSymbolicLink()) {
    return { error: `Not a state document: ${requested} is a link` };
  }
  if (!link.isFile()) return { error: `Not a file: ${requested}` };

  // Resolved, not prefix-matched, even though the segment is safe and the link
  // case is already refused: where a Space ends is `confineToSpace`'s to decide,
  // and this is another caller of it rather than another answer.
  const confined = confineToSpace(space, requested);
  if ("error" in confined) return confined;
  return { path: confined.path, segments: confined.segments, requested, exists: true };
}

/**
 * The documents in a Module's `state/`, by name.
 *
 * `.json` files only, and only ones that really are files in this Space: anything
 * else in there is not a document this API can read, so listing it would promise a
 * read that refuses. A Module with no `state/` has no documents, which is how
 * every Module starts.
 */
export function listModuleState(space: Space, moduleId: string): { documents: string[] } | SpaceFileRefusal {
  const module = moduleById(space, moduleId);
  if ("error" in module) return module;
  if (!existsSync(join(space.dir, module.path, MODULE_STATE_DIR))) return { documents: [] };

  const dir = stateDir(space, module, false);
  if ("error" in dir) return dir;

  let entries: string[];
  try {
    entries = readdirSync(dir.path).sort();
  } catch {
    return { documents: [] };
  }

  const documents: string[] = [];
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith(MODULE_STATE_EXT)) continue;
    const base = entry.slice(0, -MODULE_STATE_EXT.length);
    if (!STATE_NAME.test(base)) continue;
    const resolved = stateFile(space, module, base, false);
    if ("error" in resolved || !resolved.exists) continue;
    documents.push(base);
  }
  return { documents };
}

/**
 * Read one document.
 *
 * A document that was never written is not an error — every Module's first mount
 * reads one — so it comes back as `found: false`. A document that is on disk and
 * is not JSON *is*: it is Minerva or the owner having written something the Module
 * cannot use, and the Module needs to be able to say which document and why.
 */
export function readModuleState(
  space: Space,
  moduleId: string,
  name: string,
): ModuleStateDocument | SpaceFileRefusal {
  const module = moduleById(space, moduleId);
  if ("error" in module) return module;
  const named = stateName(name);
  if ("error" in named) return named;
  if (!existsSync(join(space.dir, module.path, MODULE_STATE_DIR))) {
    return { name: named.base, found: false };
  }

  const file = stateFile(space, module, named.base, false);
  if ("error" in file) return file;
  if (!file.exists) return { name: named.base, found: false };

  const text = readTextFileInSpace(
    { path: file.path, segments: file.segments },
    file.requested,
    MODULE_STATE_LIMIT,
  );
  if ("error" in text) return text;
  try {
    return { name: named.base, value: JSON.parse(text.text), found: true };
  } catch (error) {
    return {
      error: `${file.requested} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Write one document, whole.
 *
 * The caller hands over the JSON text rather than a value, because the only
 * definition of "JSON-serialisable" that matters is the one the browser applied
 * when the Module called `write` — and it is parsed here anyway, so a body that is
 * not JSON is refused before it can become a document no read will accept.
 *
 * Stored pretty-printed with a trailing newline: these are files in the Space,
 * `cat` reads them, and Minerva edits them from a Conversation with `edit`, which
 * needs lines to aim at.
 */
export function writeModuleState(
  space: Space,
  moduleId: string,
  name: string,
  json: string,
): { name: string; bytes: number } | SpaceFileRefusal {
  const module = moduleById(space, moduleId);
  if ("error" in module) return module;
  const named = stateName(name);
  if ("error" in named) return named;

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    return {
      error: `A state document is JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const body = `${JSON.stringify(value, null, 2)}\n`;
  const bytes = Buffer.byteLength(body);
  if (bytes > MODULE_STATE_LIMIT) {
    return { error: stateTooBig(named.base, bytes) };
  }

  const file = stateFile(space, module, named.base, true);
  if ("error" in file) return file;
  try {
    writeFileSync(file.path, body, "utf8");
  } catch {
    return { error: `Could not write ${file.requested}` };
  }
  return { name: named.base, bytes };
}

/**
 * What a document looks like right now, as one comparable string.
 *
 * The one caller is an Errand (`src/errands.ts`, docs/adr/0019): it records this
 * when it starts and compares it again inside `result`, so a document the owner
 * moved during the seconds the Model was thinking refuses the write instead of
 * being silently erased.
 *
 * **The bytes on disk, not the parsed value.** A reformatted document that means
 * the same thing therefore reads as moved, which is a false refusal costing one
 * retry — where a hash that normalised the formatting would have to agree with
 * `writeModuleState`'s serialisation forever to avoid the other error, which
 * costs the owner's data. The direction to be wrong in is not symmetrical.
 *
 * An absent document has a fingerprint too, and a distinct one: "never written"
 * is a valid starting state for an Errand, and a document that *appears* while it
 * runs is a move like any other.
 */
export const MODULE_STATE_ABSENT = "absent";

export function moduleStateFingerprint(
  space: Space,
  moduleId: string,
  name: string,
): { name: string; fingerprint: string } | SpaceFileRefusal {
  const module = moduleById(space, moduleId);
  if ("error" in module) return module;
  const named = stateName(name);
  if ("error" in named) return named;
  if (!existsSync(join(space.dir, module.path, MODULE_STATE_DIR))) {
    return { name: named.base, fingerprint: MODULE_STATE_ABSENT };
  }

  const file = stateFile(space, module, named.base, false);
  if ("error" in file) return file;
  if (!file.exists) return { name: named.base, fingerprint: MODULE_STATE_ABSENT };
  try {
    return {
      name: named.base,
      fingerprint: createHash("sha256").update(readFileSync(file.path)).digest("hex"),
    };
  } catch {
    return { error: `Could not read ${file.requested}` };
  }
}

/**
 * Delete one document.
 *
 * Deleting one that is not there is not an error: a Module clearing state it never
 * wrote is doing the thing it meant to, and `deleted` says which happened.
 */
export function deleteModuleState(
  space: Space,
  moduleId: string,
  name: string,
): { name: string; deleted: boolean } | SpaceFileRefusal {
  const module = moduleById(space, moduleId);
  if ("error" in module) return module;
  const named = stateName(name);
  if ("error" in named) return named;
  if (!existsSync(join(space.dir, module.path, MODULE_STATE_DIR))) {
    return { name: named.base, deleted: false };
  }

  const file = stateFile(space, module, named.base, false);
  if ("error" in file) return file;
  if (!file.exists) return { name: named.base, deleted: false };
  try {
    rmSync(file.path);
  } catch {
    return { error: `Could not delete ${file.requested}` };
  }
  return { name: named.base, deleted: true };
}
