/** Types for `theme.js` (v1's, copied; docs/issues/0014). */
export type Palette = { bg: string; fg: string; panel: string; border: string; red: string };
export const THEMES: Record<string, Palette>;
export const BACKGROUNDS: { name: string; label: string }[];
export function applyAppearance(): void;
export function activeAppearance(): { theme: string; background: string; chosen: boolean };
export function chooseTheme(name: string): void;
export function chooseBackground(name: string): void;
export function isLight(colors: Palette): boolean;
