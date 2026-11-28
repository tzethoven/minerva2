/**
 * The sidebar: the Space switcher, the Conversation list and its row menu, a
 * Space's Modules and its Memory, plus the mobile drawer.
 *
 * It has **two levels**, and the whole shape of this module follows them: which
 * Space, in the sticky header, and where in that Space, below it. A Space has
 * three kinds of Destination in it — a Conversation, a Module and a Memory file
 * (CONTEXT.md, docs/adr/0016) — and every row in any of the three lists opens
 * one.
 *
 * Appearance is **not** here. It belongs to the Shell rather than to a Space, so
 * it is a button on the pinned bottom bar that opens over everything, and this
 * module only wires the trigger. The rule this replaced — "every choice in
 * Minerva is made here, there is no settings screen" — held while the only
 * choices were a Space and a Conversation; a sixteen-swatch grid stacked in the
 * same column as a Space's Destinations said they were the same kind of thing.
 *
 * It holds two pieces of state, and only two. The first is the **Destination the
 * owner is in** (docs/adr/0022): exactly one row in the whole column is lit, and it
 * is decided here rather than by whichever call site happened to open something —
 * which is why none of the three painters below takes an "active" argument any
 * more. The second is Memory's: the last listing it drew, so that a Turn which
 * writes Memory can put a dot on a collapsed section or folder (docs/issues/0019),
 * and which folders are open. Everything else
 * arrives as an argument, and what a click means goes back out through the
 * callbacks handed to `createSidebar`.
 */

import {
  deleteConversation as requestDelete,
  fetchConversations,
  fetchMemory,
  fetchModules,
  renameConversation as requestRename,
} from "./api.js";
import { confirmAction } from "./confirm.js";
import { element } from "./dom.js";
import { formatBytes, formatWhen } from "./format.js";
import { mountAppearance } from "./theme.js";

/** The width below which the sidebar is an overlay rather than a column. */
const MOBILE = "(max-width: 768px)";

/**
 * The longest Title the input accepts, mirroring `TITLE_LIMIT` in `src/titles.ts`.
 *
 * Mirrored rather than fetched, the way `x-filename` is in `api.js`: this file
 * cannot import from `src/`. The server truncates regardless — this only stops the
 * owner typing past a cap they are never told about.
 */
const TITLE_LIMIT = 80;

/**
 * The folder chevron: the section header's own SVG (index.html), so the two
 * collapse affordances in one column share an arrow and an origin. Built here
 * rather than lifted into `dom.js`, because `element` is `createElement`, and an
 * SVG that goes through it draws nothing: no namespace, no polyline.
 */
function chevron() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "minerva-memory-folder-chevron");
  svg.setAttribute("width", "10");
  svg.setAttribute("height", "10");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "3");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("points", "6 9 12 15 18 9");
  svg.append(line);
  return svg;
}

function listRow(label, { active = false, dimmed = false, className = "", path, onClick, trailing }) {
  const row = element(
    "div",
    `list-item${active ? " active" : ""}${dimmed ? " space-brief-missing" : ""}${className ? ` ${className}` : ""}`,
  );
  // What the row is a Destination *to*, so `showDestination` can re-light the
  // column without re-fetching or re-building a single row.
  if (path !== undefined) row.dataset.path = path;
  row.setAttribute("role", "button");
  row.tabIndex = 0;
  row.append(element("span", "grow", label));
  if (trailing) row.append(trailing);
  row.addEventListener("click", onClick);
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  });
  return row;
}

/** How a Conversation is named in the list. */
export function conversationLabel(info) {
  // SessionInfo carries a user-set name, and pi records the opening message.
  // The first message is a far better label than a timestamp.
  if (info.name) return info.name;
  if (info.firstMessage) {
    const line = info.firstMessage.replace(/\s+/g, " ").trim();
    return line.length > 44 ? `${line.slice(0, 44)}…` : line;
  }
  const when = info.modified ?? info.created;
  return when ? new Date(when).toLocaleString() : info.id.slice(0, 8);
}

/**
 * Shape a flat Memory listing into folders, in the order the sidebar draws them.
 *
 * The server lists files only, each by its Space-relative path, so a folder is
 * nothing but a shared prefix: an empty directory is not in the listing and is not
 * drawn. At every level the Space Brief comes first, then files, then folders,
 * each alphabetical — the order the flat list had, where a Space that grew
 * directories did not bury its top-level files under them.
 *
 * A folder's `path` is its segments joined with `/`, whatever separator the server
 * used, and never collides with a file's: a folder row has no Destination, and
 * `markActive` must not be able to light one.
 *
 * @returns {{ files: object[], folders: object[] }} the top level; each folder is
 *          `{ name, path, depth, files, folders, all }`, `all` being every file
 *          beneath it at any depth
 */
