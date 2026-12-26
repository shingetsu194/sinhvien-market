"use client";

import { useSyncExternalStore, type MouseEvent } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/cn";

const STORAGE_KEY = "svmarket_theme";

function subscribe(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

const getSnapshot = () => document.documentElement.classList.contains("dark");
const getServerSnapshot = () => false;

export function ThemeToggle({ className }: { className?: string }) {
  const dark = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function apply(next: boolean) {
    document.documentElement.classList.toggle("dark", next);
    try {
      // Chỉ lưu lựa chọn giao diện, không lưu dữ liệu nhạy cảm.
      localStorage.setItem(STORAGE_KEY, next ? "dark" : "light");
    } catch {
      /* trình duyệt chặn localStorage: bỏ qua */
    }
  }

  // Giao diện mới lan ra thành vòng tròn từ chính nút bấm (View Transitions API).
  // Trình duyệt chưa hỗ trợ hoặc người dùng bật "giảm chuyển động" thì đổi ngay, không hiệu ứng.
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    const next = !dark;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof document.startViewTransition !== "function") {
      apply(next);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    const transition = document.startViewTransition(() => apply(next));
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 560,
            easing: "cubic-bezier(0.16, 1, 0.3, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        /* chuyển cảnh bị bỏ qua: giao diện đã đổi xong */
      });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      data-testid="theme-toggle"
      aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
      aria-pressed={dark}
      suppressHydrationWarning
      className={cn(
        "inline-flex h-10 w-10 items-center justify-center rounded-field border-2 border-border bg-surface text-fg",
        "transition-colors hover:border-primary hover:text-primary",
        className,
      )}
    >
      {dark ? (
        <Sun key="sun" className="svm-icon-swap h-4 w-4" aria-hidden="true" />
      ) : (
        <Moon key="moon" className="svm-icon-swap h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}
