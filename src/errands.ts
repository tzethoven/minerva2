/**
 * Errands (docs/issues/0015): the half of a Module that needs a Model.
 *
 * An **Errand** is one state transition a Module asks Minerva for, outside any Conversation
 * (CONTEXT.md, v1 docs/adr/0019): a Module State document, an action, and the shape of the next
 * document. v1's rules stand, and most of v1's text with them (its `src/errands.ts`): the schema
 * subset and its sentences, the prompt, the four tools (`read`, `web_fetch`, `web_search`,
 * `result`), one in flight per Module, a timeout, and `result` as the only way to finish.
 *
 * What v2 changes is where it runs, which is what makes it durable:
 *
 *  - **An Errand is a Pi Durable task** (`minerva.errand`) that owns a Conversation. An owned
 *    Conversation is never listed (`src/minerva.ts`, `src/v2-api.ts` skip `record.owner`), so it
 *    is not a Conversation the owner sees, by construction. Its transcript stays in the Store, not
 *    in `modules/<id>/errands/` as in v1.
 *  - **A restart resumes it.** The task's phase runs again from the top: it finds the same
 *    Conversation, the same submission (by request id), and waits for it again. Pi Durable
 *    resumes the answer. So a Module whose Errand was cut off by a restart still gets its
 *    document, once, though the request that asked for it is gone; the Module finds it through
 *    `api.errand.inFlight()` and its state, as v1's Modules already do after a reload.
 *  - **The in-flight lock is in the Store** (`Errands`), set in the commit that creates the task
 *    and cleared in the commit that ends it. A restart no longer releases it; the Errand it
 *    guards is still running.
 *  - **`result` is one tool, with the schema in the prompt.** A tool's parameters are fixed when
 *    it is registered, and an Errand's schema is the Module's, per request. So `result` takes any
 *    object and checks it against the Errand's closed schema itself, refusing with a sentence the
 *    Model can correct within the same Errand, as v1's pi validation did. Its write is v1's
 *    `writeModuleState`, after v1's "the document has not moved" check.
 *
 * Every refusal to a Module is a sentence, as in v1.
 */

import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  configure,
  type ConversationId,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  type Extension,
  type Harness,
  type ModelRef,
  type TaskId,
} from "@earendil-works/pi-durable";
import { createHash } from "node:crypto";
import { join } from "node:path";

import type { Space } from "./spaces.ts";
import { MODULE_STATE_DIR, MODULE_STATE_EXT, moduleStateFingerprint, readModuleState, writeModuleState } from "./v1/module-state.ts";
import { MODULE_ASSET_LIMIT, MODULE_DOC, type Module, moduleById } from "./v1/modules.ts";
import { confineToSpace, readTextFileInSpace } from "./v1/spaces.ts";

type Refusal = { error: string };

/** The tool an Errand returns through, and its only way to finish. */
export const RESULT_TOOL_NAME = "result";

/** How long an Errand may take, as in v1 (`MINERVA_ERRAND_TIMEOUT_MS`). */
export const ERRAND_TIMEOUT_MS = 120_000;

/** What a Module asks for. `schema` is JSON Schema, in the flat subset below. */
export interface ErrandRequest {
  document: string;
  action: string;
  schema: unknown;
}

/** What an Errand answers with: the document `result` wrote. */
export interface ErrandOutcome {
  document: string;
  value: unknown;
}

// ── v1's schema rules, unchanged ─────────────────────────────────────────────

/**
 * The JSON Schema keywords an Errand accepts: v1's flat subset (v1 docs/adr/0019), checked
 * before any provider request so a Module's mistake is refused in a sentence.
 */
const SCHEMA_KEYWORDS = new Set([
  "type",
  "properties",
  "items",
  "required",
  "enum",
  "description",
  "title",
  "additionalProperties",
]);

/** The `type` values an Errand accepts. `null` is absent: an absent key says it. */
const SCHEMA_TYPES = new Set(["object", "array", "string", "number", "integer", "boolean"]);

