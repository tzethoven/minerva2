/**
 * One node, with a class and some text.
 *
 * Three lines that six files were writing by hand — `render.js` had this exact
 * helper and kept it private, so everything else rebuilt it, and `confirm.js`
 * spent about thirty-five lines building eleven nodes (docs/issues/0040).
 *
 * **Three arguments, deliberately.** Growing this into
 * `element(tag, { class, text, attrs, on, children })` is a mini-framework, which
 * is the thing a buildless frontend declined to have: the moment a node needs an
 * attribute, a listener or children, the calling code says so in its own terms and
 * reads better for it. `listRow` in `sidebar.js` is the correct next level up —
 * domain shaped rather than generic — and stays where it is.
 */
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
