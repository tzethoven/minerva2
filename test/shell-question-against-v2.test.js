/**
 * docs/issues/0004 through v1's real Shell: a v2 Question is drawn as v1's card,
 * answered by clicking an option, and the card resolves into v1's answered card.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { bootAgainstV2, until } from "./support/v2-shell.js";

test("the owner answers a v2 Question by clicking an option on v1's card", async () => {
  const shell = await bootAgainstV2([
    { tool: "ask_user_question", args: { question: "Which day is legs?", options: [{ label: "Monday" }, { label: "Thursday" }] } },
    { text: "Legs on Thursday." },
  ]);
  shell.say("Plan my week.");

  const transcript = shell.transcript();
  const card = () => transcript.querySelector(".minerva-question:not(.minerva-answered)");
  await until(() => card(), "the Question card");
  assert.match(card().textContent, /Which day is legs\?/);
  const thursday = [...card().querySelectorAll(".ask-user-option")].find((b) => b.textContent.includes("Thursday"));
  shell.click(thursday);

  await until(() => transcript.querySelector(".minerva-answered"), "the answered card");
  assert.match(transcript.querySelector(".minerva-answered").textContent, /Thursday/);
  await until(() => transcript.textContent.includes("Legs on Thursday."), "the answer that followed");
});