/**
 * Check a Module's schema, or say what is unsupported.
 *
 * Runs at `api.errand.run`, **before any provider request**: the whole point is
 * that an unsupported schema is refused in a sentence the Module can display next
 * to the button the owner just tapped, rather than paid for and then reported as a
 * provider error.
 *
 * The top level must be an object, because this schema becomes `result`'s
 * parameter schema and a tool call's arguments are an object. That is worth its
 * own sentence rather than a generic one: a Module whose document is an array is a
 * plausible mistake with an obvious fix.
 *
 * Since docs/issues/0044 it also enforces the other half of "every key in an
 * Errand's document is named": an object says what it holds, and the only value
 * `additionalProperties` may take is `false`. Both refusals name the shape to use
 * instead, because the reader is a Model rewriting its own Module.
 */
export function checkErrandSchema(schema: unknown, at = "schema"): Refusal | undefined {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    return { error: `An Errand's ${at} must be a JSON Schema object.` };
  }
  const node = schema as Record<string, unknown>;

  for (const keyword of Object.keys(node)) {
    if (SCHEMA_KEYWORDS.has(keyword)) continue;
    return {
      error:
        `An Errand's schema does not support \`${keyword}\` (at ${at}). ` +
        `Use only ${[...SCHEMA_KEYWORDS].join(", ")}, because a Module is not written ` +
        `against one Model and providers disagree about the rest.`,
    };
  }

  const type = node.type;
  if (typeof type !== "string" || !SCHEMA_TYPES.has(type)) {
    return {
      error:
        `An Errand's schema needs a \`type\` at ${at}, one of ` +
        `${[...SCHEMA_TYPES].join(", ")}. To allow more than one, list the values in \`enum\`.`,
    };
  }

  // Only `false`, and checked at every depth rather than at the top: an Errand's
  // document may hold no key the schema does not name (docs/issues/0044). `true` is
  // refused rather than honoured because it is the accretion this rule exists to
  // stop, and a sub-schema — the open-map form — is refused because a document
  // keyed by dates is a shape providers' strict tool modes reject outright, which
  // is the obscure late failure ADR 0019's subset exists to prevent.
  if (node.additionalProperties !== undefined && node.additionalProperties !== false) {
    return {
      error:
        `An Errand's document may only hold keys its schema names, so ` +
        `\`additionalProperties\` at ${at} can only be \`false\` — and Minerva sets that ` +
        `for you, so you can leave it out. For a document whose keys are not known in ` +
        `advance, use an array of \`{ key, value }\` objects instead of a map.`,
    };
  }

  if (type === "object") {
    const properties = node.properties;
    // An object with no `properties` is the same mistake as an array with no
    // `items`, and refused in the same place: a container has to say what it holds.
    // Since every object is closed on the way to the provider it is also the worse
    // mistake of the two — it would accept `{}` and nothing else, forever.
    if (properties === undefined) {
      return {
        error:
          `An object at ${at} needs \`properties\` naming the keys it holds — an Errand's ` +
          `document may only hold keys its schema names. For keys that are not known in ` +
          `advance, use an array of \`{ key, value }\` objects.`,
      };
    }
    if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
      return { error: `\`properties\` at ${at} must be an object of named schemas.` };
    }
    for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
      const refusal = checkErrandSchema(value, `${at}.${key}`);
      if (refusal) return refusal;
    }
  }

  if (type === "array") {
    // `items` and nothing else: `prefixItems` and tuple forms are exactly the
    // keywords providers disagree about, and an array of one shape is what a
    // document holds.
    if (node.items === undefined) {
      return { error: `An array at ${at} needs \`items\` saying what is in it.` };
    }
    const refusal = checkErrandSchema(node.items, `${at}.items`);
    if (refusal) return refusal;
  }

  if (node.required !== undefined) {
    if (!Array.isArray(node.required) || node.required.some((key) => typeof key !== "string")) {
      return { error: `\`required\` at ${at} must be a list of property names.` };
    }
  }

  if (node.enum !== undefined && (!Array.isArray(node.enum) || node.enum.length === 0)) {
    return { error: `\`enum\` at ${at} must be a non-empty list of allowed values.` };
  }

  return undefined;
}

