/**
 * The fence, as an Execution Environment (docs/issues/0003, docs/adr/0003).
 *
 * The rule is v1's (v1 docs/adr/0012), and so is most of the reasoning, copied
 * from v1's `src/fence.ts`:
 *
 *  - **Writes stay in the Space.** An agent writing anywhere else is a bug in every
 *    case; there is no legitimate use to weigh against it.
 *  - **Reads stop at the read root** (`MINERVA_READ_ROOT`, default the Spaces
 *    root): deliberately looser than the Space — the door the cross-Space tier will
 *    come through — and deliberately not the whole filesystem.
 *  - **`.env` is refused by name**, for reading and writing, under every root and
 *    through symlinks.
 *
 * Two things are v2's own:
 *
 *  - **Minerva's Store is refused too.** `<space>/.minerva2/` holds the Harness's
 *    SQLite file (docs/adr/0002). It is inside the Space, so the plain rule would
 *    let a Model write into the database that holds its own Conversation.
 *  - **Where the check lives.** v1 put it in each tool's `operations`, the only
 *    place that saw the absolute path pi was about to open. In Pi Durable every
 *    tool reaches files only through the call's environment, and the coding tools
 *    resolve a path with `env.absolutePath` before they touch it — so the
 *    environment *is* that place, and fencing it once fences every tool that uses
 *    it, including ones not written yet. v1's reason for not using a wrapper still
 *    holds: the check is on the path the filesystem call gets, not on one the
 *    fence derived for itself.
 *
 * One thing v1 did that this does not: v1's `edit` read through the *write* fence.
 * An environment cannot tell `edit`'s read from `read`'s. Nothing is lost by it —
 * the read roots contain the write root, so `edit` can read nothing `read` cannot,
 * and its write is still refused.
 *
 * **`bash` is still outside the fence** (v1 docs/adr/0012): `exec` takes a program,
 * not a path, and is passed through. On the Host that is where it stays; a remote
 * Execution Environment that only has the Space is the first place it can be
 * inside (docs/adr/0003). It does run in the Space, always.
 *
 * A refusal is an `Err` with a `permission_denied` `FileError`, which the tools
 * turn into an error result: the Model reads the sentence and can act on it. Every
 * sentence says where it *may* go, not only that it may not.
 */

import type { Context } from "@earendil-works/chord/context";
import {
  err,
  type ExecutionEnv,
  FileError,
  type FileInfo,
  type Result,
} from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import type { EnvironmentFor } from "./seams.ts";
import type { Space } from "./spaces.ts";
import { BUNDLED_SKILLS_DIR } from "./skills.ts";
import { STORE_DIR } from "./store.ts";

function isSecret(path: string): boolean {
  const name = basename(path);
  return name === ".env" || name.startsWith(".env.");
}

/**
 * Resolve a path through symlinks as far as it actually exists.
 *
 * The escape route that matters is a **symlink**, not a `..`: a new file under a
 * symlinked directory lands where the symlink points, so the deepest existing
 * ancestor is resolved and the rest re-attached.
 */
function resolveThroughLinks(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail);
    } catch {
      const parent = dirname(head);
      if (parent === head) return resolve(path);
      tail.unshift(basename(head));
      head = parent;
    }
  }
}

