/**
 * What a Module is: discovery, its two servable files, and its two fingerprints.
 *
 * A Module is an interactive mini-app Minerva builds inside a single Space
 * (CONTEXT.md, docs/adr/0016): a directory under `modules/` at the top of the
 * Space, holding the file the shell mounts and, later, the state it keeps.
 *
 * What a Module *keeps* is `src/module-state.ts` — the four verbs behind
 * `state/`, which need nothing from here but the `Module` type and
 * `listModules`.
 *
 * ```
 * modules/workout/
 * ├── MODULE.md      ← optional; what Minerva reads, loaded as a skill
 * ├── module.js      ← mounted by the shell: mount(el, api), unmount()
 * ├── module.css     ← optional
 * └── state/         ← Module State: JSON documents the Module names
 * ```
 *
 * **Discovery is one rule: a directory under `modules/` containing `module.js`.**
 * Not pi's two rules for `.pi/skills/`, which the predecessor of this file
 * reimplemented because a Module *was* a skill. It is not one now — a Module is a
 * mini-app whose `MODULE.md` is only its Model-facing half — so the rule is the
 * thing the shell needs to mount, and a directory the shell cannot mount is not a
 * Module however much Markdown is in it.
 *
 * `modules/` is at the top of the Space and not in a dotfile directory, because
 * the owner is meant to see it when they `ls` (docs/adr/0016). That is also why
 * `src/memory.ts` lists what is in it: a Module's files are files in the Space.
 *
 * Nothing here executes anything. `module.js` is read as text and served as a
 * file; the browser is what runs it, at Minerva's origin, which is the trade ADR
 * 0016 makes and argues.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  confineToSpace,
  readTextFileInSpace,
  spaceBoundary,
  type Space,
  type SpaceFileRefusal,
} from "./spaces.ts";

/** Where a Space keeps its Modules, relative to the Space directory. */
export const MODULES_DIR = "modules";

/** The file that makes a directory a Module, and the only one the shell mounts. */
export const MODULE_ENTRY = "module.js";

/** A Module's optional stylesheet, adopted into its shadow root. */
export const MODULE_STYLES = "module.css";

/**
 * A Module's optional Model-facing half.
 *
 * Handed to pi's loader as a skill path by `moduleSkillPaths`, so what it says
 * reaches every Conversation in the Space (docs/adr/0016).
 */
export const MODULE_DOC = "MODULE.md";

/** The files a Module serves to the browser. Two names, not a path language. */
export const MODULE_ASSETS = [MODULE_ENTRY, MODULE_STYLES] as const;
export type ModuleAsset = (typeof MODULE_ASSETS)[number];

/**
 * The largest `module.js` or `module.css` Minerva will serve.
 *
 * A limit at all because a mini-app measured in megabytes is a different problem
 * — something has gone wrong with how Minerva is writing it — and the browser is
 * the worst place to find that out. Generous compared with what a Model writes by
 * hand.
 */
export const MODULE_ASSET_LIMIT = 512 * 1024;

export interface Module {
  /** How the Module is named in the sidebar. `MODULE.md`'s frontmatter `name`, else the directory name. */
  name: string;
  /** The directory name, which is this Module's identity within its Space. */
  id: string;
  /** Path relative to the Space directory, so nothing absolute reaches the browser. */
  path: string;
  /** Frontmatter `description`, when there is a `MODULE.md` with one. */
  description?: string;
  /** Set when the Module has a `module.css` for the shell to adopt. */
  styles?: true;
  /**
   * Set when the Module has a `MODULE.md`: its Model-facing half.
   *
   * Reported from the same walk the sidebar is drawn from, so `moduleSkillPaths`
   * is derived from this one list rather than asking the filesystem the same
   * question a second time — ADR 0016 requires it to be "the one list behind both
   * the sidebar and what the agent loads", and a second walk is how those two
   * lists come to disagree. It also matters that a path handed to pi *exists*: a
   * missing `additionalSkillPath` is an error diagnostic, not a shrug.
   */
  doc?: true;
  /**
   * A short hash of what the shell would mount: the content of `module.js` and
   * `module.css`.
   *
   * It goes on the asset URL as a query, which is what lets the remount at the end
   * of a Turn import the file Minerva just rewrote rather than the one the browser
   * already has in its module map (docs/adr/0018). **Content, not mtime or a path**
   * — the fingerprint that only listed names is exactly what made the old
   * `moduleFingerprint` blind to an edited file.
   */
  version: string;
}

