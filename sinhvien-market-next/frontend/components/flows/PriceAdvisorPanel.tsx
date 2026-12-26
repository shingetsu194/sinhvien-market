"use client";

import { useState } from "react";
import { BadgeCheck, LoaderCircle, MessageCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { AuthUser } from "@/lib/api/types";
import { PriceSourcesBlock } from "@/components/flows/PriceSources";
import { getPriceAdvice, type PriceAdvice } from "@/lib/api/user-flows";

const vnd = (value: number) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);

const VERDICT: Record<NonNullable<PriceAdvice["verdict"]>, { label: string; className: string }> = {
  cheap: { label: "Giá đang rẻ hơn mặt bằng", className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  fair: { label: "Giá hợp lý", className: "bg-flame-500/10 text-flame-700 dark:text-flame-300" },
  high: { label: "Giá đang cao hơn mặt bằng", className: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
};

const CONFIDENCE: Record<PriceAdvice["confidence"], string> = {
  high: "độ tin cậy cao",
  medium: "độ tin cậy trung bình",
  low: "ít dữ liệu, chỉ để tham khảo",
  none: "chưa đủ dữ liệu",
};

/**
 * "Trợ lý trả giá AI" on a listing. Buyers get a fair range, an opening offer, a ceiling,
 * quick-deal conditions and a ready message; the seller sees how their price compares.
 */
export function PriceAdvisorPanel({
  user,
  productId,
  onUseOffer,
}: {
  user: AuthUser;
  productId: number;
  /** Buyer chose to send the suggested offer (opens the chat with it filled in). */
  onUseOffer?: (offer: number, message: string | null) => Promise<void>;
}) {
  const [advice, setAdvice] = useState<PriceAdvice | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      setAdvice(await getPriceAdvice(user, { productId, research: true }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lấy được gợi ý giá.");
    } finally {
      setLoading(false);
    }
  }

  if (!advice) {
    return (
      <div className="mt-5">
        <Button type="button" variant="secondary" disabled={loading} onClick={() => void load()}>
          {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Trợ lý trả giá AI
        </Button>
        {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-600">{error}</p>}
      </div>
    );
  }

  const buyer = advice.role === "buyer";
  return (
    <section aria-label="Trợ lý trả giá AI" className="mt-5 space-y-3 rounded-2xl border border-primary/25 bg-primary/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-extrabold text-fg">
          <Sparkles className="h-4 w-4 text-primary" />
          Trợ lý trả giá AI
        </p>
        {advice.verdict && (
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${VERDICT[advice.verdict].className}`}>
            {VERDICT[advice.verdict].label}
          </span>
        )}
      </div>

      {advice.fairRange ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-3">
          <div className="rounded-xl bg-surface p-3">
            <dt className="text-xs text-muted">Khoảng giá hợp lý</dt>
            <dd className="font-black text-fg">
              {vnd(advice.fairRange.low)} – {vnd(advice.fairRange.high)}
            </dd>
          </div>
          {buyer && advice.suggestedOffer !== null && (
            <div className="rounded-xl bg-surface p-3">
              <dt className="text-xs text-muted">Nên mở lời ở mức</dt>
              <dd className="font-black text-primary" data-testid="suggested-offer">{vnd(advice.suggestedOffer)}</dd>
            </div>
          )}
          {buyer && advice.maxPrice !== null && (
            <div className="rounded-xl bg-surface p-3">
              <dt className="text-xs text-muted">Không nên trả quá</dt>
              <dd className="font-black text-fg">{vnd(advice.maxPrice)}</dd>
            </div>
          )}
          {!buyer && advice.fairPrice !== null && (
            <div className="rounded-xl bg-surface p-3">
              <dt className="text-xs text-muted">Giá thị trường</dt>
              <dd className="font-black text-fg">{vnd(advice.fairPrice)}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="text-sm text-muted">{advice.basis}</p>
      )}

      {advice.terms.length > 0 && (
        <div>
          <p className="text-xs font-bold text-fg">{buyer ? "Điều kiện giúp chốt nhanh" : "Gợi ý cho người bán"}</p>
          <ul className="mt-1 space-y-1">
            {advice.terms.map((term) => (
              <li key={term.code} className="flex gap-1.5 text-xs leading-5 text-muted">
                <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                {term.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {buyer && advice.message && (
        <blockquote className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-fg">
          {advice.message}
        </blockquote>
      )}

      <p className="text-[11px] text-muted">
        {advice.basis} ({CONFIDENCE[advice.confidence]}).
      </p>
      <PriceSourcesBlock advice={advice} />

      {buyer && advice.suggestedOffer !== null && onUseOffer && (
        <Button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await onUseOffer(advice.suggestedOffer as number, advice.message);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Không mở được cuộc trò chuyện.");
              setBusy(false);
            }
          }}
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
          Nhắn người bán với mức {vnd(advice.suggestedOffer)}
        </Button>
      )}
      {error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}
    </section>
  );
}
