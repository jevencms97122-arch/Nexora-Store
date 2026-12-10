import { useIsPhone } from "../lib/useMedia";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

interface Props {
  title: string;
  onMore?: () => void;
  children: ReactNode;
  /** Horizontal padding, so the shelf can bleed to the edges of its container. */
  gutter?: number;
}

/** Horizontally scrolling shelf, Play Store style, with arrows on hover. */
export function Row({ title, onMore, children, gutter: wanted }: Props) {
  const phone = useIsPhone();
  const gutter = phone ? 16 : (wanted ?? 32);
  const ref = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update]);

  const scroll = (dir: number) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  const arrow = "absolute top-[38%] z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-surface text-fg opacity-0 shadow-lg shadow-black/20 transition-opacity duration-150 group-hover/row:opacity-100 focus-visible:opacity-100";

  return (
    <section className="group/row relative">
      <div className="mb-3.5 flex items-end justify-between" style={{ paddingInline: gutter }}>
        <h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>
        {onMore && (
          <button onClick={onMore} className="text-[13px] font-medium text-accent hover:underline">
            Tout voir
          </button>
        )}
      </div>
      <div className="relative">
        <motion.div
          ref={ref}
          layoutScroll
          onScroll={update}
          className="no-scrollbar flex snap-x gap-4 overflow-x-auto pt-1 pb-3 sm:gap-5"
          style={{ paddingInline: gutter, scrollPaddingInline: gutter }}
        >
          {children}
        </motion.div>
        <button
          aria-label="Précédent"
          onClick={() => scroll(-1)}
          className={`${arrow} left-3 ${canLeft ? "" : "invisible"}`}
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          aria-label="Suivant"
          onClick={() => scroll(1)}
          className={`${arrow} right-3 ${canRight ? "" : "invisible"}`}
        >
          <ChevronRight className="size-5" />
        </button>
      </div>
    </section>
  );
}