/**
 * Read `name` and `description` out of a `MODULE.md`'s YAML frontmatter.
 *
 * Hand-parsed on purpose: two scalar keys from a fenced block at the top of a
 * file is not a reason to depend on a YAML parser, and a Module whose frontmatter
 * is malformed still has a directory name to be listed under. What pi makes of
 * the same file when it loads it as a skill is pi's business, and it is stricter
 * than this: no `description` and pi loads no skill at all, which `spaceResources`
 * logs (docs/adr/0018). This reads only the label the sidebar shows.
 */
function readFrontmatter(file: string): { name?: string; description?: string } {
  let head: string;
  try {
    // Frontmatter is at the top, and a Module's instructions can be long.
    head = readFileSync(file, "utf8").slice(0, 4096);
  } catch {
    return {};
  }
  if (!head.startsWith("---")) return {};
  const end = head.indexOf("\n---", 3);
  if (end < 0) return {};
  const fields: { name?: string; description?: string } = {};
  for (const line of head.slice(3, end).split("\n")) {
    const match = /^(name|description)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const value = match[2]!.trim().replace(/^["'](.*)["']$/, "$1");
    if (value) fields[match[1] as "name" | "description"] = value;
  }
  return fields;
}

/**
 * List a Space's Modules, by directory name.
 *
 * Reads the filesystem only: no agent, no session, and nothing is executed. A
 * Space with no `modules/` has no Modules, which is not an error — every Space
 * starts that way.
 *
 * **Entries are resolved, not prefix-matched.** The escape route that matters
 * inside a Space directory is a symlink rather than a `..`, and here it would be
 * worse than a bad listing: `module.js` is a file the browser is about to run at
 * Minerva's origin, so a symlinked one would be arbitrary JavaScript from
 * anywhere on the host, mounted under this Space's name. That check is
 * `spaceBoundary` in `src/spaces.ts` — the same one `confineToSpace` and
 * `listMemory` use — taken once for the whole walk. What is this function's own is
 * `isFileInside`: inside *and* a file, which is the one rule below.
 */
export function listModules(space: Space): Module[] {
  const root = join(space.dir, MODULES_DIR);
  if (!existsSync(root)) return [];

  // Resolved once for the walk, so a spaces root reached through a symlink does
  // not make every Module look like an escape, and a Space that is not there
  // lists nothing.
  const boundary = spaceBoundary(space);
  if (!boundary) return [];

  const isFileInside = (path: string): string | undefined => {
    const confined = boundary.inside(path);
    if (!confined) return undefined;
    try {
      return statSync(confined.path).isFile() ? confined.path : undefined;
    } catch {
      return undefined;
    }
  };

  let entries: string[];
  try {
    entries = readdirSync(root).sort();
  } catch {
    return [];
  }

  const modules: Module[] = [];
  for (const id of entries) {
    if (id.startsWith(".")) continue;
    const dir = boundary.inside(join(root, id));
    if (!dir) continue;
    try {
      if (!statSync(dir.path).isDirectory()) continue;
    } catch {
      continue;
    }

    // The one rule. Everything else in the directory is optional.
    const entry = isFileInside(join(dir.path, MODULE_ENTRY));
    if (!entry) continue;
    const styles = isFileInside(join(dir.path, MODULE_STYLES));
    const doc = isFileInside(join(dir.path, MODULE_DOC));

    const { name, description } = doc ? readFrontmatter(doc) : {};
    modules.push({
      name: name ?? id,
      id,
      path: join(MODULES_DIR, id),
      ...(description ? { description } : {}),
      ...(styles ? { styles: true as const } : {}),
      ...(doc ? { doc: true as const } : {}),
      version: versionOf(entry, styles),
    });
  }
  return modules;
}

/**
 * One of a Space's Modules, by id, or the sentence saying there is no such Module.
 *
 * Every Module-facing route starts here — state, an Errand, a fetch — because a
 * Module's identity is its directory and the id in a request is a string the shell
 * sent. Derived from `listModules` rather than from `existsSync`, so "a Module" means
 * the same thing here as it does in the sidebar: a directory with a `module.js`
 * really inside this Space. One copy of it, because three callers had grown two
 * (docs/issues/0037).
 */
export function moduleById(space: Space, moduleId: string): Module | SpaceFileRefusal {
  const module = listModules(space).find((candidate) => candidate.id === moduleId);
  return module ?? { error: `No such Module in this Space: ${moduleId}` };
}

/**
 * The `MODULE.md` files a Space hands to pi's resource loader.
 *
 * A Space is never trusted (docs/adr/0009), so pi loads nothing out of it and
 * these paths are the one exception, passed in explicitly. pi insists on the name
 * `SKILL.md` only when it is handed a **directory**; a direct `.md` file path is
 * loaded under its own name (`loadSkills` in pi's `core/skills.js`), which is what
 * makes `modules/workout/MODULE.md` a legal skill path. That is exactly the kind
 * of rule that changes under a version bump, so `test/trust.test.js` asserts it
 * against the real loader rather than trusting this comment.
 *
 * Derived from `listModules`, not from a second walk: the sidebar's Modules and
 * the Model's instructions have to be the same list or they will drift apart, and
 * the drift is silent in both directions.
 *
 * What pi then makes of each file is pi's business, and it is not a formality — a
 * `MODULE.md` with no `description` frontmatter loads as **no skill at all**. That
 * gap is logged where the loader is built (`spaceResources` in
 * `src/agent-session.ts`), because silently is the one way it must not fail.
 */
export function moduleSkillPaths(space: Space): string[] {
  return listModules(space)
    .filter((module) => module.doc)
    .map((module) => join(space.dir, module.path, MODULE_DOC));
}

/**
 * What of a Space's Modules reaches the Model, as one comparable string.
 *
 * Compared to answer one question — does this Conversation's session predate the
 * Modules on disk? — so a session is only rebuilt when the answer is yes
 * (docs/adr/0018). It covers exactly what pi puts in the system prompt: which
 * `MODULE.md` files exist, and the `name` and `description` in each.
 *
 * **Not the content of `module.js`.** No Model ever sees that file, so hashing it
 * in here would rebuild the Model's session every time a checkbox got bigger,
 * which is the churn docs/adr/0008 was written to avoid. The remount is the other
 * comparison's job, and `moduleFingerprint` is that one.
 *
 * A `MODULE.md` *body* edit is deliberately invisible here: the body is read on
 * demand by the Model when it uses the skill, so an edit is already live.
 */
export function moduleSkillFingerprint(modules: Module[]): string {
  return modules
    .filter((module) => module.doc)
    .map((module) => `${module.path}\u0000${module.name}\u0000${module.description ?? ""}`)
    .join("\u0001");
}

/**
 * What the shell has mounted, as one comparable string.
 *
 * The other half of docs/adr/0018: this one moves when a Module's *content* does,
 * because `version` is a hash of `module.js` and `module.css` — so it is what says
 * the open Module has to be remounted, and what says a Module appeared or went
 * away. `state/` is outside `versionOf`, so ticking an exercise moves neither
 * fingerprint.
 */
export function moduleFingerprint(modules: Module[]): string {
  return modules
    .map(
      (module) =>
        `${module.path}\u0000${module.name}\u0000${module.description ?? ""}\u0000${module.version}`,
    )
    .join("\u0001");
}

/**
 * A short hash of the files the shell mounts.
 *
 * Short because it is a cache-buster in a URL, not a checksum: it has to change
 * when the content does, and 48 bits of it is plenty for telling one edit from
 * the next in one browser session. A file that cannot be read hashes as absent,
 * so it changes again when the file comes back.
 */
function versionOf(entry: string, styles: string | undefined): string {
  const hash = createHash("sha256");
  for (const file of [entry, styles]) {
    if (!file) {
      hash.update("\u0000absent");
      continue;
    }
    try {
      hash.update(readFileSync(file));
    } catch {
      hash.update("\u0000unreadable");
    }
    hash.update("\u0001");
  }
  return hash.digest("hex").slice(0, 12);
}

/**
 * Read one of a Module's two servable files, or say why not.
 *
 * The Module is looked up in `listModules` — the same list the sidebar draws — and
 * the file name is one of two constants, so there is no path from the browser
 * being resolved against the filesystem at all. That is deliberate: what a
 * request is asking for here is code to run, and the narrowest possible request
 * is "which Module, which of its two files".
 *
 * The confinement and the text checks are still `src/spaces.ts`, because a
 * Module's directory can be inside the Space while `module.js` inside it is a
 * symlink pointing out of it.
 */
export function readModuleAsset(
  space: Space,
  moduleId: string,
  file: string,
): { text: string; module: Module } | SpaceFileRefusal {
  if (!MODULE_ASSETS.includes(file as ModuleAsset)) {
    return { error: `A Module serves ${MODULE_ASSETS.join(" and ")}, not ${file}` };
  }
  const module = listModules(space).find((candidate) => candidate.id === moduleId);
  if (!module) return { error: `No such Module in this Space: ${moduleId}` };
  if (file === MODULE_STYLES && !module.styles) {
    return { error: `${module.id} has no ${MODULE_STYLES}` };
  }

  const requested = join(module.path, file);
  const confined = confineToSpace(space, requested);
  if ("error" in confined) return confined;
  const result = readTextFileInSpace(confined, requested, MODULE_ASSET_LIMIT);
  if ("error" in result) return result;
  return { text: result.text, module };
}