function realRoot(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isInside(root: string, path: string): boolean {
  const step = relative(root, path);
  return step === "" || (!step.startsWith("..") && !isAbsolute(step));
}

/** Where one Space's Conversations may read and write. */
export interface Fence {
  readonly writeRoot: string;
  readonly readRoots: readonly string[];
  /** A refusal sentence, or `undefined` when `path` may be read. */
  refuseRead(path: string): string | undefined;
  /** A refusal sentence, or `undefined` when `path` may be written. */
  refuseWrite(path: string): string | undefined;
  /** Let this exact file be read: one the environment itself made, such as a command's spilled output. */
  allowRead(path: string): void;
}

export function fenceFor(space: Space, readRoot: string): Fence {
  const writeRoot = realRoot(space.dir);
  const store = join(writeRoot, STORE_DIR);
  // Listed rather than assumed nested: a read root pointed somewhere else must not
  // fence a Conversation out of its own Space.
  // And Minerva's own Skills (src/skills.ts), which the prompt tells the Model to `read`. Read
  // only: a Model editing Minerva's instructions for writing Modules is a Space deciding what
  // Minerva may do (v1 docs/adr/0009).
  const readRoots = [realRoot(readRoot), writeRoot, realRoot(BUNDLED_SKILLS_DIR)];
  const madeHere = new Set<string>();

  const common = (path: string, real: string): string | undefined => {
    if (isSecret(path) || isSecret(real)) {
      return `Refused: ${path} holds Minerva's provider credential, so it is never readable or writable from a Conversation.`;
    }
    if (isInside(store, real)) {
      return `Refused: ${path} is Minerva's own record of this Space's Conversations${where(path, real)}, not a file in the Space. Memory is every other file in ${writeRoot}.`;
    }
    return undefined;
  };

  return {
    writeRoot,
    readRoots,
    refuseRead(path) {
      const real = resolveThroughLinks(path);
      if (madeHere.has(real)) return undefined;
      const refused = common(path, real);
      if (refused) return refused;
      if (readRoots.some((root) => isInside(root, real))) return undefined;
      return `Refused: ${path} is outside what Minerva may read${where(path, real)}. Reading is limited to ${readRoots.join(" and ")}.`;
    },
    refuseWrite(path) {
      const real = resolveThroughLinks(path);
      const refused = common(path, real);
      if (refused) return refused;
      if (isInside(writeRoot, real)) return undefined;
      return `Refused: ${path} is outside this Space${where(path, real)}. A Conversation may only write inside its own Space, ${writeRoot}.`;
    },
    allowRead(path) {
      madeHere.add(resolveThroughLinks(path));
    },
  };
}

function where(path: string, real: string): string {
  return real === path ? "" : ` (it resolves to ${real})`;
}

const refusal = <T>(message: string, path: string): Result<T, FileError> =>
  err(new FileError("permission_denied", message, path));

/**
 * An Execution Environment that asks the fence before every file operation.
 *
 * Explicit delegation rather than a `Proxy`, so a method Pi Durable adds to
 * `FileSystem` later is a type error here rather than an unfenced pass-through.
 */
export class FencedEnv implements ExecutionEnv {
  readonly #inner: ExecutionEnv;
  readonly #fence: Fence;

  constructor(inner: ExecutionEnv, fence: Fence) {
    this.#inner = inner;
    this.#fence = fence;
  }

  get id() {
    return this.#inner.id;
  }
  get cwd() {
    return this.#inner.cwd;
  }
  set cwd(value: string) {
    this.#inner.cwd = value;
  }

  /**
   * The path the inner environment will actually open.
   *
   * Its own resolution, not `path.resolve`: the Node environment expands `~` and
   * `file://` itself, so a fence that resolved `~/secret` against the Space would
   * approve `<space>/~/secret` while the open went to the home directory. The
   * coding tools already pass an absolute path, so for them this is a no-op; it is
   * any other caller it protects.
   */
  async #abs(path: string, context: Context): Promise<string> {
    const resolved = await this.#inner.absolutePath(path, context);
    return resolved.ok ? resolved.value : resolve(this.#inner.cwd, path);
  }
  async #read(path: string, context: Context): Promise<string | undefined> {
    return this.#fence.refuseRead(await this.#abs(path, context));
  }
  async #write(path: string, context: Context): Promise<string | undefined> {
    return this.#fence.refuseWrite(await this.#abs(path, context));
  }

  // ── Paths: no file is touched, so nothing to fence ──────────────────────────
  absolutePath(path: string, context: Context) {
    return this.#inner.absolutePath(path, context);
  }
  joinPath(parts: string[], context: Context) {
    return this.#inner.joinPath(parts, context);
  }

  // ── Reads ───────────────────────────────────────────────────────────────────
  async readTextFile(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<string>(refused, path) : this.#inner.readTextFile(path, context);
  }
  async openTextLineReader(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<never>(refused, path) : this.#inner.openTextLineReader(path, context);
  }
  async readTextLines(path: string, options: { maxLines?: number } | undefined, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<string[]>(refused, path) : this.#inner.readTextLines(path, options, context);
  }
  async readBinaryFile(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<Uint8Array>(refused, path) : this.#inner.readBinaryFile(path, context);
  }
  async openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<never>(refused, path) : this.#inner.openBinaryReader(path, options, context);
  }
  async fileInfo(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<FileInfo>(refused, path) : this.#inner.fileInfo(path, context);
  }
  async listDir(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<FileInfo[]>(refused, path) : this.#inner.listDir(path, context);
  }
  async openDirReader(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<never>(refused, path) : this.#inner.openDirReader(path, context);
  }
  async canonicalPath(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<string>(refused, path) : this.#inner.canonicalPath(path, context);
  }
  async exists(path: string, context: Context) {
    const refused = await this.#read(path, context);
    return refused ? refusal<boolean>(refused, path) : this.#inner.exists(path, context);
  }
  async watch(...args: Parameters<ExecutionEnv["watch"]>) {
    const [targets, , context] = args;
    for (const target of targets) {
      const refused = await this.#read(target.path, context);
      if (refused) return refusal<never>(refused, target.path);
    }
    return this.#inner.watch(...args);
  }

  // ── Writes ──────────────────────────────────────────────────────────────────
  async writeFile(path: string, content: string | Uint8Array, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.writeFile(path, content, context);
  }
  async appendFile(path: string, content: string | Uint8Array, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.appendFile(path, content, context);
  }
  async truncateFile(path: string, size: number, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.truncateFile(path, size, context);
  }
  async flushFile(path: string, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.flushFile(path, context);
  }
  async renameFile(sourcePath: string, destinationPath: string, context: Context) {
    const refused = (await this.#write(sourcePath, context)) ?? (await this.#write(destinationPath, context));
    return refused ? refusal<void>(refused, sourcePath) : this.#inner.renameFile(sourcePath, destinationPath, context);
  }
  async createDir(path: string, options: { recursive?: boolean } | undefined, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.createDir(path, options, context);
  }
  async remove(path: string, options: { recursive?: boolean; force?: boolean } | undefined, context: Context) {
    const refused = await this.#write(path, context);
    return refused ? refusal<void>(refused, path) : this.#inner.remove(path, options, context);
  }

  // ── Temporary files: made by the environment, so readable back ──────────────
  async createTempDir(prefix: string | undefined, context: Context) {
    const made = await this.#inner.createTempDir(prefix, context);
    if (made.ok) this.#fence.allowRead(made.value);
    return made;
  }
  async createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context) {
    const made = await this.#inner.createTempFile(options, context);
    if (made.ok) this.#fence.allowRead(made.value);
    return made;
  }

  // ── The shell: outside the fence, inside the Space ──────────────────────────
  async exec(...args: Parameters<ExecutionEnv["exec"]>) {
    const [command, options, context] = args;
    const ran = await this.#inner.exec(command, { ...options, cwd: this.#fence.writeRoot }, context);
    // `bash` tells the Model where its full output went when it was too long to
    // keep; that file has to be readable, or the pointer is a dead end.
    if (ran.ok && ran.value.spillPath) this.#fence.allowRead(ran.value.spillPath);
    return ran;
  }

  cleanup(context: Context) {
    return this.#inner.cleanup(context);
  }
}

