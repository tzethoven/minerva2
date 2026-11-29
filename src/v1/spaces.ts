/**
 * v1's confinement helpers for files in a Space (v1 `src/spaces.ts`, from
 * `SpaceFileRefusal` down), copied unchanged so v1's Module routes
 * (`./modules.ts`, `./module-state.ts`) run here unchanged. Spike code
 * (`src/v2-api.ts`): a Module only needs a Space's name and directory.
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

export type { Space } from "../spaces.ts";
import type { Space } from "../spaces.ts";

export type SpaceFileRefusal = { error: string };

/** Whether an answer from one of the readers here is a refusal. */
export function isRefusal(result: unknown): result is SpaceFileRefusal {
  return typeof result === "object" && result !== null && "error" in result;
}

/** A requested path that resolved to a real location inside a Space. */
export interface ConfinedPath {
  /** The resolved absolute path — where the file really is, not how it was spelt. */
  path: string;
  /** Its segments relative to the resolved Space directory. */
  segments: string[];
}

/** A Space's boundary, resolved once, ready to judge any number of paths. */
export interface SpaceBoundary {
  /** The resolved Space directory. Everything inside is judged against this. */
  root: string;
  /**
   * The resolved location of `absolutePath`, when it really is inside this Space.
   *
   * `undefined` covers both refusals a walker treats identically: the path does
   * not resolve at all, or it resolves somewhere else. A caller that has to tell
   * the owner *which* — `confineToSpace` — says so itself.
   */
  inside(absolutePath: string): ConfinedPath | undefined;
}

/**
 * Resolve a Space's boundary once, for a walk over it.
 *
 * **This is the one implementation of "resolved, and inside this Space".**
 * `confineToSpace` is this plus a requested path and a sentence; `listModules` and
 * `listMemory` are this plus what they are looking for. Where a Space ends is
 * decided here and nowhere else, because two implementations that have to match is
 * the kind of drift nothing notices: both keep passing their own tests while one
 * of them stops being true. It has happened — docs/issues/0037 is the clean-up.
 *
 * **One resolve per walk**, which is why a walker gets a boundary rather than
 * calling `confineToSpace` per entry: `listMemory` walks four levels deep, and
 * re-resolving the Space directory for every file in it is work proportional to
 * the Space for an answer that cannot change during the walk. The root is resolved
 * here, at construction, and `inside` never touches it again.
 *
 * `undefined` when the Space directory itself does not resolve: a Space that is
 * not there has no inside, and a walker over it lists nothing.
 *
 * **The path is resolved, not prefix-matched.** Minerva has been caught by this
 * before: the escape route that mattered was a **symlink**, not a `..`, and a
 * check that compares strings before touching the filesystem passes every test
 * anyone thinks to write while still reading a file the Space does not own. The
 * Space is resolved too, so a spaces root reached through a symlink does not make
 * every path look like an escape.
 *
 * The Space directory itself is not inside it: every caller wants a file in the
 * Space, and "the Space" is not one.
 *
 * **`src/fence.ts` is a separate implementation on purpose, not an oversight.** It
 * answers a different question for a different audience: it resolves paths that do
 * *not* exist yet (a `write` names its target before there is one), it accepts the
 * root itself, it fences two roots rather than one (the Space for writes, the read
 * root for reads, docs/adr/0012), and it throws sentences at a Model instead of
 * returning `{ error }` to a browser. Merging the two would produce one function
 * with a mode flag and two audiences, which is worse than two functions that each
 * say what they are for — `src/fence.ts:22` argues it from its own side.
 */
export function spaceBoundary(space: Space): SpaceBoundary | undefined {
  let root: string;
  try {
    root = realpathSync(space.dir);
  } catch {
    return undefined;
  }
  return {
    root,
    inside(absolutePath: string): ConfinedPath | undefined {
      let real: string;
      try {
        real = realpathSync(absolutePath);
      } catch {
        return undefined;
      }
      const step = relative(root, real);
      if (step === "" || step.startsWith("..")) return undefined;
      return { path: real, segments: step.split(sep) };
    },
  };
}

/**
 * Resolve a path a request asked for against a Space, and refuse it if it lands
 * anywhere else.
 *
 * **One boundary check, however many callers**, and it is `spaceBoundary` above:
 * this is the entry point for a caller holding a path a *request* asked for, so
 * what it adds is the two refusals that only make sense for one — an empty path
 * and an absolute one — and the sentence the asker is shown. A reader added later
 * differs only in what it may see *within* a Space.
 *
 * The Space directory itself is refused, because `spaceBoundary` does not count it
 * as inside: every caller wants a file in it, and "the Space" is not one.
 */
export function confineToSpace(
  space: Space,
  requestedPath: string,
): ConfinedPath | SpaceFileRefusal {
  if (typeof requestedPath !== "string" || requestedPath === "") return { error: "No path asked for" };
  if (isAbsolute(requestedPath)) return { error: "A path must be relative to the Space" };

  const boundary = spaceBoundary(space);
  if (!boundary) return { error: `No such file in this Space: ${requestedPath}` };

  const target = join(space.dir, requestedPath);
  const confined = boundary.inside(target);
  if (confined) return confined;

  // The boundary answers "inside or not"; which refusal to show is this caller's,
  // and the difference matters to the owner reading their own Memory. One extra
  // filesystem call, on the refusal path only: something that is there and not
  // inside is an escape, and something that is not there is missing — including a
  // symlink whose target is gone, which `existsSync` follows and reports absent.
  return existsSync(target)
    ? { error: `Outside this Space: ${requestedPath}` }
    : { error: `No such file in this Space: ${requestedPath}` };
}

/**
 * Read a confined path as text, or say why not.
 *
 * The checks are the same for every caller and each of them turns a shrug into a
 * sentence: a directory, a socket, something enormous, or a binary file that
 * would arrive as a screenful of replacement characters and read as a corrupt
 * Memory file rather than as a JPEG.
 *
 * `limit` is the caller's, because the cost is the caller's: whatever renders the
 * file decides how much of it is worth carrying.
 */
export function readTextFileInSpace(
  confined: ConfinedPath,
  requestedPath: string,
  limit: number,
): { text: string } | SpaceFileRefusal {
  let stats;
  try {
    stats = statSync(confined.path);
  } catch {
    return { error: `No such file in this Space: ${requestedPath}` };
  }
  if (!stats.isFile()) return { error: `Not a file: ${requestedPath}` };
  if (stats.size > limit) {
    return { error: `Too big to read (${stats.size} bytes, limit ${limit}): ${requestedPath}` };
  }

  let text: string;
  try {
    text = readFileSync(confined.path, "utf8");
  } catch {
    return { error: `Could not read: ${requestedPath}` };
  }
  if (text.includes("\u0000")) return { error: `Not a text file: ${requestedPath}` };
  return { text };
}
