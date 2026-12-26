import Link from "next/link";
import { Store } from "lucide-react";
import { cn } from "@/lib/cn";

export interface LogoProps {
  /** Đặt href="" để hiển thị tĩnh (không phải link). */
  href?: string;
  className?: string;
  /** Dùng chữ trắng cho nền tối (trang admin, chọn vai trò). */
  onDark?: boolean;
}

export function Logo({ href = "/", className, onDark }: LogoProps) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className="flex h-9 w-9 items-center justify-center rounded-field bg-linear-to-br from-brand-600 to-flame-500 text-white shadow-sm-p"
      >
        <Store className="h-5 w-5" />
      </span>
      <span
        className={cn(
          "text-xl font-black tracking-tight",
          onDark
            ? "text-white"
            : "bg-linear-to-r from-brand-700 to-flame-600 bg-clip-text text-transparent dark:from-brand-400 dark:to-flame-300",
        )}
      >
        SinhVienMarket
      </span>
    </>
  );

  const classes = cn("inline-flex items-center gap-2.5", className);

  if (!href) return <span className={classes}>{content}</span>;
  return (
    <Link href={href} className={classes} aria-label="SinhVienMarket">
      {content}
    </Link>
  );
}
