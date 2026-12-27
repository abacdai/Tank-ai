import { useEffect, useRef } from 'react';

/** Bộ đếm FPS luôn hiển thị góc màn hình; ghi thẳng DOM để không re-render React. */
export function FpsCounter() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let start = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      frames += 1;
      if (now - start >= 500) {
        if (ref.current) ref.current.textContent = `${Math.round((frames * 1000) / (now - start))} FPS`;
        frames = 0;
        start = now;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      ref={ref}
      className="font-mono-tabular pointer-events-none fixed bottom-2 right-2 z-[60] rounded-lg border border-[#1C2026]/15 bg-[#FAF8F4]/92 px-2.5 py-0.5 text-[11px] font-bold text-[#1C2026] shadow-sm"
    >
      -- FPS
    </div>
  );
}
