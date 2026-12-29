import { useEffect, useRef } from "react";
import { mountHeroDeck, type HeroCard } from "./heroDeck";

/** Thin React wrapper around the WebGL deck: mounts it, re-mounts when theme/language/cards change. */
export function HeroDeck(props: { cards: HeroCard[]; theme: "light" | "dark"; rtl: boolean; label: string; onIndex?: (index: number) => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const cb = useRef(props.onIndex);
  cb.current = props.onIndex;
  const { cards, theme, rtl } = props;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduced = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const handle = mountHeroDeck(cv, { cards, theme, rtl, reducedMotion: reduced, onCard: (i) => cb.current?.(i) });
    return () => handle.destroy();
  }, [cards, theme, rtl]);
  return <canvas ref={ref} className="hero-deck" role="img" aria-label={props.label} />;
}
