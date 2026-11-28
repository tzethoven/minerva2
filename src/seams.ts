/**
 * The three seams of docs/adr/0003, as types.
 *
 * Every one is a function of a Space, because a Space is the unit that moves: one
 * Store per Space (docs/adr/0002), one Execution Environment rooted in it, one set
 * of Space files. Today each has one real implementation and the Store has an
 * in-memory one for tests; later ones (Durable Object SQLite, a remote container,
 * a cloud volume) are new implementations of these types and nothing else.
 */

import type { Context } from "@earendil-works/chord/context";
import type { HarnessOptions, Storage } from "@earendil-works/pi-durable";

import type { Space } from "./spaces.ts";

/** Where a Space's Harness keeps what it has committed. */
export type StoreFor = (space: Space, context: Context) => Promise<Storage>;

/**
 * The Execution Environment a Space's tools act in.
 *
 * Returned as Pi Durable's `env` callback, which it calls for every tool call and
 * section render. The Space is the working directory always: a Conversation's own
 * `cwd` is never consulted, so nothing a Conversation stores can move it.
 */
export type EnvironmentFor = (space: Space) => NonNullable<HarnessOptions["env"]>;

/** The Space's own files — Memory, the Space Brief — as Minerva reads them. */
export interface SpaceFiles {
  /** A text file by path relative to the Space, or `undefined` when there is none. */
  readText(path: string): Promise<string | undefined>;
}

export type SpaceFilesFor = (space: Space) => SpaceFiles;
