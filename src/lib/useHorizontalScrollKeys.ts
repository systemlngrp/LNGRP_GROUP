import { useEffect, type RefObject } from "react";

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
};

/** Shift+wheel and ←/→, Shift+←/→, Home/End scroll a wide table left/right. */
export function useHorizontalScrollKeys(ref: RefObject<HTMLElement | null>, step = 120) {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.shiftKey || box.scrollWidth <= box.clientWidth) return;
      const d = e.deltaX || e.deltaY;
      if (!d) return;
      e.preventDefault();
      box.scrollLeft += d;
    };
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (box.scrollWidth <= box.clientWidth) return;
      let left: number | null = null;
      const big = box.clientWidth * 0.9;
      if (e.key === "ArrowRight") left = box.scrollLeft + (e.shiftKey ? big : step);
      else if (e.key === "ArrowLeft") left = box.scrollLeft - (e.shiftKey ? big : step);
      else if (e.key === "Home") left = 0;
      else if (e.key === "End") left = box.scrollWidth;
      if (left === null) return;
      e.preventDefault();
      box.scrollTo({ left, behavior: "smooth" });
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      box.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  });
}
