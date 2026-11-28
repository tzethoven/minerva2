/**
 * Store implementations (docs/adr/0003).
 *
 * The real one is Pi Durable's Node SQLite at `<space>/.minerva2/harness.sqlite`
 * (docs/adr/0002): inside the Space, so copying the directory copies everything,
 * and under a dot-directory, so v1 lists none of it as Memory.
 */

import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { StoreFor } from "./seams.ts";

export const STORE_DIR = ".minerva2";
export const STORE_FILE = "harness.sqlite";

export function storePath(spaceDir: string): string {
  return join(spaceDir, STORE_DIR, STORE_FILE);
}

export const sqliteStoreFor: StoreFor = async (space) => {
  mkdirSync(join(space.dir, STORE_DIR), { recursive: true });
  return openNodeSqliteStorage(storePath(space.dir));
};

/**
 * One `MemoryStorage` per Space, for as long as the returned function lives.
 *
 * Kept per Space rather than shared, so a test that two Spaces cannot see each
 * other's Conversations is asking the same question it would ask of SQLite.
 */
export function memoryStoreFor(): StoreFor {
  const stores = new Map<string, Storage>();
  return async (space) => {
    let store = stores.get(space.dir);
    if (!store) {
      store = new MemoryStorage();
      stores.set(space.dir, store);
    }
    return store;
  };
}
