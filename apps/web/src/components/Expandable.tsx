import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

/**
 * Anything that appears inside a card (a form, an inline error) opens and closes through this:
 * height 0 to auto with a fade, about 200 ms, ease-out. Reduced motion makes it instant. The
 * cards below follow the height, so they slide instead of jumping.
 *
 * The animated wrapper has no vertical margin and its parent must not space it with `gap` or
 * `space-y`: that spacing would stay until the block unmounts and make the last pixels jump. The
 * spacing lives inside, as padding on an inner div, so it shrinks together with the height. The
 * side padding (cancelled by the side margin) and bottom padding only keep focus rings from being
 * clipped by overflow-hidden.
 */
export function Expandable({ show, children }: { show: boolean; children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const transition = { duration: reduceMotion ? 0 : 0.2, ease: "easeOut" } as const;
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key="expandable"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={transition}
          className="-mx-1 overflow-hidden px-1"
        >
          <div className="pt-2 pb-1">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
