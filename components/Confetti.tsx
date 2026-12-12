"use client";
const COLORS = ["#0F7C6E", "#3CC2AE", "#F2B33D", "#E8684A", "#5B8DEF", "#B26ADB"];

// A short, quiet burst of confetti. Respects reduced-motion.
export function Confetti() {
  const bits = Array.from({ length: 48 }, (_, i) => ({
    left: (i * 37) % 100, delay: (i % 12) * 0.05, dur: 1.4 + ((i * 13) % 10) / 10, color: COLORS[i % COLORS.length], rot: (i * 47) % 360, w: 6 + (i % 3) * 2,
  }));
  return (
    <div className="confetti" aria-hidden="true">
      {bits.map((b, i) => <i key={i} style={{ left: `${b.left}%`, animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s`, background: b.color, width: b.w, height: b.w * 0.5, transform: `rotate(${b.rot}deg)` }} />)}
    </div>
  );
}
