/**
 * A test composition root for Minerva 2's server, on a scripted Model.
 *
 *   SPACES_ROOT, STEPS (JSON Step[]), TPS
 *
 * Listens on an ephemeral loopback port and prints `{"event":"listening","port"}`.
 * The Store is SQLite, as in production: what the server reads back after a
 * Turn is what a restarted one would read.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";

import { fencedEnvironmentFor } from "../../src/fence.ts";
import { Minerva } from "../../src/minerva.ts";
import { createMinervaServer } from "../../src/server.ts";
import { localSpaceFiles } from "../../src/space-files.ts";
import { sqliteStoreFor } from "../../src/store.ts";
import { scriptedModels, type Step } from "./faux.ts";

const { models, model } = scriptedModels(JSON.parse(process.env.STEPS ?? "[]") as Step[], Number(process.env.TPS) || undefined);
const minerva = new Minerva({ models, model, storeFor: sqliteStoreFor, environmentFor: fencedEnvironmentFor(process.env.SPACES_ROOT!), filesFor: localSpaceFiles, titles: process.env.TITLES === "1" });
const { server, stop } = createMinervaServer({ minerva, spacesRoot: process.env.SPACES_ROOT!, log: () => {} });
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  process.stdout.write(JSON.stringify({ event: "listening", port: typeof address === "object" && address ? address.port : 0 }) + "\n");
});
process.on("SIGTERM", () => void stop().then(() => minerva.close(context)).finally(() => process.exit(0)));
