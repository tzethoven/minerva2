/**
 * How long search takes on a Space the size of the owner's largest (docs/issues/0011):
 * huizenjacht had 13 MB of v1 sessions. Writes that much in v1's format, imports it, and
 * times searches through `V2Api`, in-process, on the SQLite Store.
 *
 *   node --experimental-strip-types --no-warnings bench/search.ts [megabytes]
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fencedEnvironmentFor } from "../src/fence.ts";
import { importSpace } from "../src/importer.ts";
import { Minerva } from "../src/minerva.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { sqliteStoreFor } from "../src/store.ts";
import { V2Api } from "../src/v2-api.ts";

const megabytes = Number(process.argv[2] ?? 13);
const root = mkdtempSync(join(tmpdir(), "m2-bench-"));
const dir = join(root, "huizen", ".sessions");
mkdirSync(dir, { recursive: true });
const words = "huis tuin keuken badkamer makelaar bezichtiging bod hypotheek notaris dak zolder kelder garage straat buurt school station prijs vraagprijs energielabel".split(" ");
const sentence = (n: number) => Array.from({ length: n }, (_, i) => words[(i * 7 + n) % words.length]).join(" ");
let bytes = 0;
let sessions = 0;
while (bytes < megabytes * 1024 * 1024) {
  const lines = [JSON.stringify({ type: "session", version: 3, id: `s${sessions}`, timestamp: new Date().toISOString(), cwd: "/spaces/huizen" })];
  let parent: string | null = null;
  for (let i = 0; i < 40; i++) {
    const id = `m${i}`;
    const message =
      i % 2 === 0
        ? { role: "user", content: `Vraag ${i} over ${sentence(20)}`, timestamp: i }
        : { role: "assistant", content: [{ type: "text", text: `${sentence(150)} ${i === 39 ? `needle${sessions}` : ""}` }], stopReason: "stop", timestamp: i };
    lines.push(JSON.stringify({ type: "message", id, parentId: parent, timestamp: new Date().toISOString(), message }));
    parent = id;
  }
  const text = lines.join("\n") + "\n";
  writeFileSync(join(dir, `s${sessions}.jsonl`), text);
  bytes += text.length;
  sessions += 1;
}

const model = { provider: "faux", modelId: "faux" };
const minerva = new Minerva({ models: createModels(), model, storeFor: sqliteStoreFor, environmentFor: fencedEnvironmentFor(root), filesFor: localSpaceFiles });
const space = spaceIn(root, "huizen");
let t = Date.now();
await importSpace(await minerva.harness(space, context), space, model, context);
console.log(`${(bytes / 1048576).toFixed(1)} MB, ${sessions} sessions, imported in ${Date.now() - t} ms`);

const api = new V2Api(minerva);
for (const q of ["needle7", "makelaar hypotheek", "nothing-matches-this", "needle7"]) {
  t = Date.now();
  const hits = await api.search(space, q, context);
  console.log(`search "${q}": ${hits.length} hits in ${Date.now() - t} ms`);
}
console.log(`rss ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
await minerva.close(context);
rmSync(root, { recursive: true, force: true });
