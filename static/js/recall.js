/**
 * The last Space the owner opened, and the Destination they were in inside it.
 *
 * Spaces are months-long, so opening Minerva is almost always continuing the
 * thing last worked on — but `boot()` used to land on the alphabetically first
 * Space, whatever that was (`docs/issues/0023`).
 *
 * Client-side on purpose. The server deliberately keeps no per-client state, and
 * two devices should be able to sit in different Spaces; this is the same
 * `localStorage` shape `theme.js` already uses for appearance.
 *
 * Only the Space is remembered, never a Conversation. A Space already opens on
 * its most recent Conversation (`listConversations` returns newest-first), which
 * is self-maintaining and cannot go stale — where a stored session path can, by
 * being deleted here or never existing on this device.
 *
 * A Module is remembered, because a Module is a destination in its own right
 * (`docs/issues/0028`) and there is nothing self-maintaining that would find it:
 * "where it was left" now has two kinds of answer and has to say which one it was
 * (`docs/issues/0035`). So a remembered Destination is either a Conversation —
 * meaning the rule above, the newest one — or one named Module, and it is kept
 * **per Space**, because the Space is remembered separately and a Module belongs to
 * exactly one. A Destination stored for a Space that has since gone is never read:
 * `spaceToOpen` will not return that Space.
 *
 * **A Memory file is a Destination that is never remembered** (docs/adr/0022). It
 * is a file being read rather than somewhere to be returned to, and reopening into
 * one would mean deciding what a remembered file that has been rewritten since
 * ought to show — 0019's question, not this one. So the third kind of Destination
 * is stored as the Conversation behind it, which is where leaving the file lands.
 */

const STORAGE_KEY = "minerva-last-space";
const DESTINATION_KEY = "minerva-last-destination";

/** Where a Space opens when nothing usable is remembered: its newest Conversation. */
const CONVERSATION = Object.freeze({ kind: "conversation" });

/** Remember the Space now open. */
export function rememberSpace(name) {
  if (typeof name !== "string" || name === "") return;
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Private-mode Safari throws on write. This session still works; only the
    // memory of it is lost.
  }
}

/**
 * The Space to open, given those that exist.
 *
 * Falls back to the first Space whenever the remembered one cannot be honoured —
 * deleted, renamed, or `localStorage` unreadable — so a stale value degrades to
 * the old behaviour instead of an error or an empty pane.
 */
export function spaceToOpen(spaces) {
  const names = (spaces ?? []).map((space) => space?.name);
  if (names.length === 0) return undefined;
  let remembered;
  try {
    remembered = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Blocked storage is not a reason to fail to open a Space.
  }
  return names.includes(remembered) ? remembered : names[0];
}

/** Every remembered Destination, keyed by Space. `{}` whenever it cannot be trusted. */
function destinations() {
  try {
    const stored = JSON.parse(localStorage.getItem(DESTINATION_KEY) ?? "{}");
    // Hand-written, half-written, or written by an older Minerva: anything that is
    // not a plain object is not worth repairing, and losing it costs one navigation.
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch {
    // Blocked storage, or JSON that is not.
    return {};
  }
}

/**
 * Remember the Destination now open in `space`: a Module, or the Conversation view.
 *
 * A Conversation is stored rather than left absent, because leaving a Module for a
 * Conversation has to *override* the Module that was remembered — the alternative
 * is a Module the owner walked away from reopening for ever. Anything that is not a
 * Module is stored as the Conversation, which is what makes a Memory file — the
 * Destination that is never remembered — cost nothing at this call site.
 */
export function rememberDestination(space, destination) {
  if (typeof space !== "string" || space === "") return;
  const stored =
    destination?.kind === "module" ? { kind: "module", path: destination.path } : CONVERSATION;
  if (stored.kind === "module" && (typeof stored.path !== "string" || stored.path === "")) return;
  try {
    localStorage.setItem(DESTINATION_KEY, JSON.stringify({ ...destinations(), [space]: stored }));
  } catch {
    // Private-mode Safari throws on write, and a full quota throws here too. This
    // session still works; only the memory of it is lost.
  }
}

/**
 * The Destination to open in `space`: `{ kind: "module", path }` or `{ kind: "conversation" }`.
 *
 * Never undefined and never a third shape, so a caller has one branch rather than
 * three: everything unreadable, unrecognised or absent is the Conversation, which
 * is where Minerva has always opened.
 *
 * That a Module named here still **exists** is not knowable from storage. The
 * caller checks it against the Space's Modules and falls back silently
 * (`docs/issues/0035`).
 */
export function destinationToOpen(space) {
  const stored = destinations()[space];
  if (stored?.kind === "module" && typeof stored.path === "string" && stored.path !== "") {
    return { kind: "module", path: stored.path };
  }
  return CONVERSATION;
}