export function memoryTree(listing) {
  const root = { path: "", depth: -1, files: [], folders: [], all: [] };
  const byPath = new Map([["", root]]);
  for (const file of listing) {
    const segments = file.path.split(/[/\\]/);
    let parent = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const path = segments.slice(0, i + 1).join("/");
      let folder = byPath.get(path);
      if (!folder) {
        folder = { name: segments[i], path, depth: i, files: [], folders: [], all: [] };
        byPath.set(path, folder);
        parent.folders.push(folder);
      }
      folder.all.push(file);
      parent = folder;
    }
    parent.files.push({ ...file, name: segments.at(-1), depth: segments.length - 1 });
  }
  const order = (folder) => {
    folder.files.sort((a, b) => (a.brief !== b.brief ? (a.brief ? -1 : 1) : a.name.localeCompare(b.name)));
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.folders.forEach(order);
  };
  order(root);
  return root;
}

/** Every folder a Space-relative file path is inside, shallowest first, as `memoryTree` names them. */
function foldersAbove(path) {
  const segments = path.split(/[/\\]/).slice(0, -1);
  return segments.map((_, i) => segments.slice(0, i + 1).join("/"));
}

/**
 * Wire the sidebar up.
 *
 * The coupling with the shell is one-way in each direction: the shell calls the
 * returned painters, and the sidebar reports intent through these callbacks.
 * Nothing here reads the shell's `state`.
 *
 * @param {object} options
 * @param {HTMLElement} options.root            the `<nav class="sidebar">`
 * @param {HTMLElement} options.toggle          the ☰ button
 * @param {HTMLElement} [options.backdrop]     the drawer's backdrop on a phone. Tapping
 *        it closes the drawer, and only the drawer: the element exists so the tap does
 *        not also land in the transcript behind it. It holds no state — the stylesheet
 *        reads the drawer's from `.sidebar.hidden` — so this is one listener and nothing
 *        else, and the sidebar still works without it
 * @param {HTMLElement} options.switcher        the Space switcher: its button, the
 *        button's label, and the menu the Space rows are drawn into
 * @param {HTMLElement} options.spaces          container for Space rows, inside the menu
 * @param {HTMLElement} options.conversations   container for Conversation rows
 * @param {HTMLElement} options.modules        container for Module rows
 * @param {HTMLElement} options.memory         container for Memory rows
 * @param {HTMLElement} options.appearance      the bottom bar that opens Appearance
 * @param {(name: string) => void} options.onSelectSpace
 * @param {(space: string, sessionFile: string) => void} options.onOpenConversation
 * @param {() => {space?: string, sessionFile?: string}} options.getActive
 *        the Space and Conversation currently on screen
 * @param {(space: string, sessionFile: string) => Promise<void>|void} options.onActiveConversationDeleted
 *        where to go when the Conversation on screen was the one deleted
 * @param {(file: {path: string}) => void} options.onOpenMemory
 *        a Memory file was picked
 * @param {(module: {name: string, path: string}) => void} options.onOpenModule
 *        a Module was picked — every Module row is a destination
 * @param {(text: string) => void} options.notice  how to tell the owner something failed
 */
