/**
 * Memory: v1's `src/memory.ts`, copied unchanged but for its imports (docs/issues/0012), so
 * Memory is the same set of files in both, and a Module's `api.memory` reads it at v1's routes.
 *
 * v1's notes follow.
 *
 *
 * Memory is the durable files in a Space that carry what Minerva knows and what
 * has been decided (CONTEXT.md, docs/adr/0002). Minerva writes and revises them;
 * this file is how the owner gets to *read* them, which until now they could not
 * do without opening the directory on the host.
 *
 * That matters more than a file browser normally would. ADR 0005 accepts that any
 * Model may rewrite Memory, and ADR 0006 that neither an Edit nor a delete undoes
 * it. The owner's only defence against Memory being curated badly is being able
 * to see what it says — so the list is the safeguard, exactly as the Modules list
 * is (docs/issues/0019).
 *
 * **What counts as Memory: every text file in the Space, except under a
 * dot-directory and except `modules/`.** The line is drawn where the Space's own
 * layout already draws it: `.sessions/` holds Conversations, `.pi/` holds pi's own
 * plumbing, and neither is anything Minerva decided. Whatever else is in the Space
 * is there because Minerva or the owner put it there.
 *
 * `modules/` is the one exclusion that is not a dot-directory, and it is excluded
 * for the opposite reason to `.sessions/`: a Module is not hidden, it is a
 * destination of its own in the sidebar (docs/adr/0016). Its `module.js` is a
 * mini-app the owner opens, not something Minerva knows, and listing three files
 * per Module here would bury Memory under code — while making the section say
 * that a Module's source is what the Space remembers.
 *
 * **Attachments are listed but flagged.** `attachments/` holds what the *owner*
 * gave Minerva (docs/adr/0014), which is the one thing in a Space that Memory's
 * definition excludes — "written and revised by the assistant". Hiding them would
 * mean the owner cannot check that what they sent arrived, so they are labelled
 * instead, exactly as the Space Brief is.
 *
 * The Space Brief (`AGENTS.md`) is listed with them and flagged, because it is
 * its own term in CONTEXT.md — standing instructions rather than something
 * remembered — and it is the single file the owner most wants to check.
 *
 * **Read-only, and no route here changes anything.** Editing Memory by hand is a
 * separate and larger argument: these are the agent's working state, and a
 * concurrent hand-edit during a turn has no defined meaning.
 */

import { readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
/** v1 `src/attachments.ts`; the same directory as `ATTACHMENTS_DIR` in `src/v2-api.ts`. */
const ATTACHMENTS_DIR = "attachments";
import { MODULES_DIR } from "./modules.ts";
import {
  confineToSpace,
  readTextFileInSpace,
  spaceBoundary,
  type Space,
  type SpaceFileRefusal,
} from "./spaces.ts";

/** v1's `src/attachments.ts`. */
export function isAttachment(relativePath: string): boolean {
  return relativePath === ATTACHMENTS_DIR || relativePath.startsWith(`${ATTACHMENTS_DIR}/`) ||
    relativePath.startsWith(`${ATTACHMENTS_DIR}\\`);
}

/** One Memory file, as the sidebar needs it. */
export interface MemoryFile {
  /** Path relative to the Space directory, so nothing absolute reaches the browser. */
  path: string;
  /** Bytes on disk, so the owner can see a file is big before opening it. */
  bytes: number;
  /** Last modified, ISO 8601. What makes "which of these is current" answerable. */
  modified: string;
  /**
   * Set only on the Space Brief, so the sidebar can say what it is. A Space Brief
   * is not Memory (CONTEXT.md distinguishes them) but it is in the same directory
   * and it is the file most worth reading, so it is listed and labelled rather
   * than hidden or silently blended in.
   */
  brief?: true;
  /**
   * Set on an Attachment: a file the *owner* gave Minerva (CONTEXT.md,
   * docs/adr/0014). Not Memory — Memory is written and revised by Minerva — but
   * in the same directory, so it is listed and labelled rather than hidden, for
   * the same reason the Space Brief is.
   */
  attachment?: true;
}

/**
 * The largest Memory file Minerva will send to the browser.
 *
 * A limit at all because a Memory file measured in megabytes is a different
 * problem — something has gone wrong with how Minerva is writing it — and the
 * browser is the worst place to discover that.
 */
export const MEMORY_READ_LIMIT = 2 * 1024 * 1024;

/** How deep the walk goes. Nested Memory is allowed; unbounded recursion is not. */
const MAX_DEPTH = 4;

/**
 * List a Space's Memory files, shallowest first and alphabetical within a depth.
 *
 * Reads the filesystem only: no agent, no session, and nothing is opened. A Space
 * with no Memory yet returns an empty list, which is not an error — every Space
 * starts that way, and the interface says so rather than showing an empty area.
 *
 * Entries are resolved before they are accepted, by `spaceBoundary` — the one
 * implementation of where a Space ends, taken once for the whole walk — for the
 * reason it documents: the escape that matters in a Space directory is a
 * **symlink**, and a file listed here that really lives somewhere else on the host
 * would be shown to the owner as something this Space remembers.
 */
export function listMemory(space: Space): MemoryFile[] {
  const boundary = spaceBoundary(space);
  if (!boundary) return [];

  const files: MemoryFile[] = [];

  const walk = (dir: string, prefix: string, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      // The one exclusion, and the whole rule: a dot-directory is Minerva's
      // plumbing, not something it decided to remember. `.sessions/` and `.pi/`
      // are the two that exist today; the rule is written to cover the next one
      // without being edited.
      if (entry.name.startsWith(".")) continue;
      // A Module is a destination in its own right, not something the Space
      // remembers. Top level only: `notes/modules.md` is Memory.
      if (depth === 1 && entry.name === MODULES_DIR) continue;
      const full = join(dir, entry.name);
      const confined = boundary.inside(full);
      if (!confined) continue;
      const real = confined.path;
      const path = prefix ? `${prefix}${sep}${entry.name}` : entry.name;

      let stats;
      try {
        stats = statSync(real);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        walk(real, path, depth + 1);
        continue;
      }
      if (!stats.isFile()) continue;
      files.push({
        path,
        bytes: stats.size,
        modified: stats.mtime.toISOString(),
        ...(path === "AGENTS.md" ? { brief: true as const } : {}),
        ...(isAttachment(path) ? { attachment: true as const } : {}),
      });
    }
  };

  walk(space.dir, "", 1);

  // The Space Brief first, then by depth: a flat Space reads in its own order,
  // and a Space that grew directories does not bury its top-level files under
  // them.
  return files.sort((a, b) => {
    if (a.brief !== b.brief) return a.brief ? -1 : 1;
    const depth = a.path.split(sep).length - b.path.split(sep).length;
    return depth !== 0 ? depth : a.path.localeCompare(b.path);
  });
}

/**
 * Where to look instead, for the directories that are inside a Space but are not
 * Memory.
 *
 * The owner asking for `.sessions/abc.jsonl` is asking a reasonable question, and
 * "not allowed" on its own is an unhelpful answer to it: both of these are
 * readable in Minerva, just not here.
 */
const ELSEWHERE: Record<string, string> = {
  ".sessions": "a Conversation is read in the transcript",
  [MODULES_DIR]: "a Module opens from the sidebar",
};

/**
 * Read one Memory file, or say why not.
 *
 * The confinement and the text checks are `src/spaces.ts`. What is specific here
 * is that a dot-directory and `modules/` are refused outright: the owner's Memory
 * browser needs no exception to what the listing already excludes, and a refusal
 * that names where to look instead is more use than a file.
 *
 * Not restricted to files `listMemory` returned. The check is the rule, not a
 * membership test against a list that was built a moment ago — a file written
 * during the turn that just ended is readable without a refresh, and one deleted
 * meanwhile refuses because it is gone rather than because it is forbidden.
 *
 * One wrinkle worth knowing: a dot-path that does not
 * exist is refused as "no such file" rather than "not Memory", because the path is
 * resolved before its segments are judged. Resolving first is deliberate — judging
 * the spelling first is what lets a symlink through — so the reason is imprecise
 * only for a file that is not there either way.
 */
export function readMemoryFile(
  space: Space,
  requestedPath: string,
): { text: string } | SpaceFileRefusal {
  const confined = confineToSpace(space, requestedPath);
  if ("error" in confined) return confined;

  const first = confined.segments[0]!;
  if (first === MODULES_DIR || confined.segments.some((part) => part.startsWith("."))) {
    const instead = ELSEWHERE[first];
    return {
      error: instead
        ? `${first} is not Memory — ${instead} (${requestedPath})`
        : `${first} is not Memory: it is Minerva's own storage (${requestedPath})`,
    };
  }

  return readTextFileInSpace(confined, requestedPath, MEMORY_READ_LIMIT);
}
