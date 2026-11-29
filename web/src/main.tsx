import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import "./styles.css";
import { applyAppearance } from "./theme.js";

// Before the first render, so the page never paints in the wrong Theme.
applyAppearance();

createRoot(document.getElementById("root")!).render(<App />);
