"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/**
 * Scroll-reveal wrapper (Motion). Uses the shared 200ms token curve via
 * duration 0.2+stagger; the global reduced-motion CSS collapses it for
 * users who prefer reduced motion.
 */
export function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.35, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
