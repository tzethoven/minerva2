/**
 * docs/issues/0001, the in-process half: Spaces are separate, and the Space Brief
 * reaches the Model. On the in-memory Store, so nothing here touches disk but the
 * Space Brief itself.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";

import { fencedEnvironmentFor } from "../src/fence.ts";
import { Minerva } from "../src/minerva.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { memoryStoreFor } from "../src/store.ts";
import { scriptedModels } from "./support/faux.ts";
import { spacesRoot } from "./support/run.ts";

const root = spacesRoot("sport", "admin");
after(() => rmSync(root, { recursive: true, force: true }));

function minerva(models: ReturnType<typeof scriptedModels>) {
  return new Minerva({
    models: models.models,
    model: models.model,
    storeFor: memoryStoreFor(),
    environmentFor: fencedEnvironmentFor(root),
    filesFor: localSpaceFiles,
  });
}

test("two Spaces have two Stores, and neither sees the other's Conversation", async () => {
  const scripted = scriptedModels([{ text: "Noted for sport." }]);
  const m = minerva(scripted);
  const sport = spaceIn(root, "sport");
  const admin = spaceIn(root, "admin");
  try {
    await m.send(sport, "Squats on Monday.", "sport-1", context);
    const inAdmin = await (await m.conversation(admin, context)).entries({}, 50, undefined, context);
    const inSport = await (await m.conversation(sport, context)).entries({}, 50, undefined, context);
    assert.equal(inAdmin.items.length, 0);
    assert.ok(inSport.items.some((e) => e.kind === "pi.user"));
  } finally {
    await m.close(context);
  }
});

test("the Space Brief and the Space's name reach the Model", async () => {
  const scripted = scriptedModels([]);
  let sections: Record<string, string> = {};
  scripted.faux.setResponses([
    (ctx) => {
      // Pi Durable sends the system prompt as positional system messages, by section.
      for (const m of ctx.messages as unknown as { role: string; sections?: Record<string, string> }[]) {
        if (m.role === "system") sections = { ...sections, ...m.sections };
      }
      return fauxAssistantMessage(fauxText("ok"));
    },
  ]);
  const m = minerva(scripted);
  try {
    await m.send(spaceIn(root, "admin"), "Hi.", "admin-1", context);
    assert.match(sections.space ?? "", /working in the Space "admin"/);
    assert.match(sections.space_brief ?? "", /The admin Space\. Answer briefly\./);
  } finally {
    await m.close(context);
  }
});

test("a Space name that is a path is refused with a sentence", () => {
  assert.throws(() => spaceIn(root, "../etc"), /not a Space name/);
  assert.throws(() => spaceIn(root, "nowhere"), /no Space "nowhere"/);
});
