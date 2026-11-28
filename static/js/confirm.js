/**
 * The confirm overlay.
 *
 * One promise-returning helper over the styled confirm dialog already in the
 * lifted stylesheet (`#styled-confirm-overlay`, `.styled-confirm-box`). Delete is
 * the one act destructive enough to need it, so it stays a small helper rather
 * than inline markup in the place that needed it.
 *
 * `.minerva-dialog` carries the backdrop and the pointer events, because the lifted
 * `.modal` is a tool-window overlay and provides neither (docs/adr/0021). This
 * dialog happened to work anyway — Odysseus re-adds both in its own
 * `#styled-confirm-overlay` rule — and that accident is precisely why the same
 * markup in Appearance did not. One class, so the next dialog does not depend on
 * which id it borrowed.
 *
 * Resolves true when confirmed and false for every way out: Cancel, the ×, the
 * backdrop, and Escape. The caller does nothing destructive until it gets true.
 */

import { element } from "./dom.js";

const OVERLAY_ID = "styled-confirm-overlay";

/**
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.message shown as written; newlines are kept
 * @param {string} [options.confirmLabel]
 * @param {boolean} [options.destructive] red confirm button, for irreversible acts
 * @returns {Promise<boolean>}
 */
export function confirmAction({ title, message, confirmLabel = "Confirm", destructive = false }) {
  // The overlay is identified by id in the stylesheet, so there can only be one.
  document.getElementById(OVERLAY_ID)?.remove();

  const overlay = element("div", "modal minerva-dialog");
  overlay.id = OVERLAY_ID;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  const box = element("div", "modal-content styled-confirm-box");

  const header = element("div", "modal-header");
  const close = element("button", "modal-close");
  close.type = "button";
  close.setAttribute("aria-label", "Cancel");
  header.append(element("h4", "", title), close);

  const body = element("div", "modal-body");
  body.append(element("p", "", message));

  const footer = element("div", "modal-footer");
  const cancel = element("button", "confirm-btn confirm-btn-secondary", "Cancel");
  cancel.type = "button";
  const confirm = element(
    "button",
    `confirm-btn ${destructive ? "confirm-btn-danger" : "confirm-btn-primary"}`,
    confirmLabel,
  );
  confirm.type = "button";
  footer.append(cancel, confirm);

  box.append(header, body, footer);
  overlay.append(box);
  document.body.append(overlay);
  confirm.focus();

  return new Promise((resolve) => {
    const settle = (answer) => {
      document.removeEventListener("keydown", onKeydown, true);
      overlay.remove();
      resolve(answer);
    };
    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        settle(false);
      }
    };
    document.addEventListener("keydown", onKeydown, true);
    confirm.addEventListener("click", () => settle(true));
    cancel.addEventListener("click", () => settle(false));
    close.addEventListener("click", () => settle(false));
    // Only the backdrop itself; a click inside the box must not dismiss it.
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) settle(false);
    });
  });
}
