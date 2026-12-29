/** The only colours left in the monochrome app: the 5 importance tag colours (white text passes on each). */
export const IMP_COLORS = ["#57606a", "#1d4ed8", "#a16207", "#c2410c", "#b91c1c"] as const;
export const IMP_KEYS = ["imp1", "imp2", "imp3", "imp4", "imp5"] as const;

export function impColor(importance: number | undefined | null): string {
  const i = Math.max(1, Math.min(5, Math.round(Number(importance) || 3))) - 1;
  return IMP_COLORS[i];
}
export function impKey(importance: number | undefined | null): string {
  const i = Math.max(1, Math.min(5, Math.round(Number(importance) || 3))) - 1;
  return IMP_KEYS[i];
}
