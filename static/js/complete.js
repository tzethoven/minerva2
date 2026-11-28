/**
 * Naming one of Minerva's Skills in the composer.
 *
 * Typing `/` at the start of the composer lists the Skills Minerva has; picking one
 * replaces the `/name` with a plain sentence the owner can then edit, extend or
 * delete before sending.
 *
 * There is no command language here and there is not going to be one, and that
 * constraint is the reason this is allowed rather than an exception to it
 * (docs/adr/0024). This holds no behaviour of its own: its only output is text in a
 * textarea. Nothing new goes on the wire, and the transcript therefore shows exactly
 * what the Model was told — which is what docs/issues/0012 rejected two designs for
 * breaking.
 *
 * **It listed the Space's Modules until docs/issues/0054**, and no longer does. A
 * Module is a Destination the owner opens from the sidebar in one tap, and its
 * `MODULE.md` is already in the system prompt of every Conversation in that Space, so
 * the sentence contributed a path the Model could derive anyway. A Skill is the
 * opposite case: only its name and description reach the prompt, the body is read on
 * demand, and nothing else in the interface says it exists. Losing the Module rows is
 * also what makes this popup Space-independent — it is Minerva's own list, the same
 * everywhere, fetched once.
 *
 * The popup markup uses Odysseus's `.slash-autocomplete-popup` classes, which are
 * already in `static/style.css`, and its anchoring is lifted from that file's
 * `_position` — above the composer when there is room, below when there is not. Text
 * still goes in through `textContent` even though a Skill's text is Minerva's own:
 * the code path stays the one that was safe for a Space's.
 */

/** Only a `/word` that is the whole composer content opens the popup. */
const TRIGGER = /^\/(\S*)$/;

/**
 * What picking a Skill puts in the composer.
 *
 * A Skill is instructions, not a control: what the pick has to produce is something
 * the **Model** can act on, and then whatever the owner goes on to type — the
 * sentence ends mid-thought on purpose, because the cursor lands after it and they
 * keep typing.
 *
 * **The Skill's own `sentence` when it has one** (`src/skills.ts`), because for some
 * Skills the sentence *is* the invocation: `grill-me` says "Grill me on this: ", and
 * "Use the grill-me Skill for this: " would be a stilted paraphrase of what the owner
 * would have typed in four words. The fallback is that generic form, so a Skill that
 * declares nothing still works.
 *
 * Asserted literally in `test/complete.test.js`, both forms. This is what the Model
 * receives and what the transcript shows, so it is a contract rather than a detail.
 */
export function skillSentence(skill) {
  return skill.sentence || `Use the ${skill.name} Skill for this: `;
}

/**
 * Which Skills a query offers, in the order the popup shows them.
 *
 * Matched on the name only, and case-insensitively. Not on the description: a
 * description is a sentence, so matching it makes a row appear for a word the owner
 * cannot see in the list, which reads as a bug. Given order is kept otherwise, and
 * that order is pi's — `bundledSkills()` returns the order the loader resolves in, so
 * the first row is the Skill that would actually win a name collision.
 */
export function matchSkills(skills, query) {
  const needle = query.toLowerCase();
  if (needle === "") return [...skills];
  const starts = [];
  const contains = [];
  for (const skill of skills) {
    const name = skill.name.toLowerCase();
    // A prefix match is what the owner is most likely typing towards.
    if (name.startsWith(needle)) starts.push(skill);
    else if (name.includes(needle)) contains.push(skill);
  }
  return [...starts, ...contains];
}

/**
 * Mount the completion popup over a composer.
 *
 * @param {object} options
 * @param {HTMLTextAreaElement} options.textarea the composer
 * @param {() => void} [options.onChange] called after an insert, for autosize
 */
