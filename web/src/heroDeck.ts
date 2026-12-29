/**
 * heroDeck — a tiny dependency-free WebGL "deck of cards" that shows what the app does.
 *
 * Each card is a real mini-render of one part of the product (Today timeline, Week, Team plan,
 * Reminders, Score tables, Focus ring), drawn on a 2D canvas and uploaded as a WebGL texture.
 * The cards sit in a 3D stack on the CPU-projected quad shader; every few seconds the top card
 * is dealt off the deck and returns at the back, so the deck keeps cycling through the works.
 * Drag sideways to tilt the stack or flick to deal the next card.
 *
 * No three.js. ~one file. Falls back to a static 2D fan when WebGL is missing, and renders a
 * single still frame when the user prefers reduced motion.
 */
import { IMP_COLORS } from "./importance";

export type HeroCardKind = "today" | "week" | "team" | "reminders" | "tables" | "focus";
export type HeroCard = { title: string; hint: string; kind: HeroCardKind };
export type HeroDeckOptions = {
  cards: HeroCard[];
  theme: "light" | "dark";
  rtl: boolean;
  reducedMotion: boolean;
  onCard?: (index: number) => void;
};
export type HeroDeckHandle = { destroy: () => void; next: () => void };

const TW = 480;
const TH = 640;
const CAM_Z = 4.6;
const FOCAL = 2.45;
const DEAL_MS = 780;
const AUTO_MS = 3200;

type Palette = {
  paper1: string; paper2: string; ink: string; ink2: string; muted: string; line: string;
  surface: string; surface2: string; accent: string; accent2: string; accentSoft: string; onAccent: string;
};

function palette(theme: "light" | "dark"): Palette {
  return theme === "dark"
    ? { paper1: "#2d2d33", paper2: "#19191c", ink: "#f4f4f5", ink2: "#d0d0d6", muted: "#9a9aa3", line: "rgba(255,255,255,0.13)", surface: "#38383e", surface2: "#44444b", accent: "#b3a6ff", accent2: "#8f7cf5", accentSoft: "rgba(179,166,255,0.2)", onAccent: "#14103c" }
    : { paper1: "#ffffff", paper2: "#ececee", ink: "#111113", ink2: "#3a3a41", muted: "#7c7c86", line: "rgba(17,17,19,0.1)", surface: "#ffffff", surface2: "#e9e9ec", accent: "#5b4be0", accent2: "#7b6bf2", accentSoft: "rgba(91,75,224,0.12)", onAccent: "#ffffff" };
}

/* ---------------------------------------------------------------- 2D drawing helpers */
type C2D = CanvasRenderingContext2D;

