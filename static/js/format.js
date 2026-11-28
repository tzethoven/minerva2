/**
 * Formatting a value for the owner to read at a glance.
 *
 * Its own file because it is imported by the sidebar, the Memory view and the
 * composer, and it used to live in `memory.js` — so `sidebar.js` imported its
 * string helpers **from a view module**, which is the coupling that made a second
 * copy of `formatBytes` in `app.js` look reasonable (docs/issues/0040). There were
 * then two, disagreeing about the units in the same session: `1 kB` in the Memory
 * list and `1 KB` on an Attachment chip.
 *
 * `src/attachments.ts` has its own `formatBytes` for the note a Model reads, which
 * cannot import a browser module. The spelling is kept the same on purpose.
 */

/** A file size the owner can read at a glance. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * When something was last written, in words rather than a timestamp.
 *
 * "which of these is current" is the question a list of files has to answer, and
 * an ISO string in a narrow sidebar answers it badly.
 */
export function formatWhen(iso, now = Date.now()) {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 90) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(at).toLocaleDateString();
}
