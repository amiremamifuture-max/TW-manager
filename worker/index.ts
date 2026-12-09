export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  APP_URL: string;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
}

type TelegramUser = { id: number; first_name: string; username?: string };
type TelegramUpdate = { message?: { message_id: number; text?: string; chat: { id: number }; from?: TelegramUser }; callback_query?: { id: string; data?: string; from: TelegramUser; message?: { chat: { id: number }; message_id: number } } };

const encoder = new TextEncoder();

async function digest(key: ArrayBuffer, data: string) {
  return crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), encoder.encode(data));
}

async function telegramUser(initData: string, token: string): Promise<TelegramUser> {
  const values = new URLSearchParams(initData);
  const given = values.get('hash'); values.delete('hash');
  if (!given) throw new Error('Missing Telegram signature');
  const check = [...values.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = await digest(encoder.encode('WebAppData').buffer, token);
  const pairs: string[] = []; values.forEach((value, key) => pairs.push(`${key}=${value}`));
  const expected = Array.from(new Uint8Array(await digest(secret, check))).map(byte => byte.toString(16).padStart(2, '0')).join('');
  const authDate = Number(values.get('auth_date'));
  if (expected !== given || !authDate || Date.now() / 1000 - authDate > 86400) throw new Error('Invalid Telegram authentication');
  return JSON.parse(values.get('user') || '{}') as TelegramUser;
}

async function upsertUser(db: D1Database, user: TelegramUser) {
  await db.prepare('INSERT INTO users (id, username, first_name) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name').bind(user.id, user.username || null, user.first_name).run();
}

async function telegram(env: Env, method: string, body: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Telegram ${method} failed: ${response.status}`);
}

const menu = (url: string) => ({ inline_keyboard: [[{ text: 'Open Time & Work Manager', web_app: { url } }]] });

async function sendMenu(env: Env, chatId: number) { await telegram(env, 'sendMessage', { chat_id: chatId, text: 'Open your workspace', reply_markup: menu(env.APP_URL) }); }

async function handleUpdate(update: TelegramUpdate, env: Env) {
  const message = update.message;
  if (message?.from && message.text?.startsWith('/start')) {
    const old = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(message.from.id).first();
    await upsertUser(env.DB, message.from);
    if (!old) await telegram(env, 'sendMessage', { chat_id: message.chat.id, text: 'Choose your language / زبان را انتخاب کنید', reply_markup: { inline_keyboard: [[{ text: 'English', callback_data: 'language:en' }, { text: 'فارسی', callback_data: 'language:fa' }]] } });
    else await sendMenu(env, message.chat.id);
    return;
  }
  if (message?.text && /^\/(menu|help|todo|remind)/.test(message.text)) { await sendMenu(env, message.chat.id); return; }
  const callback = update.callback_query;
  if (!callback?.data || !callback.message) return;
  if (callback.data.startsWith('language:')) {
    const language = callback.data.slice(9); if (!['en', 'fa'].includes(language)) return;
    await upsertUser(env.DB, callback.from);
    await env.DB.prepare('UPDATE users SET language = ? WHERE id = ?').bind(language, callback.from.id).run();
    await telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: language === 'fa' ? 'پوسته را انتخاب کنید' : 'Choose your theme', reply_markup: { inline_keyboard: [[{ text: 'Light', callback_data: 'theme:light' }, { text: 'Dark', callback_data: 'theme:dark' }]] } });
  } else if (callback.data.startsWith('theme:')) {
    const theme = callback.data.slice(6); if (!['light', 'dark'].includes(theme)) return;
    await env.DB.prepare('UPDATE users SET theme = ? WHERE id = ?').bind(theme, callback.from.id).run();
    await telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: 'Setup complete. Use /menu to open the app.' });
  }
  await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
}

async function deliverReminders(env: Env) {
  const due = await env.DB.prepare("SELECT id, user_id, text FROM reminders WHERE sent_at IS NULL AND due_at <= datetime('now') LIMIT 100").all<{ id: number; user_id: number; text: string }>();
  await Promise.all(due.results.map(async reminder => { await telegram(env, 'sendMessage', { chat_id: reminder.user_id, text: reminder.text }); await env.DB.prepare("UPDATE reminders SET sent_at = datetime('now') WHERE id = ? AND sent_at IS NULL").bind(reminder.id).run(); }));
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ status: 'ok' });
    if (url.pathname === '/telegram/webhook' && request.method === 'POST') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) return new Response('Unauthorized', { status: 401 });
      ctx.waitUntil(handleUpdate(await request.json<TelegramUpdate>(), env)); return new Response('OK');
    }
    if (url.pathname === '/api/me') {
      try { const user = await telegramUser(request.headers.get('X-Telegram-Init-Data') || '', env.BOT_TOKEN); await upsertUser(env.DB, user); const record = await env.DB.prepare('SELECT id, first_name, language, theme, timezone, calendar FROM users WHERE id = ?').bind(user.id).first(); return Response.json(record); }
      catch { return Response.json({ error: 'Unauthorized' }, { status: 401 }); }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(_: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(deliverReminders(env)); }
} satisfies ExportedHandler<Env>;
