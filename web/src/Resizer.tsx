/**
 * Resizable panes: a handle on the left edge of the middle and right panes, dragged to set the
 * width of the pane on its left (the sidebar) or of the right pane itself. Widths are kept per
 * device, like Appearance, and a double-click puts one back. Not on a phone, where each pane is
 * the whole screen.
 */

import { useCallback, useEffect, useState } from "react";

const KEY = "minerva-panes";
export const DEFAULTS = { side: 270, right: 560 };
type Widths = typeof DEFAULTS;

const load = (): Widths => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
};

/** The widths, clamped so the conversation always keeps at least 360px. */
export function usePaneWidths() {
  const [widths, setWidths] = useState(load);
  const set = useCallback((pane: keyof Widths, width: number | undefined) => {
    setWidths((current) => {
      const next = { ...current, [pane]: width ?? DEFAULTS[pane] };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private browsing: the width applies until the page closes.
      }
      return next;
    });
  }, []);
  const clamp = (w: Widths): Widths => {
    const side = Math.min(Math.max(w.side, 180), 520);
    const right = Math.min(Math.max(w.right, 300), Math.max(300, innerWidth - side - 360));
    return { side, right };
  };
  const [, redraw] = useState(0);
  useEffect(() => {
    const onResize = () => redraw((n) => n + 1);
    addEventListener("resize", onResize);
    return () => removeEventListener("resize", onResize);
  }, []);
  return { widths: clamp(widths), set };
}

/**
 * `from` is how the width follows the pointer: the sidebar grows as the handle moves right, the
 * right pane as it moves left.
 */
export function Resizer({ width, grows, onChange, label }: { width: number; grows: "right" | "left"; onChange: (w: number | undefined) => void; label: string }) {
  return (
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      onDoubleClick={() => onChange(undefined)}
      onPointerDown={(e) => {
        e.preventDefault();
        const handle = e.currentTarget;
        handle.setPointerCapture(e.pointerId);
        const start = e.clientX;
        document.body.classList.add("resizing");
        const move = (m: PointerEvent) => onChange(width + (grows === "right" ? m.clientX - start : start - m.clientX));
        const up = () => {
          document.body.classList.remove("resizing");
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
      }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
        if (step) onChange(width + (grows === "right" ? step : -step));
      }}
      tabIndex={0}
    />
  );
}
