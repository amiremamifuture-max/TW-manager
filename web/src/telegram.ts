export function getTelegram() {
  return (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
}

export type TelegramWebApp = {
  initData: string;
  initDataUnsafe?: { user?: { id?: number; first_name?: string; language_code?: string } };
  colorScheme?: "light" | "dark";
  themeParams?: Record<string, string>;
  ready: () => void;
  expand: () => void;
  close: () => void;
  openTelegramLink: (url: string) => void;
  openLink: (url: string) => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  MainButton?: { show: () => void; hide: () => void; setText: (t: string) => void; onClick: (cb: () => void) => void };
};

// Keep in sync with --paper in index.css so Telegram's header and status bar blend with the app.
const CHROME_BG: Record<"light" | "dark", string> = { light: "#eef1ff", dark: "#171532" };

export function getInitData(): string {
  const tg = getTelegram();
  if (tg?.initData) return tg.initData;
  // Only accept initData from the page address during local desktop preview.
  // In production it must come from the Telegram WebApp object.
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    const params = new URLSearchParams(window.location.search);
    return params.get("initData") || "";
  }
  return "";
}

export function openBotLink(path: string) {
  const tg = getTelegram();
  const bot = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BOT_USERNAME || "T_W_Manager_bot";
  const url = `https://t.me/${bot}?startapp=${encodeURIComponent(path)}`;
  if (tg?.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank");
}

/** Short tactile feedback inside Telegram (no-op in a plain browser or older clients). */
export function haptic(kind: "tap" | "select" | "success" | "error" | "warn" | "impact" = "tap") {
  const h = (getTelegram() as unknown as {
    HapticFeedback?: { impactOccurred?: (s: string) => void; notificationOccurred?: (t: string) => void; selectionChanged?: () => void };
  } | undefined)?.HapticFeedback;
  if (!h) return;
  try {
    if (kind === "select") h.selectionChanged?.();
    else if (kind === "success") h.notificationOccurred?.("success");
    else if (kind === "error") h.notificationOccurred?.("error");
    else if (kind === "warn") h.notificationOccurred?.("warning");
    else if (kind === "impact") h.impactOccurred?.("medium");
    else h.impactOccurred?.("light");
  } catch {
    /* older Telegram clients */
  }
}

export function applyTelegramTheme(theme: "light" | "dark") {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.dataset.theme = theme;
  const bg = CHROME_BG[theme] || CHROME_BG.light;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", bg);
  const tg = getTelegram();
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
  } catch {
    return;
  }
  // Optional Bot API 6.1+/7.10+ calls: only inside Telegram (initData is empty in a plain browser).
  if (!tg.initData) return;
  try {
    tg.setHeaderColor?.(bg);
    tg.setBackgroundColor?.(bg);
    tg.setBottomBarColor?.(bg);
  } catch {
    /* older Telegram clients: keep their default chrome */
  }
}