/**
 * The Execution Environment of docs/adr/0003: Pi Durable's Node environment, in the
 * Space, behind the fence.
 *
 * One fence per Space and per factory, shared by every tool call in it, because the
 * files a command spilled are allowed by name and the next call is the one that
 * reads them.
 */
export function fencedEnvironmentFor(readRoot: string): EnvironmentFor {
  const fences = new Map<string, Fence>();
  return (space) => {
    let fence = fences.get(space.dir);
    if (!fence) {
      fence = fenceFor(space, readRoot);
      fences.set(space.dir, fence);
    }
    const shared = fence;
    return () => new FencedEnv(new NodeExecutionEnv({ cwd: space.dir }), shared);
  };
}

/**
 * Make a tool say the fence's sentence when the fence is why it failed.
 *
 * Pi Durable's `edit` reports a refused file as `Could not edit file: … Error code:
 * permission_denied.` — the code survives, the sentence does not, and a Model told
 * only that cannot know where it *may* write. The fence's `FileError` rides along as
 * the error's `cause`, so it is found there and said. A tool that already put it in
 * its message is left alone.
 */
export function sayingRefusals<T extends { execute: (...args: any[]) => Promise<any> }>(tool: T): T {
  return {
    ...tool,
    execute: async (...args: Parameters<T["execute"]>) => {
      try {
        return await tool.execute(...args);
      } catch (error) {
        const refusal = fenceRefusal(error);
        if (!refusal || (error instanceof Error && error.message.includes(refusal))) throw error;
        throw new Error(`${error instanceof Error ? error.message : String(error)} ${refusal}`, { cause: error });
      }
    },
  };
}

function fenceRefusal(error: unknown): string | undefined {
  for (let at = error, depth = 0; at && depth < 5; at = (at as Error).cause, depth++) {
    if (at instanceof FileError && at.code === "permission_denied" && at.message.startsWith("Refused:")) return at.message;
  }
  return undefined;
}