function rr(ctx: C2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fillRR(ctx: C2D, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function grad(ctx: C2D, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

/* ---------------------------------------------------------------- card art per work */
function artToday(ctx: C2D, p: Palette, bx: number, by: number, bw: number, t: number) {
  const hour = 62;
  for (let i = 0; i < 5; i++) {
    const y = by + 8 + i * hour;
    ctx.fillStyle = p.line;
    ctx.fillRect(bx + 46, y, bw - 46, 1.5);
    fillRR(ctx, bx, y - 4, 26, 8, 4, p.surface2);
  }
  // accent task block (the one you're doing next)
  const ax = bx + 58, ay = by + 26, aw = 250, ah = 62;
  fillRR(ctx, ax, ay, aw, ah, 20, grad(ctx, ax, ay, ax + aw, ay + ah, [[0, p.accent], [1, p.accent2]]));
  fillRR(ctx, ax + 18, ay + 17, 150, 10, 5, "rgba(255,255,255,0.92)");
  fillRR(ctx, ax + 18, ay + 35, 92, 8, 4, "rgba(255,255,255,0.55)");
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(ax + aw - 34, ay + ah / 2, 15, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ax + aw - 41, ay + ah / 2 + 1);
  ctx.lineTo(ax + aw - 35, ay + ah / 2 + 7);
  ctx.lineTo(ax + aw - 26, ay + ah / 2 - 6);
  ctx.stroke();
  // ink task block + soft block
  fillRR(ctx, ax, by + 150, 208, 56, 20, p.ink);
  fillRR(ctx, ax + 18, by + 166, 118, 10, 5, p.paper1);
  fillRR(ctx, ax + 18, by + 183, 70, 8, 4, "rgba(255,255,255,0.5)");
  fillRR(ctx, ax + 48, by + 212, 218, 56, 20, p.surface2);
  fillRR(ctx, ax + 66, by + 228, 128, 10, 5, p.muted);
  // now line
  ctx.fillStyle = p.accent;
  fillRR(ctx, bx + 46, by + 132, bw - 46, 3, 2, p.accent);
  ctx.beginPath();
  ctx.arc(bx + 40, by + 133.5, 7, 0, Math.PI * 2);
  ctx.fill();
  // progress bar
  const py = by + 288;
  fillRR(ctx, bx, py, bw, 20, 10, p.surface2);
  const fw = (bw - 8) * (0.55 + 0.08 * Math.sin(t * 1.2));
  ctx.save();
  rr(ctx, bx + 4, py + 4, fw, 12, 6);
  ctx.clip();
  ctx.fillStyle = grad(ctx, bx, 0, bx + fw, 0, [[0, p.accent2], [0.55, p.accent], [1, p.accent2]]);
  ctx.fillRect(bx, py, fw + 4, 20);
  ctx.fillStyle = "rgba(255,255,255,0.32)";
  for (let s = -20; s < fw + 20; s += 22) {
    ctx.beginPath();
    ctx.moveTo(bx + s + t * 26, py + 22);
    ctx.lineTo(bx + s + 11 + t * 26, py + 2);
    ctx.lineTo(bx + s + 18 + t * 26, py + 2);
    ctx.lineTo(bx + s + 7 + t * 26, py + 22);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function artWeek(ctx: C2D, p: Palette, bx: number, by: number, bw: number) {
  const gap = 8;
  const cw = (bw - gap * 6) / 7;
  for (let i = 0; i < 7; i++) {
    const x = bx + i * (cw + gap);
    const sel = i === 3;
    fillRR(ctx, x, by, cw, 118, 15, sel ? grad(ctx, x, by, x + cw, by + 118, [[0, p.accent2], [1, p.accent]]) : p.surface2);
    fillRR(ctx, x + cw / 2 - 11, by + 14, 22, 7, 4, sel ? "rgba(255,255,255,0.7)" : p.muted);
    fillRR(ctx, x + cw / 2 - 9, by + 34, 18, 20, 7, sel ? "rgba(255,255,255,0.95)" : p.ink);
    for (let d = 0; d < 3; d++) {
      const has = (i + d) % 3 === (d === 0 ? 0 : 5 - d) || (i === 1 && d === 0) || (i === 4 && d < 2) || (i === 5 && d === 0) || (i === 0 && d === 0);
      if (!has) continue;
      ctx.beginPath();
      ctx.arc(x + cw / 2 + (d - 1) * 12, by + 88, 5, 0, Math.PI * 2);
      ctx.fillStyle = sel ? "#ffffff" : IMP_COLORS[(i * 2 + d * 3) % 5];
      ctx.fill();
    }
  }
  // selected-day list
  for (let r = 0; r < 3; r++) {
    const y = by + 150 + r * 62;
    fillRR(ctx, bx, y, bw, 52, 18, r === 0 ? p.surface : p.surface2);
    fillRR(ctx, bx + 16, y + 20, 34, 11, 6, p.muted);
    fillRR(ctx, bx + 64, y + 13, 160 - r * 22, 11, 6, p.ink);
    fillRR(ctx, bx + 64, y + 31, 96, 8, 4, p.muted);
    fillRR(ctx, bx + bw - 92, y + 15, 76, 22, 11, r === 0 ? p.accent : p.surface2);
  }
}

function artTeam(ctx: C2D, p: Palette, bx: number, by: number, bw: number) {
  // member filter row
  const chips = [96, 74, 86, 70];
  let cx = bx;
  for (let i = 0; i < chips.length; i++) {
    fillRR(ctx, cx, by, chips[i], 32, 16, i === 0 ? p.accent : p.surface2);
    fillRR(ctx, cx + 14, by + 12, chips[i] - 28, 8, 4, i === 0 ? "rgba(255,255,255,0.85)" : p.muted);
    cx += chips[i] + 10;
  }
  const rows = 4;
  for (let i = 0; i < rows; i++) {
    const y = by + 50 + i * 68;
    fillRR(ctx, bx, y, bw, 58, 19, p.surface);
    // importance rail
    fillRR(ctx, bx + 8, y + 10, 6, 38, 3, IMP_COLORS[(i + 2) % 5]);
    fillRR(ctx, bx + 26, y + 20, 34, 11, 6, p.muted);
    fillRR(ctx, bx + 72, y + 12, 130 - i * 14, 12, 6, p.ink);
    ctx.beginPath();
    ctx.arc(bx + 82, y + 40, 8, 0, Math.PI * 2);
    ctx.fillStyle = p.muted;
    ctx.fill();
    fillRR(ctx, bx + 96, y + 35, 62, 8, 4, p.muted);
    // colour tag (colour + label bar)
    const tag = IMP_COLORS[(i + 2) % 5];
    fillRR(ctx, bx + bw - 92, y + 16, 78, 26, 13, tag);
    fillRR(ctx, bx + bw - 80, y + 25, 54, 8, 4, "rgba(255,255,255,0.9)");
  }
}

function artReminders(ctx: C2D, p: Palette, bx: number, by: number, bw: number) {
  // bell medallion
  const cx = bx + 66, cy = by + 66;
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.fillStyle = grad(ctx, cx - 52, cy - 52, cx + 52, cy + 52, [[0, p.accent2], [1, p.accent]]);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(cx, cy - 24);
  ctx.quadraticCurveTo(cx + 18, cy - 22, cx + 18, cy + 2);
  ctx.lineTo(cx + 22, cy + 14 - 0);
  ctx.lineTo(cx - 22, cy + 14);
  ctx.lineTo(cx - 18, cy + 2);
  ctx.quadraticCurveTo(cx - 18, cy - 22, cx, cy - 24);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy + 21, 6, 0, Math.PI * 2);
  ctx.fill();
  // headline bars next to the bell
  fillRR(ctx, bx + 138, by + 36, 180, 16, 8, p.ink);
  fillRR(ctx, bx + 138, by + 64, 120, 11, 6, p.muted);
  // three reminder rows
  for (let i = 0; i < 3; i++) {
    const y = by + 148 + i * 62;
    fillRR(ctx, bx, y, bw, 52, 18, i === 0 ? p.surface : p.surface2);
    ctx.beginPath();
    ctx.arc(bx + 28, y + 26, 7, 0, Math.PI * 2);
    ctx.fillStyle = i === 0 ? p.accent : p.muted;
    ctx.fill();
    fillRR(ctx, bx + 48, y + 13, 170 - i * 30, 11, 6, p.ink);
    fillRR(ctx, bx + 48, y + 31, 88, 8, 4, p.muted);
    fillRR(ctx, bx + bw - 84, y + 15, 68, 22, 11, i === 0 ? p.accentSoft : p.surface);
  }
}

function artTables(ctx: C2D, p: Palette, bx: number, by: number, bw: number) {
  // header
  fillRR(ctx, bx, by, 96, 10, 5, p.muted);
  fillRR(ctx, bx + bw - 74, by, 74, 10, 5, p.muted);
  const widths = [0.86, 0.68, 0.52, 0.38, 0.24];
  for (let i = 0; i < widths.length; i++) {
    const y = by + 34 + i * 56;
    fillRR(ctx, bx, y, bw, 44, 15, i === 0 ? p.surface : p.surface2);
    fillRR(ctx, bx + 16, y + 16, 96 - i * 8, 11, 6, p.ink);
    const tx = bx + 150, tw = bw - 150 - 86, ty = y + 14;
    fillRR(ctx, tx, ty, tw, 16, 8, p.surface2);
    const fw = tw * widths[i];
    fillRR(ctx, tx, ty, fw, 16, 8, i === 0 ? grad(ctx, tx, 0, tx + fw, 0, [[0, p.accent], [1, p.accent2]]) : p.ink2);
    fillRR(ctx, bx + bw - 70, y + 11, 56, 22, 11, i === 0 ? p.accentSoft : p.surface);
    fillRR(ctx, bx + bw - 58, y + 18, 32, 8, 4, i === 0 ? p.accent : p.muted);
  }
}

function artFocus(ctx: C2D, p: Palette, bx: number, by: number, bw: number) {
  const cx = bx + 104, cy = by + 108, r = 78;
  ctx.lineCap = "round";
  ctx.lineWidth = 26;
  ctx.strokeStyle = p.surface2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = grad(ctx, cx - r, cy - r, cx + r, cy + r, [[0, p.accent2], [1, p.accent]]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.72);
  ctx.stroke();
  fillRR(ctx, cx - 30, cy - 18, 60, 22, 8, p.ink);
  fillRR(ctx, cx - 18, cy + 14, 36, 9, 5, p.muted);
  // stat tiles
  for (let i = 0; i < 2; i++) {
    const x = bx + 228, y = by + i * 106;
    fillRR(ctx, x, y, bw - 228, 90, 22, i === 0 ? p.surface : p.surface2);
    fillRR(ctx, x + 18, y + 18, 40, 30, 9, i === 0 ? p.accent : p.ink);
    fillRR(ctx, x + 68, y + 22, 58, 10, 5, p.ink);
    fillRR(ctx, x + 68, y + 42, 42, 8, 4, p.muted);
  }
  // little column chart
  const cols = 10;
  const cw = (bw - 20) / cols;
  for (let i = 0; i < cols; i++) {
    const hh = 18 + 30 * (0.5 + 0.5 * Math.sin(i * 1.1 + 0.6));
    const x = bx + 10 + i * cw;
    fillRR(ctx, x, by + 236 - hh, cw - 8, hh, 8, i === 6 ? p.accent : p.surface2);
  }
}

function cardTitleFont(rtl: boolean, title: string) {
  const long = Array.from(title).length > 11;
  return `900 ${rtl ? (long ? 34 : 40) : long ? 36 : 42}px Vazirmatn, "Segoe UI", sans-serif`;
}

function drawCard(card: HeroCard, idx: number, total: number, pal: Palette, rtl: boolean, t: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = TW;
  cv.height = TH;
  const ctx = cv.getContext("2d")!;
  // card body with rounded clip
  ctx.save();
  rr(ctx, 0, 0, TW, TH, 44);
  ctx.clip();
  ctx.fillStyle = grad(ctx, 0, 0, TW * 0.6, TH, [[0, pal.paper1], [1, pal.paper2]]);
  ctx.fillRect(0, 0, TW, TH);
  // soft accent glow in the corner
  const glow = ctx.createRadialGradient(TW * 0.92, 0, 10, TW * 0.92, 0, 300);
  glow.addColorStop(0, pal.accentSoft);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, TW, TH);
  // top row: logo mark + app tag + counter
  const badgeX = 44, badgeY = 40;
  fillRR(ctx, badgeX, badgeY, 34, 34, 11, pal.ink);
  ctx.strokeStyle = pal.paper1;
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(badgeX + 17, badgeY + 17, 8.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(badgeX + 13.5, badgeY + 17.5);
  ctx.lineTo(badgeX + 16.5, badgeY + 20.5);
  ctx.lineTo(badgeX + 21.5, badgeY + 14.5);
  ctx.stroke();
  ctx.fillStyle = pal.muted;
  ctx.font = '800 15px Vazirmatn, "Segoe UI", sans-serif';
  ctx.textAlign = rtl ? "right" : "left";
  ctx.textBaseline = "middle";
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.fillText(rtl ? "زمان و کار" : "TIME & WORK", rtl ? TW - 44 - 84 : badgeX + 46, badgeY + 18);
  const counter = `${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
  ctx.textAlign = "center";
  ctx.direction = "ltr";
  const pillW = 78;
  fillRR(ctx, TW - 44 - pillW, badgeY, pillW, 34, 17, pal.surface2);
  ctx.fillStyle = pal.ink2;
  ctx.font = '800 14px Vazirmatn, "Segoe UI", sans-serif';
  ctx.fillText(counter, TW - 44 - pillW / 2, badgeY + 18);
  // headline + hint
  ctx.textAlign = rtl ? "right" : "left";
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.fillStyle = pal.ink;
  ctx.font = cardTitleFont(rtl, card.title);
  ctx.fillText(card.title, rtl ? TW - 44 : 44, 140);
  ctx.fillStyle = pal.muted;
  ctx.font = '600 19px Vazirmatn, "Segoe UI", sans-serif';
  ctx.fillText(card.hint, rtl ? TW - 44 : 44, 184);
  // divider
  ctx.fillStyle = pal.line;
  ctx.fillRect(44, 212, TW - 88, 2);
  // art
  const bx = 44, by = 236, bw = TW - 88;
  if (card.kind === "today") artToday(ctx, pal, bx, by, bw, t);
  else if (card.kind === "week") artWeek(ctx, pal, bx, by, bw);
  else if (card.kind === "team") artTeam(ctx, pal, bx, by, bw);
  else if (card.kind === "reminders") artReminders(ctx, pal, bx, by, bw);
  else if (card.kind === "tables") artTables(ctx, pal, bx, by, bw);
  else artFocus(ctx, pal, bx, by, bw);
  // footer pips
  const pipGap = 18;
  const startX = TW / 2 - ((total - 1) * pipGap) / 2;
  for (let i = 0; i < total; i++) {
    ctx.beginPath();
    ctx.arc(startX + i * pipGap, 602, i === idx ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = i === idx ? pal.accent : pal.line;
    ctx.fill();
  }
  ctx.restore();
  // crisp inner rim
  ctx.save();
  rr(ctx, 1.5, 1.5, TW - 3, TH - 3, 42.5);
  ctx.strokeStyle = "rgba(255,255,255,0.32)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
  return cv;
}

function drawShadowTexture(): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 128;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 64, 4, 128, 64, 120);
  g.addColorStop(0, "rgba(0,0,0,0.42)");
  g.addColorStop(0.55, "rgba(0,0,0,0.16)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.save();
  ctx.translate(128, 64);
  ctx.scale(1, 0.5);
  ctx.translate(-128, -64);
  ctx.fillRect(0, 0, 256, 128);
  ctx.restore();
  return cv;
}

/* ---------------------------------------------------------------- WebGL renderer */
type Pose = { x: number; y: number; z: number; rz: number; opacity: number };

const VS = `
attribute vec3 aPos; attribute vec2 aUV; attribute float aShade;
uniform float uAspect; uniform float uF;
varying vec2 vUV; varying float vShade;
void main() {
  float w = ${CAM_Z.toFixed(2)} - aPos.z;
  gl_Position = vec4(aPos.x * uF / uAspect, aPos.y * uF, 0.0, w);
  vUV = aUV; vShade = aShade;
}`;
const FS = `
precision mediump float;
varying vec2 vUV; varying float vShade;
uniform sampler2D uTex; uniform float uPtr; uniform float uOpacity; uniform float uHighlight;
void main() {
  vec4 t = texture2D(uTex, vUV);
  vec3 c = t.rgb * vShade;
  float hl = smoothstep(0.30, 0.0, abs(vUV.x - uPtr + (vUV.y - 0.5) * 0.32));
  c += hl * uHighlight * t.a;
  gl_FragColor = vec4(c, t.a * uOpacity);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
  return sh;
}

const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const easeInOut = (t: number) => { t = Math.min(1, Math.max(0, t)); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };

export function mountHeroDeck(canvas: HTMLCanvasElement, opts: HeroDeckOptions): HeroDeckHandle {
  const pal = palette(opts.theme);
  const N = opts.cards.length;
  const rtl = opts.rtl;
  const reduced = opts.reducedMotion;
  let destroyed = false;
  let order: number[] = opts.cards.map((_, i) => i); // front first
  const cards: HTMLCanvasElement[] = opts.cards.map((c, i) => drawCard(c, i, N, pal, rtl, 0));
  const shadowTex2D = drawShadowTexture();
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = (canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true }) ||
      canvas.getContext("experimental-webgl", { antialias: true, alpha: true })) as WebGLRenderingContext | null;
  } catch { gl = null; }

  let frames = 0;
  let front = 0;
  let raf = 0;
  let running = false;
  let visible = true;
  let deal: { card: number; dir: number; start: number; swapped: boolean; from: number[] } | null = null;
  let lastDealEnd = performance.now() - AUTO_MS + 900; // first auto-deal shortly after mount
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  let pointerX = 0.5;
  let drag: { id: number; x: number; y: number; t: number } | null = null;

  const reportFront = () => {
    front = order[0];
    canvas.dataset.front = String(front);
    opts.onCard?.(front);
  };

  /* ---------- 2D fallback ---------- */
  const ctx2d = gl ? null : canvas.getContext("2d");

  function sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function drawFallback(now: number) {
    if (!ctx2d) return;
    const w = canvas.width, h = canvas.height;
    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, w, h);
    const cw = w * 0.56, chh = cw * (TH / TW);
    const cx = w / 2 + (tilt.y * w) / 9, cy = h / 2;
    // three cards behind
    for (let k = 3; k >= 1; k--) {
      const idx = order[Math.min(N - 1, k)];
      ctx2d.save();
      ctx2d.translate(cx + k * w * 0.03, cy + k * h * 0.025);
      ctx2d.rotate(k * 0.045 * (rtl ? -1 : 1));
      ctx2d.globalAlpha = 0.92;
      ctx2d.shadowColor = "rgba(0,0,0,0.28)";
      ctx2d.shadowBlur = w * 0.05;
      ctx2d.shadowOffsetY = h * 0.02;
      ctx2d.drawImage(cards[idx], -cw / 2, -chh / 2, cw, chh);
      ctx2d.restore();
    }
    const bob = reduced ? 0 : Math.sin(now / 900) * h * 0.012;
    ctx2d.save();
    ctx2d.translate(cx, cy + bob);
    ctx2d.rotate((reduced ? 0 : Math.sin(now / 1500) * 0.02) * (rtl ? -1 : 1));
    ctx2d.shadowColor = "rgba(0,0,0,0.34)";
    ctx2d.shadowBlur = w * 0.08;
    ctx2d.shadowOffsetY = h * 0.04;
    ctx2d.drawImage(cards[order[0]], -cw / 2, -chh / 2, cw, chh);
    ctx2d.restore();
    frames++;
    canvas.dataset.frames = String(frames);
  }

  /* ---------- WebGL setup ---------- */
  let prog: WebGLProgram | null = null;
  let tex: WebGLTexture[] = [];
  let shadowTex: WebGLTexture | null = null;
  let vbo: WebGLBuffer | null = null;
  let loc: Record<string, WebGLUniformLocation | null> = {};
  const aLoc = { pos: 0, uv: 1, shade: 2 };
  const verts = new Float32Array((N + 1) * 6 * 6); // cards + shadow quad

  function uploadTexture(texture: WebGLTexture, src: HTMLCanvasElement) {
    if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  if (gl) {
    try {
      const g = gl;
      prog = g.createProgram()!;
      g.attachShader(prog, compile(g, g.VERTEX_SHADER, VS));
      g.attachShader(prog, compile(g, g.FRAGMENT_SHADER, FS));
      g.linkProgram(prog);
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog) || "link");
      vbo = g.createBuffer()!;
      loc = {
        aspect: g.getUniformLocation(prog, "uAspect"), f: g.getUniformLocation(prog, "uF"), tex: g.getUniformLocation(prog, "uTex"),
        ptr: g.getUniformLocation(prog, "uPtr"), opacity: g.getUniformLocation(prog, "uOpacity"), highlight: g.getUniformLocation(prog, "uHighlight"),
      };
      tex = cards.map((c) => { const t = g.createTexture()!; uploadTexture(t, c); return t; });
      shadowTex = g.createTexture()!;
      uploadTexture(shadowTex, shadowTex2D);
      g.useProgram(prog);
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      g.disable(g.DEPTH_TEST);
      g.disable(g.CULL_FACE);
      canvas.dataset.deckMode = "webgl";
    } catch {
      gl = null;
      prog = null;
    }
  }
  if (!gl) canvas.dataset.deckMode = "2d";
  canvas.dataset.cards = String(N);

  // Redraw textures once the web font is really available (canvas metrics change after load).
  if (typeof document !== "undefined" && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (destroyed) return;
      opts.cards.forEach((c, i) => {
        const fresh = drawCard(c, i, N, pal, rtl, 0);
        cards[i] = fresh;
        if (gl && tex[i]) uploadTexture(tex[i], fresh);
      });
      requestFrame();
    }).catch(() => undefined);
  }

  /* ---------- geometry helpers ---------- */
  const HW = 1.0, HH = TH / TW; // half width / half height in world units

  /** Resting pose of the card at float slot s (0 = front). */
  function slotPose(s: number, now: number): Pose {
    const tt = now / 1000;
    const drift = reduced ? 0 : Math.sin(tt * 0.9 + s * 0.5) * 0.022;
    const sway = reduced ? 0 : Math.sin(tt * 0.42) * 0.018;
    return { x: 0.052 * s, y: -0.07 * s + drift, z: -0.17 * s, rz: -0.05 * s + sway, opacity: 1 };
  }

  function rotate(p: { x: number; y: number; z: number }, rx: number, ry: number) {
    // rotate around Y then X
    const cy = Math.cos(ry), sy = Math.sin(ry);
    let x = p.x * cy + p.z * sy;
    let z = -p.x * sy + p.z * cy;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    let y = p.y * cx - p.z * sx;
    z = p.y * sx + z * cx;
    return { x, y, z };
  }

  function poseOf(ci: number, now: number): Pose {
    const slot = order.indexOf(ci);
    let pose: Pose;
    if (deal && ci === deal.card) {
      const p = Math.min(1, (now - deal.start) / DEAL_MS);
      if (!deal.swapped && p < 0.8) {
        const e = easeOut(p / 0.8);
        const dir = deal.dir;
        // Dealt sideways (like sliding the top card off to the next player), so it never clips at the top.
        pose = {
          x: dir * 2.5 * e, y: -0.1 * e + 0.14 * Math.sin(Math.PI * p), z: 0.55 * e,
          rz: dir * 0.5 * e, opacity: 1 - Math.max(0, (p - 0.56) / 0.24) * 0.92,
        };
        return pose;
      }
      // after the swap this card rests at the back and fades back in
      pose = slotPose(slot, now);
      pose.opacity = Math.min(1, 0.15 + (p - 0.8) / 0.2);
      return pose;
    }
    if (deal) {
      const p = Math.min(1, (now - deal.start) / DEAL_MS);
      const from = deal.from[ci] ?? slot;
      const s = from + ((slot - from) * easeInOut(p / 0.8));
      return slotPose(s, now);
    }
    return slotPose(slot, now);
  }

  function pushCard(buf: Float32Array, o: number, pose: Pose, rx: number, ry: number) {
    // corners: (-HW,-HH) (HW,-HH) (HW,HH) (-HW,HH). WebGL puts the canvas' top row at v=0, so the
    // card's top vertices (+HH) carry v=0 and the bottom vertices (-HH) carry v=1.
    const c: [number, number, number, number][] = [
      [-HW, -HH, 0, 1], [HW, -HH, 1, 1], [HW, HH, 1, 0],
      [-HW, -HH, 0, 1], [HW, HH, 1, 0], [-HW, HH, 0, 0],
    ];
    const cosR = Math.cos(pose.rz), sinR = Math.sin(pose.rz);
    for (let k = 0; k < 6; k++) {
      const [lx, ly, u, v] = c[k];
      let x = lx * HW * cosR - ly * HH * sinR;
      let y = lx * HW * sinR + ly * HH * cosR;
      let z = 0;
      const r = rotate({ x, y, z }, rx, ry);
      // shade: top-left lighter, bottom-right darker, plus depth fade
      const shade = 0.86 + 0.2 * (1 - (u * 0.45 + (1 - v) * 0.55)) + Math.max(0, pose.z) * 0.16 - Math.max(0, -pose.z) * 0.35 + Math.max(0, -pose.x) * 0.05;
      const idx = o + k * 6;
      buf[idx] = r.x + pose.x; buf[idx + 1] = r.y + pose.y; buf[idx + 2] = r.z + pose.z;
      buf[idx + 3] = u; buf[idx + 4] = v; buf[idx + 5] = Math.min(1.25, Math.max(0.45, shade));
    }
  }

  function pushShadow(buf: Float32Array, o: number) {
    const sw = 1.7, sh = 0.5, y = -HH - 0.28, z = -0.55;
    const c: [number, number, number, number][] = [
      [-sw, -sh, 0, 0], [sw, -sh, 1, 0], [sw, sh, 1, 1],
      [-sw, -sh, 0, 0], [sw, sh, 1, 1], [-sw, sh, 0, 1],
    ];
    for (let k = 0; k < 6; k++) {
      const [lx, ly, u, v] = c[k];
      const r = rotate({ x: lx, y: ly, z: 0 }, tilt.x, tilt.y * 0.5);
      const idx = o + k * 6;
      buf[idx] = r.x; buf[idx + 1] = r.y + y; buf[idx + 2] = r.z + z;
      buf[idx + 3] = u; buf[idx + 4] = v; buf[idx + 5] = 1;
    }
  }

  function drawGL(now: number) {
    if (!gl || !prog || !vbo) return;
    const g = gl;
    const W = canvas.width, H = canvas.height;
    g.viewport(0, 0, W, H);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    const aspect = W / Math.max(1, H);
    g.useProgram(prog);
    g.uniform1f(loc.aspect, aspect);
    g.uniform1f(loc.f, FOCAL * (rtl ? 1 : 1));
    g.uniform1f(loc.ptr, pointerX);
    g.bindBuffer(g.ARRAY_BUFFER, vbo);

    // shadow first
    pushShadow(verts, 0);
    g.bufferData(g.ARRAY_BUFFER, verts.subarray(0, 36), g.DYNAMIC_DRAW);
    g.enableVertexAttribArray(aLoc.pos); g.vertexAttribPointer(aLoc.pos, 3, g.FLOAT, false, 24, 0);
    g.enableVertexAttribArray(aLoc.uv); g.vertexAttribPointer(aLoc.uv, 2, g.FLOAT, false, 24, 12);
    g.enableVertexAttribArray(aLoc.shade); g.vertexAttribPointer(aLoc.shade, 1, g.FLOAT, false, 24, 20);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, shadowTex);
    g.uniform1i(loc.tex, 0);
    g.uniform1f(loc.opacity, 1);
    g.uniform1f(loc.highlight, 0);
    g.drawArrays(g.TRIANGLES, 0, 6);

    // cards sorted far -> near
    const rx = tilt.x, ry = tilt.y;
    const list = order.map((ci) => ({ ci, pose: poseOf(ci, now) }));
    // add any card not in order (during the swap frame) is impossible: order holds every card
    list.sort((a, b) => a.pose.z - b.pose.z);
    let o = 0;
    for (const it of list) {
      pushCard(verts, o, it.pose, rx, ry);
      o += 36;
    }
    g.bufferData(g.ARRAY_BUFFER, verts.subarray(0, o), g.DYNAMIC_DRAW);
    g.vertexAttribPointer(aLoc.pos, 3, g.FLOAT, false, 24, 0);
    g.vertexAttribPointer(aLoc.uv, 2, g.FLOAT, false, 24, 12);
    g.vertexAttribPointer(aLoc.shade, 1, g.FLOAT, false, 24, 20);
    g.uniform1f(loc.highlight, 0.12);
    let first = 0;
    for (const it of list) {
      g.bindTexture(g.TEXTURE_2D, tex[it.ci]);
      g.uniform1f(loc.opacity, it.pose.opacity);
      g.drawArrays(g.TRIANGLES, first, 6);
      first += 6;
    }
    frames++;
    canvas.dataset.frames = String(frames);
  }

  /* ---------- deck logic ---------- */
  function startDeal(dir: number, now: number) {
    if (deal) return;
    const from: number[] = [];
    order.forEach((ci, slot) => { from[ci] = slot; });
    deal = { card: order[0], dir, start: now, swapped: false, from };
  }

  function stepDeal(now: number) {
    if (!deal) return false;
    const p = (now - deal.start) / DEAL_MS;
    if (!deal.swapped && p >= 0.8) {
      const c = deal.card;
      order = [...order.slice(1), c];
      deal.swapped = true;
      reportFront();
    }
    if (p >= 1) {
      deal = null;
      lastDealEnd = now;
    }
    return true;
  }

  function frame(now: number) {
    if (destroyed) return;
    raf = 0;
    const active = stepDeal(now);
    // ease tilt toward target, ease back to rest when not dragging
    if (!drag) { tilt.tx *= 0.9; tilt.ty *= 0.9; }
    tilt.x += (tilt.tx - tilt.x) * 0.14;
    tilt.y += (tilt.ty - tilt.y) * 0.14;
    if (gl) drawGL(now); else drawFallback(now);
    const auto = !reduced && !drag && visible && !document.hidden;
    const due = auto && !deal && now - lastDealEnd > AUTO_MS;
    if (due) startDeal(rtl ? -1 : 1, now);
    const keepGoing = !reduced && (visible && !document.hidden);
    if (active || due || keepGoing) raf = requestAnimationFrame(frame);
  }

  function requestFrame() {
    if (destroyed || raf) return;
    raf = requestAnimationFrame(frame);
  }

  /* ---------- pointer input ---------- */
  function onDown(e: PointerEvent) {
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    canvas.classList.add("dragging");
    requestFrame();
  }
  function onMove(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0) pointerX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    tilt.ty = Math.max(-0.5, Math.min(0.5, dx * 0.0045));
    tilt.tx = Math.max(-0.22, Math.min(0.22, -dy * 0.0022));
    requestFrame();
  }
  function onUp(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dt = performance.now() - drag.t;
    drag = null;
    canvas.classList.remove("dragging");
    if (Math.abs(dx) > 34 || (Math.abs(dx) > 14 && dt < 220)) {
      startDeal(dx > 0 ? 1 : -1, performance.now());
      lastDealEnd = performance.now() + DEAL_MS;
    }
    requestFrame();
  }
  function onClick() {
    if (reduced) { startDeal(rtl ? -1 : 1, performance.now()); lastDealEnd = performance.now() + DEAL_MS; requestFrame(); }
  }
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("click", onClick);

  /* ---------- lifecycle ---------- */
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => { sizeCanvas(); requestFrame(); });
    ro.observe(canvas);
  }
  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver((entries) => {
      visible = entries.some((en) => en.isIntersecting);
      if (visible) requestFrame();
    }, { threshold: 0.05 });
    io.observe(canvas);
  }
  const onVis = () => { if (!document.hidden) requestFrame(); };
  document.addEventListener("visibilitychange", onVis);

  sizeCanvas();
  reportFront();
  requestFrame();
  if (reduced) requestFrame(); // one still frame even under reduced motion

  return {
    next: () => { startDeal(rtl ? -1 : 1, performance.now()); lastDealEnd = performance.now() + DEAL_MS; requestFrame(); },
    destroy: () => {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("click", onClick);
      if (gl) {
        tex.forEach((t) => gl!.deleteTexture(t));
        if (shadowTex) gl.deleteTexture(shadowTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (prog) gl.deleteProgram(prog);
      }
    },
  };
}
