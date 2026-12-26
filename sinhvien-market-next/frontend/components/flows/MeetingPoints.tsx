"use client";

import { useState } from "react";
import { Camera, Clock3, LoaderCircle, LocateFixed, MapPin, MessageCircle, Navigation, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  currentPosition,
  getMeetingSuggestions,
  MEETING_POINT_KIND_VI,
  walkingDirectionsUrl,
  type Coordinates,
  type MeetingSuggestion,
} from "@/lib/api/campus";

/** List of suggested meeting points; shared by the product page and /nearby. */
export function MeetingPointList({
  items,
  sellerKnown = true,
  onPick,
  busy = false,
}: {
  items: MeetingSuggestion[];
  sellerKnown?: boolean;
  onPick?: (point: MeetingSuggestion) => void;
  busy?: boolean;
}) {
  return (
    <ul className="space-y-2">
      {items.map((p) => (
        <li key={p.id} className="rounded-xl border border-border bg-surface p-3" data-testid={`meeting-point-${p.id}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-bold text-fg">
                <MapPin className="h-4 w-4 shrink-0 text-primary" />
                {p.name}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {MEETING_POINT_KIND_VI[p.kind]} · {p.openHours}
                {!p.openNow && <span className="ml-1 font-semibold text-rose-600">(đang đóng cửa)</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {p.hasGuard && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3 w-3" /> Bảo vệ
                </span>
              )}
              {p.hasCamera && (
                <span className="inline-flex items-center gap-1 rounded-full bg-flame-500/10 px-2 py-0.5 text-[11px] font-bold text-flame-700 dark:text-flame-300">
                  <Camera className="h-3 w-3" /> Camera
                </span>
              )}
            </div>
          </div>
          <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-fg">
            {p.buyerKm !== null && (
              <span>
                Bạn: ~{p.buyerKm} km · {p.buyerWalkMin} phút đi bộ
              </span>
            )}
            {sellerKnown && p.sellerKm !== null && (
              <span>
                Người bán: ~{p.sellerKm} km · {p.sellerWalkMin} phút
              </span>
            )}
          </p>
          {p.note && <p className="mt-1 text-xs text-muted">{p.note}</p>}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {onPick && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onPick(p)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline disabled:cursor-wait disabled:opacity-60"
              >
                <MessageCircle className="h-3.5 w-3.5" /> Hẹn ở đây
              </button>
            )}
            {Number.isFinite(p.lat) && Number.isFinite(p.lng) && (
              <a
                href={walkingDirectionsUrl(p.lat, p.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline dark:text-emerald-300"
              >
                <Navigation className="h-3.5 w-3.5" /> Chỉ đường đi bộ
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Product page: suggests safe meeting points fair to both buyer and seller.
 * Uses the buyer's dorm building, or the device position if they choose to share it.
 */
export function MeetingPointsPanel({
  productId,
  onPick,
}: {
  productId: number;
  onPick?: (point: MeetingSuggestion) => Promise<void>;
}) {
  const [result, setResult] = useState<{ buyerLabel: string | null; sellerLabel: string | null; suggestions: MeetingSuggestion[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");

  // One request at a time; failures are shown here instead of an unhandled rejection.
  async function pick(point: MeetingSuggestion) {
    if (!onPick || picking) return;
    setPicking(true);
    setError("");
    try {
      await onPick(point);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không mở được cuộc trò chuyện. Vui lòng thử lại.");
      setPicking(false);
    }
  }

  async function load(position?: Coordinates | null) {
    setLoading(true);
    setError("");
    try {
      setResult(await getMeetingSuggestions(productId, position));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lấy được gợi ý điểm hẹn.");
    } finally {
      setLoading(false);
    }
  }

  async function locateMe() {
    try {
      await load(await currentPosition());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lấy được vị trí.");
    }
  }

  return (
    <section aria-label="Điểm hẹn an toàn" className="mt-5 space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-extrabold text-fg">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Điểm hẹn an toàn
        </p>
        <div className="flex flex-wrap gap-2">
          {!result && (
            <Button type="button" variant="secondary" disabled={loading} onClick={() => void load()}>
              {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
              Gợi ý điểm hẹn
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={loading} onClick={() => void locateMe()}>
            <LocateFixed className="h-4 w-4" />
            Dùng vị trí hiện tại
          </Button>
        </div>
      </div>
      {result && (
        <>
          <p className="flex items-center gap-1 text-xs text-muted">
            <Clock3 className="h-3.5 w-3.5" />
            Tính từ {result.buyerLabel ?? "vị trí người bán"}
            {result.sellerLabel ? ` và chỗ ở của người bán (${result.sellerLabel})` : " (người bán chưa có chỗ ở KTX đã xác nhận)"}.
            Ưu tiên nơi đông người, có camera/bảo vệ, công bằng quãng đường cho hai bên.
          </p>
          <MeetingPointList
            items={result.suggestions}
            sellerKnown={result.sellerLabel !== null}
            onPick={onPick ? (p) => void pick(p) : undefined}
            busy={picking}
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-xs font-semibold text-rose-600">
          {error}
        </p>
      )}
    </section>
  );
}
