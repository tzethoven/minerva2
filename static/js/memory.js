/**
 * The Memory view: one of a Space's Memory files, rendered in the chat pane.
 *
 * Reading is the whole feature. Memory is written and revised by Minerva
 * (docs/adr/0002) and any Model may rewrite it with no undo (docs/adr/0005), so
 * what the owner needs is the ability to *check* it — and nothing here offers to
 * edit or delete a file. If a delete control is ever wanted it arrives for Memory
 * and Modules together, which is the argument `sidebar.js` already records.
 *
 * Two things this file is careful about:
 *
 * - **The Markdown is escaped before it is markup.** A Memory file is model
 *   output, so `markdown.js` is the right renderer for exactly the reason it
 *   exists: it escapes first and passes no raw HTML through. A Memory file that
 *   contains `<script>` renders as the characters `<script>`.
 * - **A refusal is displayed, not swallowed.** The server answers "not allowed"
 *   and "not there" differently, and the owner asking for the wrong thing should
 *   be told which it was.
 *
 * It takes over the chat pane, and expects to be the only thing there: the shell
 * decides what owns that pane, and closes whatever is in it before showing this.
 */

import { element } from "./dom.js";
import { formatBytes, formatWhen } from "./format.js";
import { renderMarkdown } from "./markdown.js";

/**
 * Mount the Memory view.
 *
 * @param {object} options
 * @param {HTMLElement} options.root    the container that replaces the transcript
 * @param {HTMLElement} options.title   where the file's path goes
 * @param {HTMLElement} options.meta    where its size and modified time go
 * @param {HTMLElement} options.body    where the rendered Markdown goes
 * @param {HTMLElement} options.close   the way back to the Conversation
 * @param {() => void} options.onChange called whenever a file opens or closes
 * @param {(space: string, path: string) => Promise<{text?: string, error?: string}>} options.readFile
 */
export function createMemoryView({ root, title, meta, body, close: closeControl, onChange, readFile }) {
  /** The file on screen, if any. */
  let open;
  /** The Space it belongs to. A Memory file is never read across Spaces. */
  let openSpace;
  /**
   * Which read is the current one.
   *
   * Bumped on every `show`, so a slow read that has been superseded returns
   * without drawing. Without it, clicking two files in quick succession leaves
   * whichever read finished last on screen — under the other one's name, since the
   * title is set before the read.
   */
  let token = 0;

  function hide() {
    // A read in flight must not draw into a view the owner has left.
    token += 1;
    body.replaceChildren();
    title.textContent = "";
    meta.textContent = "";
    root.hidden = true;
    const was = open;
    open = undefined;
    openSpace = undefined;
    if (was) onChange?.();
  }

  /** The reason, where the owner is looking. */
  function showRefusal(file, error) {
    body.replaceChildren(
      element("div", "memory-refusal", `Minerva would not read ${file.path}: ${error}`),
    );
  }

  closeControl.addEventListener("click", hide);

  return {
    /** The path of the Memory file showing, or undefined. */
    get openPath() {
      return open;
    },

    /**
     * Show one Memory file.
     *
     * The view counts as open from the moment it is asked, not from when the read
     * lands. Waiting would leave a window in which `openPath` is undefined: Escape
     * would fall through to the sidebar, `close()` would report nothing to close,
     * and the read would then draw into a view the owner had already left. So the
     * name, the pane and `onChange` come first, and the body arrives into a view
     * that is already the current one.
     *
     * The Conversation underneath is untouched: the socket stays open and the turn
     * keeps streaming, so closing this shows whatever arrived meanwhile.
     */
    async show(space, file) {
      const mine = ++token;
      open = file.path;
      openSpace = space;
      title.textContent = file.path;
      meta.textContent = [file.brief ? "Space Brief" : "Memory", formatBytes(file.bytes), formatWhen(file.modified)]
        .filter(Boolean)
        .join(" · ");
      // Cleared before the read, so a slow read never shows the previous file's
      // text under the new file's name.
      body.replaceChildren();
      root.hidden = false;
      onChange?.();

      let result;
      try {
        result = await readFile(space, file.path);
      } catch (error) {
        result = { error: error?.message ?? String(error) };
      }
      // Superseded by another file, or closed while this was in flight.
      if (mine !== token) return;

      if (result?.error) showRefusal(file, result.error);
      else {
        // `msg` is not decoration: it is where the lifted stylesheet puts its
        // Markdown rules (headings, code, tables, blockquotes, links), all of them
        // keyed on `.msg` as an ancestor. A wrong class name here fails silently —
        // the file renders, unstyled (docs/issues/0009).
        //
        // `msg-ai` is deliberately absent. None of the Markdown rules are keyed on
        // it; it only adds a bubble — border, 18px radius, `overflow: hidden`,
        // `width: 85%`, a left margin — and this view is a document, not a turn in a
        // conversation. Borrowing it cost a rounded box that clipped its own first
        // line (docs/adr/0021).
        const article = element("div", "msg memory-body");
        const inner = element("div", "body");
        // Escaped first by `markdown.js`: no raw HTML from a Memory file reaches
        // the DOM, which matters because the file was written by a Model.
        inner.innerHTML = renderMarkdown(result.text ?? "");
        article.append(inner);
        body.replaceChildren(article);
      }
    },

    /** Back to the transcript. Returns whether there was a file to leave. */
    close() {
      if (!open) return false;
      hide();
      return true;
    },

    /** Drop the view when the ground moves under it — a Space change, say. */
    reset() {
      hide();
    },
  };
}
