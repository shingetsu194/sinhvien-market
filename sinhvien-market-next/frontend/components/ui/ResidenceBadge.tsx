"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Building2, Clock3, House, ShieldCheck } from "lucide-react";
import type { AuthUser, ResidenceStatus } from "@/lib/api/types";
import { cn } from "@/lib/cn";

/*
 * "Cư dân KTX" / "Ngoài KTX" at a glance. The status comes from the bed the dormitory office
 * assigned (residence_bed_allocations), never from the address a student typed in their profile.
 * Other people only see the building; the room and end date are shown to the student themself.
 */

const PILL = "inline-flex items-center rounded-full border font-bold whitespace-nowrap";
const SIZE = {
  xs: "gap-0.5 px-1.5 py-0.5 text-[10px] [&_svg]:h-2.5 [&_svg]:w-2.5",
  sm: "gap-1 px-2 py-0.5 text-[11px] [&_svg]:h-3 [&_svg]:w-3",
  md: "gap-1.5 px-2.5 py-1 text-xs [&_svg]:h-3.5 [&_svg]:w-3.5",
} as const;

export const RESIDENT_TONE =
  "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300";
export const OUTSIDE_TONE =
  "border-stone-300 bg-stone-100 text-stone-600 dark:border-stone-600 dark:bg-stone-700/40 dark:text-stone-200";
const PENDING_TONE =
  "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-500/15 dark:text-amber-200";
const STAFF_TONE =
  "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-500/15 dark:text-violet-200";

/** Seller, chat partner or public profile: resident of which building, or outside. */
export function ResidentBadge({
  resident,
  building,
  size = "sm",
  className,
}: {
  /** undefined = the API did not say (mock data): show nothing rather than guess. */
  resident?: boolean;
  building?: string | null;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  if (resident === undefined) return null;
  return resident ? (
    <span
      data-testid="resident-badge"
      data-resident="yes"
      title="Đang ở ký túc xá (theo dữ liệu xếp phòng của Ban quản lý KTX)"
      className={cn(PILL, SIZE[size], RESIDENT_TONE, className)}
    >
      <Building2 aria-hidden="true" />
      Cư dân KTX{building ? ` · ${building}` : ""}
    </span>
  ) : (
    <span
      data-testid="resident-badge"
      data-resident="no"
      title="Không có chỗ ở ký túc xá đang hiệu lực"
      className={cn(PILL, SIZE[size], OUTSIDE_TONE, className)}
    >
      <House aria-hidden="true" />
      Ngoài KTX
    </span>
  );
}

type Look = { label: string; short: string; detail: string; tone: string; ring: string; icon: typeof Building2 };

/** How the signed-in user's own status is shown (null for admins). */
export function myResidenceLook(user: AuthUser | null): Look | null {
  if (!user || user.role !== "student") return null;
  const residence: ResidenceStatus | null | undefined = user.residence;
  const roles = user.roles ?? [];
  if (residence?.status === "resident") {
    const until = residence.until ? new Date(`${residence.until}T00:00:00`).toLocaleDateString("vi-VN") : null;
    return {
      label: `Cư dân KTX${residence.buildingName ? ` · ${residence.buildingName}` : ""}`,
      short: `KTX${residence.buildingName ? ` · ${residence.buildingName}` : ""}`,
      detail: [residence.roomNumber ? `Phòng ${residence.roomNumber}` : null, until ? `ở đến ${until}` : null]
        .filter(Boolean)
        .join(" · "),
      tone: RESIDENT_TONE,
      ring: "ring-2 ring-emerald-500 ring-offset-1 ring-offset-white dark:ring-offset-stone-900",
      icon: Building2,
    };
  }
  if (roles.includes("dorm_manager") || roles.includes("service_staff")) {
    return {
      label: roles.includes("dorm_manager") ? "Ban quản lý KTX" : "Nhân viên dịch vụ KTX",
      short: "Cán bộ KTX",
      detail: "Tài khoản cán bộ, không phải cư dân",
      tone: STAFF_TONE,
      ring: "ring-2 ring-violet-500 ring-offset-1 ring-offset-white dark:ring-offset-stone-900",
      icon: ShieldCheck,
    };
  }
  if (residence?.status === "pending") {
    return {
      label: "Chờ xếp phòng KTX",
      short: "Chờ xếp phòng",
      detail: "Đơn đăng ký đang được xét hoặc chờ nhận giường",
      tone: PENDING_TONE,
      ring: "ring-2 ring-amber-400 ring-offset-1 ring-offset-white dark:ring-offset-stone-900",
      icon: Clock3,
    };
  }
  return {
    label: "Ngoài KTX",
    short: "Ngoài KTX",
    detail: "Bạn chưa có chỗ ở KTX đang hiệu lực",
    tone: OUTSIDE_TONE,
    ring: "ring-2 ring-stone-300 ring-offset-1 ring-offset-white dark:ring-stone-500 dark:ring-offset-stone-900",
    icon: House,
  };
}

/** Header chip for the signed-in student; opens the residence page. */
const GREETED_KEY = "svm_residence_chip_greeted";

export function MyResidenceChip({
  user,
  compact = false,
  greet = false,
  className,
}: {
  user: AuthUser | null;
  /** Short label for the crowded top bar; the full one is in the account menu. */
  compact?: boolean;
  /** Glow twice the first time per browser session so the visitor notices their status. */
  greet?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const look = myResidenceLook(user);
  const visible = look !== null;

  useEffect(() => {
    const node = ref.current;
    // The top bar renders a desktop and a mobile copy; only the one on screen may claim the greeting.
    if (!greet || !visible || !node || node.offsetParent === null) return;
    try {
      if (sessionStorage.getItem(GREETED_KEY)) return;
      sessionStorage.setItem(GREETED_KEY, "1");
    } catch {
      return;
    }
    node.classList.add("svm-chip-hello");
  }, [greet, visible]);

  if (!look) return null;
  const Icon = look.icon;
  return (
    <Link
      ref={ref}
      href="/residence"
      data-testid="my-residence-chip"
      data-status={user?.residence?.status ?? "outside"}
      title={`${look.label}${look.detail ? ` – ${look.detail}` : ""}`}
      className={cn(PILL, SIZE.md, look.tone, "shrink-0 no-underline transition hover:brightness-95", className)}
    >
      <Icon aria-hidden="true" />
      {compact ? look.short : look.label}
    </Link>
  );
}
