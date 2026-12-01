// Visual themes for motion-graphics slides. The model only chooses layout and
// content; colours, type, spacing and motion feel all come from the theme, so
// a deck can switch tone without regenerating its slides.

export interface MotionTheme {
  id: string;
  /** Shown in the style tab. */
  name: string;
  description: string;
  /** For the model: how slides in this theme should feel. */
  brief: string;
  font: string;
  weights: { title: number; heading: number; body: number };
  colors: {
    /** Slide backgrounds. */
    page: string;
    tint: string;
    accentBg: string;
    dark: string;
    /** Text on page/tint, on accentBg, on dark. */
    text: string;
    muted: string;
    onAccent: string;
    onDark: string;
    mutedOnDark: string;
    accent: string;
    accent2: string;
    positive: string;
    negative: string;
    /** Cards, table header, chart track. */
    surface: string;
    surfaceOnDark: string;
    line: string;
    lineOnDark: string;
    /** Non-highlighted chart series. */
    chartMuted: string;
    highlight: string;
  };
  /** Series colours for pie/donut slices and multi-colour charts. */
  palette: string[];
  /** Type sizes as a fraction of the frame's short side. */
  sizes: { title: number; subtitle: number; heading: number; body: number; caption: number; quote: number; label: number; number: number };
  /** Corner radius as a fraction of the short side. */
  radius: number;
  shadow: string | null;
  motion: {
    /** Seconds an entrance takes. */
    duration: number;
    /** How far "rise"/"slide" travel, as a fraction of the short side. */
    distance: number;
    /** Default gap between staggered items. */
    stagger: number;
  };
}

const FONT = `"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`;

export const THEMES: MotionTheme[] = [
  {
    id: "corporate",
    name: "기업 발표 (깔끔한 기본)",
    description: "흰 바탕, 짙은 회색 글자, 파란 강조색 하나. 여백이 넉넉하고 움직임이 차분합니다.",
    brief:
      "Clean corporate presentation: white slides, generous margins, one blue accent, left-aligned text on a clear grid, at most one idea per slide, calm and precise motion. Use 'accent' backgrounds only for the title and section slides.",
    font: FONT,
    weights: { title: 800, heading: 700, body: 500 },
    colors: {
      page: "#ffffff",
      tint: "#f3f6fb",
      accentBg: "#1d4ed8",
      dark: "#0f172a",
      text: "#111827",
      muted: "#6b7280",
      onAccent: "#ffffff",
      onDark: "#f8fafc",
      mutedOnDark: "#94a3b8",
      accent: "#2563eb",
      accent2: "#0ea5e9",
      positive: "#16a34a",
      negative: "#dc2626",
      surface: "#f1f5f9",
      surfaceOnDark: "#1e293b",
      line: "#e2e8f0",
      lineOnDark: "#334155",
      chartMuted: "#cbd5e1",
      highlight: "#fde68a",
    },
    palette: ["#2563eb", "#0ea5e9", "#14b8a6", "#f59e0b", "#8b5cf6", "#ef4444", "#64748b"],
    sizes: { title: 0.085, subtitle: 0.04, heading: 0.055, body: 0.034, caption: 0.026, quote: 0.05, label: 0.024, number: 0.13 },
    radius: 0.018,
    shadow: "rgba(15, 23, 42, 0.08)",
    motion: { duration: 0.6, distance: 0.035, stagger: 0.45 },
  },
  {
    id: "midnight",
    name: "다크 테크",
    description: "남색 바탕에 밝은 글자, 청록 강조색. 기술·제품 발표에 어울립니다.",
    brief:
      "Dark tech keynote: deep navy slides ('dark' background on most slides), bright text, cyan accent, bold big numbers, crisp lines and grids, energetic but controlled motion.",
    font: FONT,
    weights: { title: 800, heading: 700, body: 500 },
    colors: {
      page: "#0b1220",
      tint: "#111a2e",
      accentBg: "#0891b2",
      dark: "#0b1220",
      text: "#e5edf7",
      muted: "#8ea0b8",
      onAccent: "#ffffff",
      onDark: "#e5edf7",
      mutedOnDark: "#8ea0b8",
      accent: "#22d3ee",
      accent2: "#a78bfa",
      positive: "#4ade80",
      negative: "#f87171",
      surface: "#152038",
      surfaceOnDark: "#152038",
      line: "#24324d",
      lineOnDark: "#24324d",
      chartMuted: "#334155",
      highlight: "#155e75",
    },
    palette: ["#22d3ee", "#a78bfa", "#4ade80", "#fbbf24", "#f472b6", "#60a5fa", "#94a3b8"],
    sizes: { title: 0.085, subtitle: 0.04, heading: 0.055, body: 0.034, caption: 0.026, quote: 0.05, label: 0.024, number: 0.14 },
    radius: 0.014,
    shadow: null,
    motion: { duration: 0.55, distance: 0.04, stagger: 0.4 },
  },
];

export const DEFAULT_THEME = "corporate";

export const themeById = (id: string | undefined): MotionTheme => THEMES.find((t) => t.id === id) ?? THEMES[0];