/**
 * The same schema with every object closed: `additionalProperties: false`, at every
 * depth.
 *
 * **Why Minerva closes it rather than asking the Module to** (docs/issues/0044):
 * JSON Schema without `additionalProperties: false` accepts extra properties, so a
 * Model that invents a key the Module never asked for passes pi's validation and
 * the key is written into the Module's own state document — where it survives every
 * later Errand that echoes the document back. The Module then draws what it knows
 * about and the stray key accretes silently. The failure mode is accretion, not an
 * error, so it has to be prevented rather than reported.
 *
 * Closed **here**, and not by refusing the extra keys inside `result`, because
 * shape enforcement is exactly one thing and that thing is pi's validator (see
 * `createResultTool`, docs/issues/0037). A second copy of the check in `execute`
 * would be a second thing to keep in step. The Model is not left guessing either:
 * pi reports the violation as a tool error and the Model can correct itself inside
 * the same Errand, which `test/live-errands.test.js` runs end to end.
 *
 * Not stripping the unknown keys before the write, which was the other candidate:
 * stripping is silent, and a document that quietly differs from what the Model
 * chose is the same class of problem as the one being fixed — only now Minerva is
 * the one making it up.
 *
 * A copy, so the Module's request object is not mutated: it is the caller's, it is
 * echoed nowhere, and a function that rewrites its argument is a surprise nobody
 * needs. Total over the accepted subset, and only called on a schema
 * `checkErrandSchema` has already passed — which is why it can assume every object
 * has `properties` and every array has `items`.
 */
export function closeErrandSchema(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return schema;
  const node = schema as Record<string, unknown>;
  const closed: Record<string, unknown> = { ...node };

  if (node.type === "object") {
    closed.additionalProperties = false;
    const properties = node.properties as Record<string, unknown> | undefined;
    if (properties) {
      closed.properties = Object.fromEntries(
        Object.entries(properties).map(([key, value]) => [key, closeErrandSchema(value)]),
      );
    }
  }
  if (node.type === "array" && node.items !== undefined) {
    closed.items = closeErrandSchema(node.items);
  }
  return closed;
}

/** The schema an Errand's `result` takes: a Module's own, checked for the top level. */
function resultSchema(schema: unknown): Refusal | undefined {
  const refusal = checkErrandSchema(schema);
  if (refusal) return refusal;
  if ((schema as Record<string, unknown>).type !== "object") {
    return {
      error:
        `An Errand's schema describes a whole state document, so its top level must be ` +
        `\`"type": "object"\` — that is what \`${RESULT_TOOL_NAME}\` is called with. ` +
        `A list goes in a property of it.`,
    };
  }
  return undefined;
}


/**
 * Whether `value` fits a schema `checkErrandSchema` passed and `closeErrandSchema` closed, or
 * the sentence the Model is told when it doesn't. v1 left this to pi's validator, through the
 * tool's own parameters; here the parameters are the Module's per request, so `result` checks.
 */
export function mismatch(value: unknown, schema: unknown, at = "the document"): string | undefined {
  const node = schema as { type: string; properties?: Record<string, unknown>; required?: string[]; items?: unknown; enum?: unknown[]; additionalProperties?: boolean };
  if (node.enum && !node.enum.some((allowed) => JSON.stringify(allowed) === JSON.stringify(value))) {
    return `${at} must be one of ${node.enum.map((v) => JSON.stringify(v)).join(", ")}.`;
  }
  switch (node.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return `${at} must be an object.`;
      const record = value as Record<string, unknown>;
      for (const key of node.required ?? []) if (!(key in record)) return `${at} is missing \`${key}\`, which is required.`;
      for (const [key, item] of Object.entries(record)) {
        const property = node.properties?.[key];
        if (!property) return `${at} has \`${key}\`, which the schema does not name. Only ${Object.keys(node.properties ?? {}).map((k) => `\`${k}\``).join(", ") || "no keys"} may be there.`;
        const wrong = mismatch(item, property, `${at}.${key}`);
        if (wrong) return wrong;
      }
      return undefined;
    }
    case "array": {
      if (!Array.isArray(value)) return `${at} must be an array.`;
      for (const [i, item] of value.entries()) {
        const wrong = mismatch(item, node.items, `${at}[${i}]`);
        if (wrong) return wrong;
      }
      return undefined;
    }
    case "string":
      return typeof value === "string" ? undefined : `${at} must be a string.`;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? undefined : `${at} must be a number.`;
    case "integer":
      return Number.isInteger(value) ? undefined : `${at} must be a whole number.`;
    case "boolean":
      return typeof value === "boolean" ? undefined : `${at} must be true or false.`;
    default:
      return undefined;
  }
}

// ── v1's prompt, unchanged but for the schema it now carries ─────────────────

export function errandPrompt(request: {
  space: string;
  module: Module;
  document: string;
  action: string;
  found: boolean;
  value: unknown;
  instructions?: string;
}): string {
  const { module, document, action, found, value, instructions } = request;
  const state = found
    ? `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``
    : "This document has never been written. An empty starting state is normal.";

  return [
    `You are running an Errand for the ${module.name} Module in the ${request.space} Space.`,
    "",
    "An Errand is one state transition. The document below is the Module's current",
    `state; the action says what its next version should be. Call \`${RESULT_TOOL_NAME}\``,
    "with the whole next document to finish — that call *is* the write, so it",
    `replaces \`${MODULE_STATE_DIR}/${document}${MODULE_STATE_EXT}\` entirely and anything`,
    "you leave out is deleted.",
    "",
    `Nothing you say in reply reaches anyone, and there is nobody to ask: no owner is`,
    "watching and no Conversation is open. Decide, or finish without calling",
    `\`${RESULT_TOOL_NAME}\` and say why in one sentence.`,
    "",
    "## The action",
    "",
    action,
    "",
    `## The current document: ${MODULE_STATE_DIR}/${document}${MODULE_STATE_EXT}`,
    "",
    state,
    ...(instructions
      ? ["", `## The Module's own instructions: ${join(module.path, MODULE_DOC)}`, "", instructions]
      : []),
  ].join("\n");
}


