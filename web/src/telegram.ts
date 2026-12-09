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
  MainButton?: { show: () => void; hide: () => void; setText: (t: string) => void; onClick: (cb: () => void) => void };
};

export function getInitData(): string {
  const tg = getTelegram();
  if (tg?.initData) return tg.initData;
  const params = new URLSearchParams(window.location.search);
  return params.get("initData") || "";
}

export function openBotLink(path: string) {
  const tg = getTelegram();
  const bot = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BOT_USERNAME || "T_W_Manager_bot";
  const url = `https://t.me/${bot}?startapp=${encodeURIComponent(path)}`;
  if (tg?.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank");
}

export function applyTelegramTheme(theme: "light" | "dark") {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.dataset.theme = theme;
  const tg = getTelegram();
  try {
    tg?.ready();
    tg?.expand();
  } catch {
    return;
  }
}
