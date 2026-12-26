"use client";

import { CheckCircle2, CircleDashed, ExternalLink, Info, ScanSearch, TriangleAlert } from "lucide-react";
import type { PriceAdvice, PriceImageScan } from "@/lib/api/user-flows";

const vnd = (value: number) => `${value.toLocaleString("vi-VN")}đ`;

export const CONDITION_LABEL: Record<PriceImageScan["condition"], string> = {
  new: "Mới",
  like_new: "Như mới",
  used: "Đã sử dụng",
  worn: "Cũ, có hư hại",
};

const SCAN_CONFIDENCE: Record<PriceImageScan["confidence"], string> = {
  high: "độ tin cậy cao",
  medium: "độ tin cậy trung bình",
  low: "ảnh chưa rõ, chỉ để tham khảo",
};

type Steps = NonNullable<PriceAdvice["steps"]>;

const STEP_TEXT = {
  scan: {
    done: "Đã quét ảnh, xem tình trạng thật của món đồ",
    skipped: "Bỏ qua – chưa có ảnh",
    failed: "Chưa quét được ảnh lúc này",
    mismatch: "Ảnh không khớp tiêu đề nên không dùng để định giá",
  },
  market: {
    done: "Đã tra giá thị trường qua Google Search",
    estimate: "Giá thị trường do AI Gemini ước tính",
    skipped: "Không tra giá bên ngoài",
    failed: "Chưa tra được giá thị trường lúc này",
  },
} as const;

/**
 * The order the AI worked in for a new listing: (1) scan the photo, (2) market price,
 * (3) blend with listings on SinhVienMarket – so the seller sees the photo came first.
 */
export function PriceStepsTrace({ steps, comparables }: { steps: Steps; comparables: number }) {
  const rows: Array<{ key: string; title: string; text: string; ok: boolean | null }> = [
    { key: "scan", title: "Quét ảnh", text: STEP_TEXT.scan[steps.scan], ok: steps.scan === "done" ? true : steps.scan === "skipped" ? null : false },
    { key: "market", title: "Giá thị trường", text: STEP_TEXT.market[steps.market], ok: steps.market === "done" || steps.market === "estimate" ? true : steps.market === "skipped" ? null : false },
    { key: "blend", title: "Kết hợp dữ liệu sàn", text: comparables > 0 ? `So với ${comparables} món tương tự trên SinhVienMarket` : "Chưa có món tương tự trên sàn", ok: true },
  ];
  return (
    <ol data-testid="price-steps" aria-label="Các bước định giá" className="svm-steps-in grid gap-1.5 text-[11px] leading-4 sm:grid-cols-3">
      {rows.map((row, index) => (
        <li
          key={row.key}
          data-step={row.key}
          data-state={row.key === "scan" ? steps.scan : row.key === "market" ? steps.market : "done"}
          className="flex items-start gap-1.5 rounded-lg bg-surface px-2 py-1.5"
        >
          {row.ok === true ? (
            <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" />
          ) : row.ok === null ? (
            <CircleDashed className="mt-px h-3.5 w-3.5 shrink-0 text-muted" />
          ) : (
            <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600" />
          )}
          <span>
            <b className="text-fg">
              {index + 1}. {row.title}
            </b>
            <span className="block text-muted">{row.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What Gemini saw in the seller's photo before any price was given. */
export function PriceImageScanCard({
  scan,
  sellerCondition,
  conditionUsed,
}: {
  scan: PriceImageScan;
  sellerCondition?: string;
  conditionUsed?: string;
}) {
  const name = [scan.item, scan.brand, scan.model].filter(Boolean).join(" · ");
  return (
    <div data-testid="price-image-scan" className="rounded-xl border border-primary/20 bg-surface p-3 text-xs leading-5">
      <p className="flex items-center gap-1.5 font-bold text-fg">
        <ScanSearch className="h-4 w-4 text-primary" />
        Kết quả quét ảnh: {name}
      </p>
      <p className="mt-1 text-muted">
        Tình trạng nhìn thấy: <b className="text-fg">{CONDITION_LABEL[scan.condition]}</b> ({SCAN_CONFIDENCE[scan.confidence]})
        {scan.summary ? ` — ${scan.summary}` : ""}
      </p>
      {!scan.matchesTitle && (
        <p data-testid="price-image-mismatch" className="mt-1 font-semibold text-rose-600">
          Ảnh có vẻ không phải món trong tiêu đề — hãy kiểm tra lại ảnh hoặc tiêu đề.
        </p>
      )}
      {scan.defects.length > 0 && (
        <p className="mt-1 text-muted">Dấu vết thấy được: {scan.defects.join(", ")}.</p>
      )}
      {scan.adjusted && conditionUsed && (
        <p data-testid="price-condition-adjusted" className="mt-1 font-semibold text-amber-700 dark:text-amber-300">
          Bạn chọn “{CONDITION_LABEL[sellerCondition as PriceImageScan["condition"]] ?? sellerCondition}” nhưng ảnh cho thấy “
          {CONDITION_LABEL[conditionUsed as PriceImageScan["condition"]] ?? conditionUsed}”: giá được tính theo tình trạng thực tế.
        </p>
      )}
    </div>
  );
}

/**
 * Market price outside the platform, the web pages behind it and the
 * "Định giá … – Nguồn: …" line, so users see where every number comes from.
 */
export function PriceSourcesBlock({ advice }: { advice: PriceAdvice }) {
  const market = advice.market;
  const estimate = market?.method === "ai_estimate";
  return (
    <div className="space-y-2">
      {(advice.platformRange || market) && (
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          {advice.platformRange && (
            <div className="rounded-xl bg-surface p-3">
              <dt className="text-muted">Trên SinhVienMarket ({advice.platformRange.count} món tương tự)</dt>
              <dd className="font-bold text-fg">
                {vnd(advice.platformRange.low)} – {vnd(advice.platformRange.high)}
              </dd>
            </div>
          )}
          {market && (
            <div data-testid="price-market" className="rounded-xl bg-surface p-3">
              <dt className="text-muted">
                Thị trường ngoài {estimate ? "(AI Gemini ước tính)" : "(tra qua Google Search)"}
              </dt>
              <dd className="font-bold text-fg">
                {market.usedLow !== null && market.usedHigh !== null
                  ? `Đồ cũ ${vnd(market.usedLow)} – ${vnd(market.usedHigh)}`
                  : "Chưa rõ giá đồ cũ"}
                {market.newPrice !== null ? ` · mua mới ~${vnd(market.newPrice)}` : ""}
              </dd>
              {market.note && <p className="mt-1 text-muted">{market.note}</p>}
            </div>
          )}
        </dl>
      )}
      {market && market.sources.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 text-[11px]" aria-label="Nguồn tham khảo bên ngoài">
          {market.sources.map((source) => (
            <li key={source.url}>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-muted hover:text-primary"
              >
                {source.title}
                <ExternalLink className="h-3 w-3" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {advice.attribution && (
        <p data-testid="price-attribution" className="flex gap-1.5 text-[11px] font-semibold leading-5 text-fg">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          {advice.attribution}
        </p>
      )}
      {estimate && (
        <p className="text-[11px] leading-5 text-muted">
          Hiện chúng tôi chưa tra được giá trực tiếp trên Google nên giá thị trường là ước tính của Gemini, đã được giảm tỉ
          trọng khi kết hợp với dữ liệu trên sàn.
        </p>
      )}
      {(advice.notes ?? []).map((note) => (
        <p key={note} className="text-[11px] leading-5 text-amber-700 dark:text-amber-300">
          {note}
        </p>
      ))}
    </div>
  );
}