export function createSidebar({
  root,
  toggle,
  backdrop,
  switcher,
  spaces: spacesList,
  conversations: conversationsList,
  modules: modulesList,
  memory: memoryList,
  appearance,
  onSelectSpace,
  onOpenConversation,
  getActive,
  onActiveConversationDeleted,
  onOpenMemory,
  onOpenModule,
  notice,
}) {
  /** The open row menu, if any. Only one at a time. */
  let rowMenu;

  /**
   * The rename in progress, if any: `{ cancel }`, closing over the row it is in.
   *
   * Only one at a time, like the row menu, and for the sharper reason: an inline
   * edit replaces a row's label with an input, so two of them would leave a row
   * whose label is a node nothing points at any more. It is also Escape's new
   * innermost layer (`closeTopLayer`), which is what this field is for — the input
   * itself is reachable from the DOM, but "is there a rename open" is not.
   */
  let rename;

  /**
   * The Destination the owner is in: `{ kind: "conversation" | "memory" | "module",
   * path }` (docs/adr/0022).
   *
   * Told to the sidebar by the Shell, never inferred here and never passed into a
   * paint. A Destination is one of the places in a Space the owner can be, only one
   * at a time, and arriving at one leaves the last (CONTEXT.md) — so "which row is
   * lit" has to be one value, or the column can say the owner is in two places. It
   * did: the row was set only by the code path that *opened* something, so leaving a
   * Module left its row lit, and the Conversation row stayed lit underneath the
   * whole time.
   *
   * `path` is undefined for a Conversation that has no session file yet — a new,
   * unsent one — and then nothing is lit, which is correct: there is no row for it.
   */
  let destination = { kind: "conversation", path: undefined };

  /**
   * The Memory listing last drawn, and the Space it was drawn for.
   *
   * The sidebar's one piece of state, and the price of the dot: "Minerva wrote
   * Memory" is a claim about a *change*, and nothing else in the Shell is in a
   * position to make it. Keyed by Space so arriving in a new one is not mistaken
   * for a write — every file in that listing is new to the sidebar, and none of it
   * happened just now.
   */
  let lastMemory = { space: undefined, listing: undefined, files: undefined };

  /**
   * The Memory folders the owner has open, and the closed ones Minerva has written
   * in since, by `memoryTree` path. Both belong to the Space they were drawn for
   * and are cleared when it changes; nothing is kept across a reload, so every
   * folder starts closed, as the section itself does.
   */
  const openFolders = new Set();
  const changedFolders = new Set();

  const spaceButton = switcher?.querySelector("button");
  const spaceLabel = switcher?.querySelector("#space-name");
  const spacesMenu = switcher?.querySelector(".model-picker-menu");

  /** Which list holds which kind of Destination. The whole mapping, in one place. */
  const DESTINATION_LISTS = [
    ["conversation", conversationsList],
    ["module", modulesList],
    ["memory", memoryList],
  ];

  function isActive(kind, path) {
    return destination.kind === kind && destination.path !== undefined && destination.path === path;
  }

  /**
   * Light the row the owner is in, and unlight every other row in the column.
   *
   * Done by toggling a class on rows already in the DOM, so telling the sidebar
   * where the owner is costs no fetch and no repaint — which is what makes it
   * affordable to call on *every* arrival and every departure, including the ones
   * that are only a departure.
   */
  function markActive() {
    for (const [kind, list] of DESTINATION_LISTS) {
      for (const row of list.children) {
        row.classList.toggle("active", isActive(kind, row.dataset.path));
      }
    }
  }

  function closeRowMenu() {
    rowMenu?.remove();
    rowMenu = undefined;
  }

  /** Abandon an open rename, writing nothing. Safe when there is none. */
  function closeRename() {
    rename?.cancel();
  }

  /**
   * Turn a row's label into a text input, in place.
   *
   * An inline edit rather than a dialog, because a Title is one short phrase and a
   * modal for it is heavier than the thing being changed (docs/issues/0053). The
   * three ways out are deliberate and each answers a different failure:
   *
   *  - **Enter commits, and so does blur.** A rename is cheap to redo, and on a phone
   *    tapping away is how the keyboard is dismissed — "I typed it and tapped away and
   *    it vanished" is the worse of the two failures.
   *  - **Escape cancels**, and it reaches here through `closeTopLayer` as well, which
   *    is where the Shell's Escape order is stated.
   *  - **Empty cancels.** It does *not* clear the Title: Minerva writes one once and
   *    the owner changes it, and a held-down backspace must not look like data loss.
   *
   * Every event the input sees is stopped from bubbling, because the row underneath is
   * a Destination: without it the click that lands in the input also opens the
   * Conversation, and Enter would be the row's own keyboard activation — the problem
   * `rowMenuButton` already solves the same way.
   */
  function startRename(space, info, row) {
    const label = row?.querySelector(".grow");
    if (!label) return;
    closeRename();

    const was = label.textContent;
    const input = element("input", "minerva-rename-input");
    input.type = "text";
    input.value = was;
    input.maxLength = TITLE_LIMIT;
    input.setAttribute("aria-label", "Conversation title");
    for (const type of ["click", "keydown", "keyup", "mousedown", "pointerdown", "dblclick"]) {
      input.addEventListener(type, (event) => event.stopPropagation());
    }

    // One exit, however it is reached: the input goes, the label comes back, and
    // `rename` is cleared before anything is sent — so a failed rename is not still
    // an open layer.
    let settled = false;
    const finish = (commit) => {
      if (settled) return;
      settled = true;
      rename = undefined;
      const typed = input.value.trim();
      input.replaceWith(label);
      if (!commit || !typed || typed === was) return;
      void commitRename(space, info, label, typed);
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));

    rename = { cancel: () => finish(false) };
    label.replaceWith(input);
    input.focus();
    input.select();
  }

  /**
   * Send the rename, and keep the row honest about whether it happened.
   *
   * The label is moved first, so the row says what the owner typed the moment they
   * commit — and put back exactly as it was if the call fails, with the reason in the
   * transcript rather than in a row that quietly claims a Title it does not have.
   *
   * On success the list is re-read rather than left on the optimistic label: the
   * server may have truncated the Title, and the listing is what the row is drawn
   * from everywhere else.
   */
  async function commitRename(space, info, label, title) {
    const was = label.textContent;
    label.textContent = title;
    try {
      await requestRename(space, info.path, title);
    } catch (error) {
      label.textContent = was;
      notice(`could not rename: ${error?.message ?? error}`);
      return;
    }
    await refreshConversations(space);
  }

  /**
   * Open the Space menu.
   *
   * Also the way out of a half-finished close: reopening while the close
   * animation is still running must stop the hide that animation ends with, so
   * `closing` is dropped here rather than by the close.
   */
  function openSpaces() {
    spacesMenu?.classList.remove("hidden", "closing");
    spaceButton?.setAttribute("aria-expanded", "true");
    setTimeout(() => document.addEventListener("click", closeSpaces, { once: true }));
  }

  /**
   * Close the Space menu. Safe when it is already closed.
   *
   * The close animation ends in `hidden`, so the menu is still on screen until
   * it finishes — but only when there really is one. `animationName` is how that
   * is asked: it is `none` wherever the stylesheet gives no animation, whether
   * because the runtime ignores them (jsdom, where a test would otherwise wait
   * for an event that never comes) or because the owner asked for reduced
   * motion. Both hide at once.
   */
  function closeSpaces() {
    if (!spacesMenu || spacesMenu.classList.contains("hidden")) return;
    spaceButton?.setAttribute("aria-expanded", "false");
    const animation = window.getComputedStyle(spacesMenu).animationName;
    if (!animation || animation === "none") {
      spacesMenu.classList.add("hidden");
      return;
    }
    spacesMenu.classList.add("closing");
    const done = (event) => {
      // Reopened mid-flight: `closing` was dropped, so the hide is not ours to do.
      if (!spacesMenu.classList.contains("closing")) return;
      if (event && event.target !== spacesMenu) return;
      spacesMenu.classList.remove("closing");
      spacesMenu.classList.add("hidden");
    };
    spacesMenu.addEventListener("animationend", done, { once: true });
    setTimeout(done, 300); // the animation not firing must not leave the menu open
  }

  function closeOnMobile() {
    if (window.matchMedia(MOBILE).matches) root.classList.add("hidden");
  }

  /**
   * Make a section's header collapse it, and say when it was expanded.
   *
   * `.section.collapsed` is the lifted stylesheet's own rule, and it hides every
   * direct child of the section except the header — which is why each list stays a
   * single container element rather than rows appended to the section itself.
   *
   * Nothing is remembered across a reload. Memory opens collapsed every time on
   * purpose: the only preference worth persisting here would be the one that lets
   * the quiet default be lost.
   */
  function wireCollapse(section, onExpand) {
    const header = section?.querySelector(".section-header-flex");
    if (!header) return;
    const flip = () => {
      const collapsed = section.classList.toggle("collapsed");
      header.querySelector(".section-collapse-btn")?.setAttribute("aria-expanded", String(!collapsed));
      if (!collapsed) onExpand?.();
    };
    header.addEventListener("click", flip);
    header.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        flip();
      }
    });
  }

  /**
   * The per-row menu button.
   *
   * Zero width until the row is hovered, and permanently visible where there is no
   * hover — Odysseus's `.hamburger` idiom, in place of its own rule hiding this
   * outright below 768px in favour of a swipe. That gesture is a separate slice
   * (docs/issues/0003) and until it lands this is the only way to delete a
   * Conversation on a phone, so "the pointer-fine route" was the whole route.
   */
  function rowMenuButton(space, info) {
    const button = element("button", "session-menu-btn", "⋯");
    button.type = "button";
    button.title = "Conversation actions";
    button.setAttribute("aria-label", `Actions for ${conversationLabel(info)}`);
    button.addEventListener("click", (event) => {
      // Without this the click also opens the Conversation underneath.
      event.stopPropagation();
      openRowMenu(button, space, info);
    });
    return button;
  }

  function openRowMenu(anchor, space, info) {
    const reopening = rowMenu?.dataset.for === info.path;
    closeRowMenu();
    if (reopening) return;

    const menu = element("div", "dropdown session-dropdown-menu show");
    menu.dataset.for = info.path;

    /** One item, wired the same way twice: a click and the keyboard. */
    const item = (className, text, act) => {
      const entry = element("div", className, text);
      entry.setAttribute("role", "button");
      entry.tabIndex = 0;
      entry.addEventListener("click", act);
      entry.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") act();
      });
      return entry;
    };

    // Rename sits above Delete and is not destructive-styled: it is the one of the
    // two the owner will reach for, and nothing about it is irreversible.
    const rowFor = anchor.closest(".list-item");
    menu.append(
      item("dropdown-item", "Rename conversation", () => {
        closeRowMenu();
        startRename(space, info, rowFor);
      }),
      item("dropdown-item dropdown-item-danger", "Delete conversation", () => {
        closeRowMenu();
        void confirmDelete(space, info);
      }),
    );
    document.body.append(menu);

    // Fixed-position dropdown: anchored to the button, clamped to the viewport.
    const box = anchor.getBoundingClientRect();
    menu.style.right = "auto";
    menu.style.left = `${Math.min(box.left, window.innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.min(box.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
    rowMenu = menu;

    // Anything else the owner does closes it.
    setTimeout(() => document.addEventListener("click", closeRowMenu, { once: true }));
    window.addEventListener("resize", closeRowMenu, { once: true });
    conversationsList.addEventListener("scroll", closeRowMenu, { once: true });
  }

  /**
   * Confirm, then delete. Nothing is destroyed before the confirm resolves true.
   *
   * The dialog says Memory is untouched because that is the surprising half: the
   * Conversation goes, the files Minerva wrote during it stay (docs/adr/0006).
   */
  async function confirmDelete(space, info) {
    const confirmed = await confirmAction({
      title: "Delete this conversation?",
      message:
        `“${conversationLabel(info)}”\n\n` +
        "This cannot be undone — there is no trash to recover it from. " +
        "Files Minerva already wrote in this Space are not removed.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;

    try {
      await requestDelete(space, info.path);
    } catch (error) {
      notice(`could not delete: ${error?.message ?? error}`);
      return;
    }

    const active = getActive();
    if (active.space === space && active.sessionFile === info.path) {
      await onActiveConversationDeleted(space, info.path);
    } else await refreshConversations(space);
  }

  /**
   * Draw the Space list, and name the Space in the switcher's button.
   *
   * The button is the only permanent statement of which Space is open; the rows
   * exist to change it. Choosing one closes the menu, and on a phone the drawer
   * with it — a Space change lands on a Conversation, which is behind the drawer.
   */
  function paintSpaces(spaces, active) {
    if (spaceLabel) spaceLabel.textContent = active ?? "—";
    spacesList.replaceChildren(
      ...spaces.map((space) =>
        listRow(space.name, {
          active: space.name === active,
          dimmed: !space.hasBrief,
          onClick: () => {
            closeSpaces();
            closeOnMobile();
            onSelectSpace(space.name);
          },
        }),
      ),
    );
  }

  /** Draw a Space's Conversations. Which one is lit is `showDestination`'s business. */
  function paintConversations(space, conversations) {
    // A repaint replaces every row, so an open rename would lose its input and leave
    // Escape with a layer it can no longer close. Cancelled rather than carried: the
    // listing that provoked the repaint is newer than whatever is half-typed.
    closeRename();
    conversationsList.replaceChildren(
      ...conversations.map((info) =>
        listRow(conversationLabel(info), {
          active: isActive("conversation", info.path),
          className: "session-item",
          path: info.path,
          onClick: () => onOpenConversation(space, info.path),
          trailing: rowMenuButton(space, info),
        }),
      ),
    );
  }

  /**
   * Re-read a Space's Conversations from the server and draw them.
   *
   * Guarded like its two neighbours: callers invoke this as `void`, so an
   * unguarded throw reached the owner as a raw `unhandledrejection` banner across
   * the top of the app rather than as a line in the transcript (docs/issues/0039).
   * An empty list would be worse still — it says the Space has no Conversations,
   * which is a different and stronger claim than "this could not be listed" — so
   * on a failure the rows already drawn stay, and the caller is told it failed.
   */
  async function refreshConversations(space) {
    try {
      paintConversations(space, await fetchConversations(space));
      return true;
    } catch (error) {
      notice(`could not list conversations: ${error?.message ?? error}`);
      return false;
    }
  }

  /**
   * Draw a Space's Modules.
   *
   * **Every row is a destination.** The predecessor of this list had inert rows —
   * a Module was instructions for a Model, and only the few with a `PANEL.html`
   * could be opened — and the rule is gone with it: a Module is a mini-app, so
   * clicking it opens the app (docs/adr/0016).
   *
   * A row is the Module's name and nothing else. Its description is not drawn
   * here — a second line on every row makes the list harder to scan — and not as a
   * hover title either, which a touch device never shows; the open Module's bar
   * carries it instead. There is deliberately nothing here that
   * edits or removes a Module: it is files in the Space, written by Minerva in a
   * turn, and the same argument Memory records applies.
   *
   * **This is the one funnel.** A Space change, opening a Module, the server's
   * end-of-turn push and the demo's canned list all arrive here, so this is the one
   * place a Module row is drawn. Nothing outside the sidebar watches the list any
   * more: the composer's completion did until docs/issues/0054 took Module rows out
   * of the `/` popup, and `onModulesPainted` went with it.
   */
  function paintModules(modules) {
    modulesList.replaceChildren(
      ...modules.map((module) =>
        listRow(module.name, {
          active: isActive("module", module.path),
          className: "minerva-module-item",
          path: module.path,
          onClick: () => {
            closeOnMobile();
            onOpenModule(module);
          },
        }),
      ),
    );
  }

  /**
   * Re-read a Space's Modules from the server and draw them.
   *
   * Called on a Space change, and on opening a Module. A Turn that changes them is
   * *not* this: the server broadcasts the new list on the socket and `app.js` paints
   * from that frame, so nothing here polls and nothing re-fetches per settled Turn
   * (docs/adr/0018).
   *
   * Returns what was painted, so a caller that has to *decide* something from the
   * list — restoring a remembered Module at boot, docs/issues/0035 — works from the
   * same listing the sidebar drew rather than a second one. Two fetches is how the
   * open Module and the active row come to disagree (docs/issues/0012); a paint that
   * cannot be told which row is active cannot disagree with anything (docs/adr/0022).
   * `[]` on a failure, which is already said in the transcript.
   */
  async function refreshModules(space) {
    try {
      const modules = await fetchModules(space);
      paintModules(modules);
      return modules;
    } catch (error) {
      // An empty section would claim the Space has no Modules, which is a
      // different and worse statement than "this could not be listed".
      notice(`could not list modules: ${error?.message ?? error}`);
      return [];
    }
  }

  /**
   * Draw a Space's Memory.
   *
   * Drawn as folders, closed until the owner opens one (`memoryTree` has the
   * order). Every file row is a destination, like a Module's: a Memory file is
   * something to read, and reading it is the only thing offered. A folder row is
   * not a destination; it only folds. There is deliberately no
   * control here that edits or deletes one — Memory is agent-curated
   * (docs/adr/0002), and this list is the owner's way of checking what it says,
   * which is the safeguard ADR 0005 leaves them.
   *
   * The Space Brief is in the list and marked. It is not Memory (CONTEXT.md keeps
   * the terms apart) but it is in the same directory, it is the file most worth
   * reading, and a separate one-row section for it would say less.
   *
   * An Attachment is marked for the same reason and with the opposite emphasis:
   * it is in the directory, it is not Memory — the owner wrote it, not Minerva
   * (docs/adr/0014) — and the owner needs to be able to see that what they sent
   * arrived.
   *
   * Every class here is prefixed. `memory-item` was not, and `.memory-item` is
   * Odysseus's card in its own Memory modal — a border, a radius, a tint and a
   * 200px cap — so every Memory row was silently drawn as a card while every
   * Conversation was a flat row, which is most of why this list dominated the
   * sidebar (docs/adr/0021).
   */
  function paintMemory(files) {
    // Arriving in a file reveals it: the lit row is never inside a closed folder.
    if (destination.kind === "memory" && destination.path) revealFolders(destination.path);
    const tree = memoryTree(files);
    const rows = [];
    const draw = (folder) => {
      for (const file of folder.files) rows.push(memoryFileRow(file));
      for (const child of folder.folders) {
        rows.push(memoryFolderRow(child));
        draw(child);
      }
    };
    draw(tree);
    memoryList.replaceChildren(...rows);
    applyFolders();
  }

  /** One Memory file: a Destination, named by its own name now that its folder is above it. */
  function memoryFileRow(file) {
    const row = listRow(file.name, {
      active: isActive("memory", file.path),
      className: `minerva-memory-item${file.brief ? " minerva-memory-brief" : ""}${file.attachment ? " minerva-memory-attachment" : ""}`,
      path: file.path,
      onClick: () => {
        closeOnMobile();
        onOpenMemory(file);
      },
    });
    row.style.setProperty("--minerva-depth", String(file.depth));
    row.dataset.parent = foldersAbove(file.path).at(-1) ?? "";
    // Which of these is current is the question a list of files has to
    // answer, and it is why the size and the age are on the row.
    const meta = element(
      "span",
      "minerva-memory-meta",
      [formatBytes(file.bytes), formatWhen(file.modified)].filter(Boolean).join(" · "),
    );
    if (file.brief) {
      const marker = element("span", "minerva-memory-brief-marker", "§");
      marker.title = "Space Brief: standing instructions, given to Minerva every Conversation";
      row.append(marker);
    }
    if (file.attachment) row.append(attachmentMarker());
    row.append(meta);
    return row;
  }

  function attachmentMarker() {
    const marker = element("span", "minerva-memory-attachment-marker", "📎");
    marker.title = "Attachment: a file you gave Minerva, not something it decided to remember";
    return marker;
  }

  /**
   * One folder: not a Destination, only a way to fold its contents away.
   *
   * No `data-path`, so `markActive` never lights it. It says how many files are
   * beneath it and when the newest of them was written — the age is what answers
   * "has Minerva been writing in here" while it is closed. A folder holding only
   * Attachments carries the 📎 too, so a closed `attachments/` still says whose
   * files are in it.
   */
  function memoryFolderRow(folder) {
    const row = element("div", "list-item minerva-memory-item minerva-memory-folder");
    row.dataset.folder = folder.path;
    row.dataset.parent = foldersAbove(folder.path).at(-1) ?? "";
    row.style.setProperty("--minerva-depth", String(folder.depth));
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.append(chevron(), element("span", "grow", folder.name));
    if (folder.all.every((file) => file.attachment)) row.append(attachmentMarker());
    const newest = folder.all.reduce((latest, file) => (file.modified > latest ? file.modified : latest), "");
    const count = `${folder.all.length} ${folder.all.length === 1 ? "file" : "files"}`;
    row.append(element("span", "minerva-memory-meta", [count, formatWhen(newest)].filter(Boolean).join(" · ")));
    const flip = () => {
      if (openFolders.has(folder.path)) openFolders.delete(folder.path);
      else {
        openFolders.add(folder.path);
        changedFolders.delete(folder.path);
      }
      applyFolders();
    };
    row.addEventListener("click", flip);
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        flip();
      }
    });
    return row;
  }

  /** Open every folder a file is inside, and clear their dots: the owner is looking. */
  function revealFolders(path) {
    for (const folder of foldersAbove(path)) {
      openFolders.add(folder);
      changedFolders.delete(folder);
    }
  }

  /**
   * Make the drawn rows agree with `openFolders` and `changedFolders`.
   *
   * The DOM stays one flat list of rows, in tree order, so `markActive` and the
   * stylesheet's `.section` rules see the same single container they always did; a
   * row inside a closed folder is only `hidden`. Rows arrive parent-first, so a
   * row's parent has already been decided when the row is.
   */
  function applyFolders() {
    const shown = new Map([["", true]]);
    for (const row of memoryList.children) {
      const visible = shown.get(row.dataset.parent ?? "") ?? true;
      row.hidden = !visible;
      const folder = row.dataset.folder;
      if (folder === undefined) continue;
      const open = openFolders.has(folder);
      shown.set(folder, visible && open);
      row.setAttribute("aria-expanded", String(open));
      row.classList.toggle("open", open);
      const dot = row.querySelector(".minerva-memory-folder-dot");
      if (changedFolders.has(folder) && !open) {
        if (!dot) {
          const mark = element("span", "minerva-memory-folder-dot");
          mark.title = "Minerva wrote Memory in here";
          row.querySelector(".grow")?.after(mark);
        }
      } else dot?.remove();
    }
  }

  /** What a Memory listing looks like, for deciding whether it moved. */
  function fingerprint(files) {
    return files.map((file) => `${file.path}|${file.bytes}|${file.modified}`).join("\n");
  }

  /**
   * Put a dot on every closed folder whose contents differ from the last listing.
   *
   * The header's rule one level down: a closed folder hides a write as surely as a
   * collapsed section does. A folder that is new counts as changed; a folder that
   * is gone is simply not drawn. Nothing on the first listing for a Space, which is
   * arrival rather than a write. The dot stays through later listings until the
   * folder is opened.
   */
  function markFoldersChanged(space, files) {
    if (lastMemory.space !== space || lastMemory.files === undefined) return;
    const before = memoryTree(lastMemory.files);
    const after = memoryTree(files);
    const prints = (root) => {
      const all = new Map();
      const walk = (folder) => {
        for (const child of folder.folders) {
          all.set(child.path, fingerprint(child.all));
          walk(child);
        }
      };
      walk(root);
      return all;
    };
    const was = prints(before);
    for (const [path, print] of prints(after)) {
      if (was.get(path) !== print && !openFolders.has(path)) changedFolders.add(path);
    }
  }

  /**
   * Put a dot on the Memory header when this listing differs from the last one.
   *
   * Memory is collapsed at rest, so a Turn that writes it would otherwise leave no
   * mark anywhere in the Shell — and "nothing yet" and "we are not showing you
   * this" must not look the same (docs/issues/0019). A size and a timestamp are in
   * the listing, so a rewrite that leaves the file count alone still counts as a
   * change.
   *
   * Nothing happens on the first listing for a Space, or while the section is open:
   * the first is arrival rather than a write, and the second is already visible.
   */
  function markMemoryChanged(space, files) {
    const listing = fingerprint(files);
    const changed = lastMemory.space === space && lastMemory.listing !== undefined && lastMemory.listing !== listing;
    lastMemory = { space, listing, files };
    const section = memoryList.closest(".section");
    if (!section?.classList.contains("collapsed")) return;
    const title = section.querySelector(".section-title");
    if (changed && !title?.querySelector(".sidebar-notif-dot")) {
      const dot = element("span", "sidebar-notif-dot");
      dot.title = "Minerva wrote Memory";
      title?.append(dot);
    }
  }

  /**
   * Re-read a Space's Memory from the server and draw it.
   *
   * Called on a Space change and at the end of every turn, because a turn is when
   * Minerva writes Memory (docs/issues/0019). One listing per settled turn, no
   * filesystem watching.
   *
   * Which folders are open is kept across these repaints and forgotten on a Space
   * change, as it is on a reload: the owner's folding survives Minerva writing, and
   * nothing more.
   */
  async function refreshMemory(space) {
    try {
      const files = await fetchMemory(space);
      if (lastMemory.space !== space) {
        openFolders.clear();
        changedFolders.clear();
      }
      markFoldersChanged(space, files);
      paintMemory(files);
      // After the paint, so the dot is decided against a section whose collapsed
      // state is settled, and only ever from a listing that actually arrived.
      markMemoryChanged(space, files);
    } catch (error) {
      // An empty section would claim the Space remembers nothing, which is a
      // different and worse statement than "this could not be listed".
      notice(`could not list memory: ${error?.message ?? error}`);
    }
  }

  toggle.addEventListener("click", () => root.classList.toggle("hidden"));
  // Tapping outside the drawer closes it. `closeOnMobile` rather than `add("hidden")`
  // because the backdrop is only ever hit on a phone, and that is the one function
  // that says what "closed" means there.
  backdrop?.addEventListener("click", closeOnMobile);
  if (!window.matchMedia(MOBILE).matches) root.classList.remove("hidden");

  // The switcher: the button opens the menu, anything else closes it. Same shape
  // as the row menu, and for the same reason — one open dropdown at a time.
  spaceButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (spacesMenu.classList.contains("hidden")) openSpaces();
    else closeSpaces();
  });

  // Conversations and Modules collapse because a section that cannot is a section
  // the owner has to scroll past; Memory starts collapsed and clears its dot when
  // opened, which is the whole of what the dot promised.
  wireCollapse(conversationsList.closest(".section"));
  wireCollapse(modulesList.closest(".section"));
  wireCollapse(memoryList.closest(".section"), () =>
    memoryList.closest(".section")?.querySelector(".section-title .sidebar-notif-dot")?.remove(),
  );

  // Appearance is the Shell's, not a Space's: a trigger on the pinned bottom bar
  // rather than a section stacked among the Space's Destinations (CONTEXT.md).
  mountAppearance(appearance);

  return {
    paintSpaces,
    paintConversations,
    refreshConversations,
    paintModules,
    refreshModules,
    paintMemory,
    refreshMemory,
    closeOnMobile,

    /**
     * Say which Destination the owner is in, and light exactly that row.
     *
     * The Shell's only way to move the highlight, and the only thing that decides
     * it. Called on every arrival *and every departure* — the departures are the
     * half that used to be missing, which is why a Module stayed lit after Back.
     *
     * `{ kind: "conversation", path: undefined }` for an unsent Conversation: it
     * has no row yet, so nothing is lit and nothing is wrong.
     */
    showDestination(next) {
      destination = next?.kind ? next : { kind: "conversation", path: undefined };
      if (destination.kind === "memory" && destination.path && foldersAbove(destination.path).some((f) => !openFolders.has(f))) {
        revealFolders(destination.path);
        applyFolders();
      }
      markActive();
    },

    /**
     * Escape's share of the work: close the innermost thing the owner opened,
     * and say whether there was one.
     *
     * The confirm overlay owns Escape while it is up (confirm.js) and a pending
     * Question is never dismissed this way, so neither appears here.
     *
     * A rename is the **innermost** layer, ahead of the row menu it was opened from:
     * it is the last thing the owner opened, and Escape cancels it — writing nothing,
     * which is the one way out of a rename that keeps the old Title.
     */
    closeTopLayer() {
      if (rename) {
        closeRename();
        return true;
      }
      if (rowMenu) {
        closeRowMenu();
        return true;
      }
      if (spacesMenu && !spacesMenu.classList.contains("hidden")) {
        closeSpaces();
        return true;
      }
      if (!root.classList.contains("hidden")) {
        closeOnMobile();
        return true;
      }
      return false;
    },
  };
}