/** The prompt, and the shape `result` takes, which v1 gave the provider as the tool's parameters. */
function errandMessage(request: Parameters<typeof errandPrompt>[0], schema: unknown): string {
  return [
    errandPrompt(request),
    "",
    `## The shape \`${RESULT_TOOL_NAME}\` takes`,
    "",
    `Call \`${RESULT_TOOL_NAME}\` with an object of exactly this JSON Schema. A key it does not name is refused.`,
    "",
    "```json",
    JSON.stringify(schema, null, 2),
    "```",
  ].join("\n");
}

/** This Module's `MODULE.md`, as text, or nothing. v1's `moduleInstructions`. */
function moduleInstructions(space: Space, module: Module): { text?: string } | Refusal {
  if (!module.doc) return {};
  const requested = join(module.path, MODULE_DOC);
  const confined = confineToSpace(space, requested);
  if ("error" in confined) return confined;
  const read = readTextFileInSpace(confined, requested, MODULE_ASSET_LIMIT);
  if ("error" in read) return read;
  return { text: read.text };
}

// ── In the Store ─────────────────────────────────────────────────────────────

/**
 * The Space's Errands: the one running per Module (the lock), the most recent outcome per
 * Module, and the Conversation every Errand task belongs to. Keyed by Module id, which is a
 * Module's identity within its Space, and a Store is one Space's.
 */
export const Errands = defineDoc<{
  host?: number;
  running: Record<string, number>;
  last: Record<string, { document: string; at: string; written: boolean; error?: string; writes: number }>;
}>({
  kind: "minerva.errands",
  version: 1,
  scope: "session",
  initial: () => ({ running: {}, last: {} }),
  checkpointWhen: () => false,
});

/** What an Errand's own Conversation is for, read by `result`. */
const ErrandDoc = defineDoc<{ module: string; document: string; schema: JsonValue; startedAt: string; written?: JsonValue; writes?: number }>({
  kind: "minerva.errand",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ module: "", document: "", schema: {}, startedAt: "" }),
  checkpointWhen: () => true,
});

type ErrandInput = { module: string; moduleName: string; document: string; prompt: string; schema: JsonValue; startedAt: string; deadline: number };
type ErrandResult = { written: boolean; value?: JsonValue; error?: string };

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const asStored = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

/**
 * An Errand's extensions, per Space: the task and its `result` tool. `conversationTools` are
 * what an Errand's Conversation runs with besides `result`: the Space Brief, `read` and the web.
 */
