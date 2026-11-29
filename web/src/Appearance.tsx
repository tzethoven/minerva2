/**
 * Appearance (docs/issues/0014): v1's Themes and Backgrounds, per device, from `theme.js`.
 * A Theme applies the moment it is picked, so there is nothing to confirm; the panel closes
 * by ×, a click outside it, or Escape.
 */

import { useEffect, useState } from "react";

import { activeAppearance, BACKGROUNDS, chooseBackground, chooseTheme, THEMES } from "./theme.js";

const AUTO = { bg: "#fbfaf7", fg: "#22201c", panel: "#171614", border: "#e2ded5", red: "#6b4fbb" };

export function Appearance({ onClose }: { onClose: () => void }) {
  const [chosen, setChosen] = useState(activeAppearance);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const themes: [string, typeof AUTO][] = [["auto", AUTO], ...Object.entries(THEMES)];
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog appearance" role="dialog" aria-label="Appearance">
        <div className="dialog-head">
          <h4>Appearance</h4>
          <button className="act" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="themes">
          {themes.map(([name, c]) => (
            <button
              key={name}
              className={`theme ${chosen.theme === name ? "on" : ""}`}
              aria-pressed={chosen.theme === name}
              data-theme={name}
              onClick={() => {
                chooseTheme(name);
                setChosen(activeAppearance());
              }}
            >
              <span
                className="swatch"
                style={
                  name === "auto"
                    ? { background: `linear-gradient(135deg, ${c.bg} 50%, ${c.panel} 50%)`, borderColor: c.border }
                    : { background: c.bg, borderColor: c.border }
                }
              >
                <span style={{ background: c.fg }} />
                <span style={{ background: c.red }} />
              </span>
              <span className="theme-name">{name === "auto" ? "Auto" : name}</span>
            </button>
          ))}
        </div>
        <label className="bg-pick">
          Background
          <select
            value={chosen.background}
            onChange={(e) => {
              chooseBackground(e.target.value);
              setChosen(activeAppearance());
            }}
          >
            {BACKGROUNDS.map((b) => (
              <option key={b.name} value={b.name}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <p className="row-meta">Kept on this device only.</p>
      </div>
    </div>
  );
}
