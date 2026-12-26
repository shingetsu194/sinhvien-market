"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/**
 * Cánh hoa phượng rơi chậm ở đầu trang chủ – điểm nhấn của tông màu "hoa phượng".
 * - Chỉ trang trí (aria-hidden, không nhận chuột), nằm dưới nội dung.
 * - Vị trí cố định (không random) để server và trình duyệt vẽ giống nhau.
 * - Tự dừng khi phần đầu trang khuất khỏi màn hình; ẩn hẳn khi bật "giảm chuyển động" (globals.css).
 */
const PETALS: Array<{
  x: string;
  size: number;
  dur: number;
  delay: number;
  drift: number;
  spin: number;
  o: number;
  tone: 0 | 1 | 2;
}> = [
  { x: "2%", size: 26, dur: 18, delay: -2, drift: 50, spin: 38, o: 0.85, tone: 0 },
  { x: "49%", size: 22, dur: 21, delay: -11, drift: 40, spin: 52, o: 0.75, tone: 1 },
  { x: "54%", size: 30, dur: 19, delay: -5, drift: 70, spin: 30, o: 0.8, tone: 2 },
  { x: "58%", size: 18, dur: 24, delay: -16, drift: 30, spin: 60, o: 0.65, tone: 0 },
  { x: "65%", size: 24, dur: 18, delay: -9, drift: -60, spin: 44, o: 0.8, tone: 1 },
  { x: "72%", size: 28, dur: 22, delay: -3, drift: 50, spin: 34, o: 0.8, tone: 0 },
  { x: "79%", size: 20, dur: 20, delay: -14, drift: -30, spin: 56, o: 0.7, tone: 2 },
  { x: "86%", size: 26, dur: 17, delay: -7, drift: 60, spin: 40, o: 0.85, tone: 1 },
  { x: "89%", size: 18, dur: 23, delay: -19, drift: -40, spin: 48, o: 0.65, tone: 0 },
  { x: "92%", size: 30, dur: 20, delay: -12, drift: -50, spin: 36, o: 0.8, tone: 2 },
  { x: "95%", size: 22, dur: 16, delay: -4, drift: -70, spin: 50, o: 0.75, tone: 0 },
  { x: "98%", size: 20, dur: 25, delay: -21, drift: -60, spin: 42, o: 0.7, tone: 1 },
];

// Ba sắc cánh phượng: đỏ son, cam đỏ, cam nắng
const TONES = [
  ["#ef5a2f", "#b13317"],
  ["#fa7b52", "#cc3b18"],
  ["#fea42b", "#da6309"],
] as const;

export function PhuongPetals() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      node.dataset.paused = entry.isIntersecting ? "false" : "true";
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="svm-petals" aria-hidden="true" data-testid="phuong-petals">
      {PETALS.map((p, i) => (
        <span
          key={i}
          className="svm-petal"
          style={
            {
              "--x": p.x,
              "--size": `${p.size}px`,
              "--dur": `${p.dur}s`,
              "--delay": `${p.delay}s`,
              "--drift": `${p.drift}px`,
              "--spin": `${p.spin}deg`,
              "--o": p.o,
            } as CSSProperties
          }
        >
          {/* Cánh phượng: bản rộng, mép lượn, cuống nhỏ như móng */}
          <svg viewBox="0 0 20 24">
            {/* Mỗi cánh tự mang dải màu: tham chiếu gradient dùng chung giữa các <svg> không ổn định trên Chrome */}
            <defs>
              <linearGradient id={`svm-petal-g${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={TONES[p.tone][0]} />
                <stop offset="100%" stopColor={TONES[p.tone][1]} />
              </linearGradient>
            </defs>
            <path
              d="M10 23.5c-.6-3-2.4-4.6-4.6-6.6C3 14.7 1.2 12.2 1.6 8.6 2 5 4.6 2.6 7.6 2.9c1 .1 1.8.6 2.4 1.3.6-.7 1.4-1.2 2.4-1.3 3-.3 5.6 2.1 6 5.7.4 3.6-1.4 6.1-3.8 8.3-2.2 2-4 3.6-4.6 6.6Z"
              fill={`url(#svm-petal-g${i})`}
            />
            <path
              d="M10 21c0-4.5.2-9.5 0-15.5"
              stroke="rgba(255,226,196,0.55)"
              strokeWidth="0.8"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
        </span>
      ))}
    </div>
  );
}