export function errandExtensions(space: Space, options: { model: ModelRef; conversationExtensions: () => Extension[]; timeoutMs?: number }) {
  const resultTool = defineTool({
    name: RESULT_TOOL_NAME,
    description:
      "Finish this Errand by writing the next version of the Module's state document. Call it once, with the whole " +
      "document, in the shape the Errand gives: it replaces what is there, so anything you leave out is deleted. This is " +
      "the only way to finish.",
    parameters: { type: "object", additionalProperties: true },
    async execute(args, api, context) {
      let errand: { module: string; document: string; schema: unknown; startedAt: string } | undefined;
      await api.commit(async (tx) => {
        // A copy: the document is the commit's, and unusable once it ends.
        errand = JSON.parse(JSON.stringify(await tx.doc(ErrandDoc, api.conversationId)));
      }, context);
      const refuse = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
      if (!errand?.module) return refuse("This Conversation is not an Errand, so there is nothing to write.");
      const wrong = mismatch(args, errand.schema);
      if (wrong) return refuse(`Nothing was written: ${wrong} Call ${RESULT_TOOL_NAME} again with the whole document in the Errand's shape.`);

      const stored = asStored(args);
      const now = moduleStateFingerprint(space, errand.module, errand.document);
      if ("error" in now) return refuse(now.error);
      // v1's check: the owner's own change during the Errand stands. A document already equal to
      // this one is this call again after a restart cut it off, and is written once.
      if (now.fingerprint !== errand.startedAt && now.fingerprint !== sha(stored)) {
        return refuse(`${errand.document} changed while this Errand was running, so nothing was written. The owner's own change stands; the Module may run the Errand again.`);
      }
      const already = now.fingerprint === sha(stored) && now.fingerprint !== errand.startedAt;
      const written = already ? { name: errand.document, bytes: Buffer.byteLength(stored) } : writeModuleState(space, errand.module, errand.document, JSON.stringify(args));
      if ("error" in written) return refuse(written.error);
      await api.commit(async (tx) => {
        const doc = await tx.doc(ErrandDoc, api.conversationId);
        doc.written = args as JsonValue;
        doc.writes = (doc.writes ?? 0) + (already ? 0 : 1);
      }, context);
      return {
        output: [{ type: "text" as const, text: `Wrote ${written.name} (${written.bytes} bytes).` }],
        details: { document: written.name, bytes: written.bytes },
        // The document is written: no closing sentence, which nobody reads (v1).
        control: { terminate: true },
      };
    },
  });
  const ErrandResultTool = defineExtension({ name: "minerva.errand-result", tools: [resultTool] });

  const finish = (task: { input: ErrandInput }, result: ErrandResult, writes: number) => async (tx: Parameters<Parameters<Harness["commit"]>[0]>[0]) => {
    const errands = await tx.doc(Errands);
    delete errands.running[task.input.module];
    errands.last[task.input.module] = { document: task.input.document, at: new Date().toISOString(), written: result.written, ...(result.error ? { error: result.error } : {}), writes };
    return { status: "terminal" as const, outcome: { status: "completed" as const, result } };
  };

  const Errand = defineTask<ErrandInput, { phase: "run" }, ErrandResult>({
    name: "minerva.errand",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      // Runs again from the top after a restart: the same Conversation, the same submission.
      run: async (task, runtime, context) => {
        let child: ConversationId | undefined;
        await runtime.commit(async (tx) => {
          const existing = (await tx.scanConversations({ ownerTaskId: runtime.taskId }, 1)).items[0];
          if (existing) return void (child = existing.id);
          const created = await tx.createConversation({ ownership: { kind: "task", taskId: runtime.taskId } });
          await configure(tx, created.id, { model: options.model, extensions: [...options.conversationExtensions(), ErrandResultTool] });
          Object.assign(await tx.doc(ErrandDoc, created.id), { module: task.input.module, document: task.input.document, schema: task.input.schema, startedAt: task.input.startedAt });
          child = created.id;
          return undefined;
        }, context);
        const conversation = (await runtime.conversation(child!, context))!;
        const submission = await conversation.submit({ type: "input", content: task.input.prompt, requestId: `errand:${runtime.taskId}` }, context);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<"timeout">((resolve) => (timer = setTimeout(() => resolve("timeout"), Math.max(0, task.input.deadline - runtime.now()))));
        const outcome = await Promise.race([submission.wait(context).then(() => "settled" as const), timeout]);
        clearTimeout(timer);
        if (outcome === "timeout") await conversation.abort(context);

        await runtime.commit(async (tx) => {
          const doc = await tx.doc(ErrandDoc, child!);
          const writes = doc.writes ?? 0;
          if (doc.written !== undefined) return finish(task, { written: true, value: doc.written }, writes)(tx);
          const seconds = Math.round((options.timeoutMs ?? ERRAND_TIMEOUT_MS) / 1000);
          const error =
            outcome === "timeout"
              ? `${task.input.moduleName}'s Errand took longer than ${seconds}s, so it was stopped. ${task.input.document} is unchanged — nothing was half-written, because an Errand cannot write anything except through its result. Try again.`
              : `Minerva finished the Errand without writing ${task.input.document}, so it is unchanged. Try again, or make the action more specific about what the document should say.`;
          return finish(task, { written: false, error }, writes)(tx);
        }, context);
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        const errands = await tx.doc(Errands);
        delete errands.running[task.input.module];
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context),
  });
  const ErrandTask = defineExtension({ name: "minerva.errand-task", tasks: [Errand] });

  /**
   * Start an Errand for a Module, or say why not. Checked before anything is created, so a
   * Module's mistake costs no provider request; the lock is taken in the commit that creates
   * the task, so two taps cannot both start one.
   */
  async function start(harness: Harness, moduleId: string, request: ErrandRequest, context: Context): Promise<TaskId<ErrandResult> | Refusal> {
    const module = moduleById(space, moduleId);
    if ("error" in module) return module;
    const action = typeof request.action === "string" ? request.action.trim() : "";
    if (!action) return { error: "An Errand needs an action: what should the next document say?" };
    if (typeof request.document !== "string" || request.document.trim() === "") {
      return { error: "An Errand needs the name of the state document it is replacing." };
    }
    const badSchema = resultSchema(request.schema);
    if (badSchema) return badSchema;
    const current = readModuleState(space, module.id, request.document);
    if ("error" in current) return current;
    const startedAt = moduleStateFingerprint(space, module.id, current.name);
    if ("error" in startedAt) return startedAt;
    const instructions = moduleInstructions(space, module);
    if ("error" in instructions) return instructions;
    const schema = closeErrandSchema(request.schema) as JsonValue;
    const prompt = errandMessage(
      { space: space.name, module, document: current.name, action, found: current.found, value: current.value, instructions: instructions.text },
      schema,
    );
    const input: ErrandInput = {
      module: module.id,
      moduleName: module.name,
      document: current.name,
      prompt,
      schema,
      startedAt: startedAt.fingerprint,
      deadline: Date.now() + (options.timeoutMs ?? ERRAND_TIMEOUT_MS),
    };
    const started = await harness.commit(async (tx) => {
      const errands = await tx.doc(Errands);
      if (errands.running[module.id] !== undefined) return undefined;
      if (errands.host === undefined) errands.host = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id;
      const id = await tx.createTask(Errand, input, { ownership: { kind: "conversation" }, conversationId: errands.host as ConversationId, background: true });
      errands.running[module.id] = id;
      return id;
    }, context);
    if (started === undefined) {
      return { error: `${module.name} is already running an Errand. One at a time — wait for it to finish, or reload and check with api.errand.inFlight().` };
    }
    console.log(`[minerva2] ${space.name}: errand for ${module.id} on ${current.name} (task ${started})`);
    return started as TaskId<ErrandResult>;
  }

  /** Run one and wait: what `POST …/errand` answers, in v1's shapes. */
  async function run(harness: Harness, moduleId: string, request: ErrandRequest, context: Context): Promise<ErrandOutcome | Refusal> {
    const task = await start(harness, moduleId, request, context);
    if (typeof task === "object") return task;
    const { outcome } = (await harness.waitForTask(task, context)).state as { outcome: { status: string; result?: ErrandResult } };
    if (outcome.status !== "completed" || !outcome.result) return { error: "The Errand was stopped before it wrote anything." };
    if (!outcome.result.written) return { error: outcome.result.error ?? "Nothing was written." };
    return { document: request.document.trim().replace(new RegExp(`\\${MODULE_STATE_EXT}$`), ""), value: outcome.result.value };
  }

  /** Whether a Module has an Errand running, and how its last one ended. */
  async function status(harness: Harness, moduleId: string, context: Context) {
    const module = moduleById(space, moduleId);
    if ("error" in module) return module;
    const errands = await harness.snapshot(Errands, context);
    return { inFlight: errands?.running[module.id] !== undefined, ...(errands?.last[module.id] ? { last: errands.last[module.id] } : {}) };
  }

  return { extensions: [ErrandTask, ErrandResultTool], ErrandResultTool, ErrandTask, start, run, status };
}

export { MODULE_STATE_DIR };