export function createCompletion({ textarea, onChange }) {
  /** Minerva's own Skills, as `/api/capabilities` reported them. */
  let skills = [];
  let matches = [];
  let selected = 0;
  let popup;

  const isOpen = () => Boolean(popup) && popup.style.display === "block";

  function ensurePopup() {
    if (popup) return popup;
    popup = document.createElement("div");
    popup.className = "slash-autocomplete-popup";
    popup.id = "skill-completion";
    popup.setAttribute("role", "listbox");
    popup.setAttribute("aria-label", "Skills");
    // A tap on a row must not take focus off the composer first: the insert
    // goes into the textarea, and a blurred textarea on a phone closes the
    // keyboard and scrolls the page.
    popup.addEventListener("pointerdown", (event) => event.preventDefault());
    document.body.append(popup);
    return popup;
  }

  /** Anchored to the composer: above it when there is room, below when not. */
  function position() {
    const box = textarea.getBoundingClientRect();
    const maxHeight = Math.min(window.innerHeight * 0.5, 360);
    popup.style.maxHeight = `${maxHeight}px`;
    popup.style.left = `${Math.round(box.left)}px`;
    popup.style.width = `${Math.max(240, Math.round(Math.min(box.width, 520)))}px`;
    if (box.top > maxHeight + 20) {
      popup.style.bottom = `${window.innerHeight - box.top + 6}px`;
      popup.style.top = "";
    } else {
      popup.style.top = `${box.bottom + 6}px`;
      popup.style.bottom = "";
    }
  }

  function draw() {
    const rows = matches.map((skill, index) => {
      const row = document.createElement("div");
      row.className = index === selected ? "slash-ac-row slash-ac-row-sel" : "slash-ac-row";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", index === selected ? "true" : "false");
      row.dataset.skill = skill.name;

      const token = document.createElement("span");
      token.className = "slash-ac-token";
      token.textContent = `/${skill.name}`;
      row.append(token);

      if (skill.description) {
        const help = document.createElement("span");
        help.className = "slash-ac-help";
        help.textContent = skill.description;
        row.append(help);
      }

      // `pointerup` rather than `click`: the pointerdown above is prevented to
      // keep the composer focused, and on touch that is enough to stop a click
      // ever being synthesised.
      row.addEventListener("pointerup", () => insert(skill));
      row.addEventListener("pointermove", () => {
        if (selected === index) return;
        selected = index;
        draw();
      });
      return row;
    });

    const heading = document.createElement("div");
    heading.className = "slash-ac-cat";
    heading.textContent = "Skills";
    popup.replaceChildren(heading, ...rows);
    // Optional-called: jsdom has no layout and no `scrollIntoView`, and keeping
    // the selected row visible is not worth a test double.
    rows[selected]?.scrollIntoView?.({ block: "nearest" });
  }

  function show() {
    ensurePopup();
    popup.style.display = "block";
    draw();
    position();
    textarea.setAttribute("aria-expanded", "true");
  }

  /**
   * Close, leaving the composer exactly as it is.
   *
   * Every exit is this one: cancelling never rewrites the text, so a message
   * that legitimately starts with a slash is only ever a keystroke away from
   * being sent literally. Returns whether there was anything open, which is
   * what Escape needs to know.
   */
  function close() {
    if (!isOpen()) return false;
    popup.style.display = "none";
    textarea.setAttribute("aria-expanded", "false");
    return true;
  }

  function insert(skill) {
    textarea.value = skillSentence(skill);
    close();
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
    onChange?.();
  }

  /** Re-read the composer and open, refilter or close accordingly. */
  function refresh() {
    const trigger = TRIGGER.exec(textarea.value);
    if (!trigger) {
      close();
      return;
    }
    matches = matchSkills(skills, trigger[1]);
    // A query nothing matches shows no popup at all: an empty one is a dead end
    // that has to be dismissed, and it hides the transcript behind it while
    // saying nothing.
    if (matches.length === 0) {
      close();
      return;
    }
    selected = 0;
    show();
  }

  textarea.addEventListener("input", refresh);
  textarea.addEventListener("blur", () => close());
  window.addEventListener("resize", () => {
    if (isOpen()) position();
  });

  return {
    /**
     * Minerva's own Skills, from `/api/capabilities`.
     *
     * Called **once**, at boot. A Skill is a file in the image rather than in a
     * Space, so the list is the same in every Space and cannot change while the
     * process runs — there is nothing to refresh, and nothing to follow when a Turn
     * settles or the owner changes Space (docs/adr/0024). That is the whole
     * difference from the Modules this used to list.
     */
    setSkills(list) {
      skills = Array.isArray(list) ? list : [];
      // Open while the list arrived: refilter rather than leave it stale.
      if (isOpen()) refresh();
    },

    isOpen,
    close,

    /**
     * The keys the popup owns while it is open, and none while it is not.
     *
     * Called from the composer's own keydown handler rather than registered as
     * a second listener on the same element, because the order matters: Enter
     * picks a Skill here and sends the message there, and listener order is
     * not something to leave to which module was imported first.
     *
     * Returns true when the key was consumed. Propagation is stopped too, since
     * Escape reaches `document` otherwise and closes the sidebar as well.
     */
    handleKeydown(event) {
      if (!isOpen()) return false;
      const keys = {
        ArrowDown: () => {
          selected = (selected + 1) % matches.length;
          draw();
        },
        ArrowUp: () => {
          selected = (selected - 1 + matches.length) % matches.length;
          draw();
        },
        Enter: () => insert(matches[selected]),
        Tab: () => insert(matches[selected]),
        Escape: () => close(),
      };
      const act = keys[event.key];
      if (!act) return false;
      event.preventDefault();
      event.stopPropagation();
      act();
      return true;
    },
  };
}
