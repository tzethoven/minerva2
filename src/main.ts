/**
 * The production composition root: Minerva 2's server.
 *
 *   node --experimental-strip-types src/main.ts
 *
 * Configured by v1's environment variables (`src/config.ts`). Stops on SIGINT
 * and SIGTERM without waiting for a tab (v1 docs/adr/0028): a Turn that is
 * running is picked up by the next process, which is the point of v2.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";

import { assertModelUsable, configFromEnv } from "./config.ts";
import { fencedEnvironmentFor } from "./fence.ts";
import { Minerva } from "./minerva.ts";
import { createMinervaServer } from "./server.ts";
import { localSpaceFiles } from "./space-files.ts";
import { listSpaces } from "./spaces.ts";
import { sqliteStoreFor } from "./store.ts";

let config;
try {
  config = configFromEnv();
  await assertModelUsable(config);
} catch (error) {
  console.error(`[minerva2] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

const minerva = new Minerva({
  models: config.models,
  model: config.model,
  storeFor: sqliteStoreFor,
  environmentFor: fencedEnvironmentFor(config.readRoot),
  serperApiKey: config.serperApiKey,
  filesFor: localSpaceFiles,
  titles: true,
  onReport: (space, report) => console.error(`[minerva2] ${space.name}: ${report.kind}`, report.error),
});
// `/` opens the new Shell (docs/issues/0017). v1's stays at /index.html?legacy=1 until 0016.
const { server, stop } = createMinervaServer({ minerva, spacesRoot: config.spacesRoot, nextAtRoot: true });

server.listen(config.port, config.host, () => {
  console.log(`[minerva2] listening on http://${config.host}:${config.port}  (pid ${process.pid})`);
  console.log(`[minerva2] spaces root: ${config.spacesRoot}`);
  console.log(`[minerva2] read root: ${config.readRoot}  (writes are confined to each Space)`);
  console.log(`[minerva2] web: fetch on, public internet only; search ${config.serperApiKey ? "on" : "off (SERPER_API_KEY unset)"}`);
  console.log(`[minerva2] model: ${config.model.provider}/${config.model.modelId}`);
  for (const space of listSpaces(config.spacesRoot)) console.log(`[minerva2]   ${space.name}`);
});

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log(`[minerva2] ${signal}, shutting down`);
    setTimeout(() => process.exit(0), 2_000).unref();
    void stop()
      .then(() => minerva.close(context))
      .finally(() => process.exit(0));
  });
}
