/**
 * docs/issues/0002, the whole path: v1's real Shell, booted in jsdom, against the
 * real v2 server (`test/support/v2-shell.js`).
 *
 * Every other test drives one side. This one is v1's `index.html` and `app.js`
 * calling `/api/*` and opening `/ws` on a v2 process, a message typed into the
 * composer and sent with the Send button, and the answer read back out of the
 * transcript's DOM — the same route an owner's click takes, minus the layout jsdom
 * does not have.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { bootAgainstV2, until } from "./support/v2-shell.js";

test("the owner sends a message from v1's composer and reads v2's answer in the transcript", async () => {
  const shell = await bootAgainstV2([{ text: "Monday is **legs**." }]);
  shell.say("What is on Monday?");

  const transcript = shell.transcript();
  await until(() => transcript.textContent.includes("Monday is legs."), "the answer in the transcript");
  assert.match(transcript.innerHTML, /<strong>legs<\/strong>/, "rendered as Markdown");
  assert.ok(transcript.textContent.includes("What is on Monday?"), "the owner's message is drawn");

  // The settle repaint has fetched v2's history and the sidebar has a row for it.
  const rows = shell.document.getElementById("conversations");
  await until(() => rows.textContent.includes("What is on Monday?"), "a sidebar row");
});
