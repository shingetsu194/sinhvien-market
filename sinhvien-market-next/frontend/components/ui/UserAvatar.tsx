"use client";

import { useEffect, useState } from "react";
import { USE_MOCK } from "@/lib/config";

/**
 * One avatar for every page (header, profile, public profile, leaderboard, chat,
 * product seller). The picture always comes from the same place — the user's
 * avatar endpoint (DB blob, else their Google photo) — unless the caller already
 * has the image (e.g. the data URL just uploaded). When there is no picture the
 * initial letter on the brand gradient is drawn instead.
 */

const AVATAR_EVENT = "svm:avatar-updated";

/** Call after the signed-in user uploads a new avatar so every copy on screen reloads. */
export function announceAvatarChange(userId: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: { userId } }));
}

export function avatarSrcFor(userId: number, version = 0): string | null {
  if (USE_MOCK || !userId) return null;
  const v = version ? `&v=${version}` : "";
  return `/users/avatar?id=${userId}&fallback=none${v}`;
}

const SIZES = {
  xs: "h-6 w-6 text-[11px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-12 w-12 text-base",
  xl: "h-14 w-14 text-lg",
  "2xl": "h-24 w-24 text-3xl sm:h-28 sm:w-28",
} as const;

export type AvatarSize = keyof typeof SIZES;

export function UserAvatar({
  userId,
  name,
  src,
  size = "md",
  shape = "circle",
  className = "",
}: {
  userId?: number | null;
  name: string;
  /** Image already known to the caller (data URL / absolute URL). */
  src?: string | null;
  size?: AvatarSize;
  shape?: "circle" | "rounded";
  className?: string;
}) {
  const [version, setVersion] = useState(0);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: number }>).detail;
      if (detail?.userId === userId) setVersion(Date.now());
    };
    window.addEventListener(AVATAR_EVENT, onChange);
    return () => window.removeEventListener(AVATAR_EVENT, onChange);
  }, [userId]);

  const resolved = src || avatarSrcFor(userId ?? 0, version);
  const radius = shape === "circle" ? "rounded-full" : "rounded-2xl";
  const base = `${SIZES[size]} ${radius} shrink-0 ${className}`;
  const initial = name.trim().charAt(0).toLocaleUpperCase("vi") || "U";

  if (resolved && failedSrc !== resolved) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolved}
        alt={`Ảnh đại diện ${name}`}
        data-testid="user-avatar"
        className={`${base} bg-surface-2 object-cover`}
        onError={() => setFailedSrc(resolved)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      data-testid="user-avatar"
      className={`${base} inline-flex items-center justify-center bg-linear-to-br from-brand-600 to-flame-500 font-extrabold text-white`}
    >
      {initial}
    </span>
  );
}
