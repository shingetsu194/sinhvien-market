"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Building2, LoaderCircle, LocateFixed, MapPin, ShieldCheck, ShoppingBag, X } from "lucide-react";
import { NearbyMap } from "@/components/campus/NearbyMap";
import { FlowAlert, UserFlowApp, UserFlowLayout } from "@/components/flows/FlowFrame";
import { MeetingPointList } from "@/components/flows/MeetingPoints";
import { useMainShell } from "@/components/layout/MainShell";
import { currentPosition, getNearby, type Coordinates, type NearbyResult } from "@/lib/api/campus";
import { ApiError } from "@/lib/api/types";

const RADII = [1, 2, 5] as const;

const vnd = (value: number) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);

function NearbyContent() {
  const { user, loadingUser } = useMainShell();
  const [radius, setRadius] = useState<number>(2);
  const [position, setPosition] = useState<Coordinates | null>(null);
  const [result, setResult] = useState<NearbyResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [needsLocation, setNeedsLocation] = useState(false);
  // Building picked on the map: the list then shows only its listings.
  const [buildingId, setBuildingId] = useState<number | null>(null);
  // Only the latest request may update the page: a slow answer for an older radius is dropped.
  const requestSeq = useRef(0);
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const load = useCallback(async (r: number, pos: Coordinates | null) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    setNeedsLocation(false);
    try {
      const data = await getNearby(r, pos);
      if (seq === requestSeq.current) {
        setResult(data);
        setBuildingId((id) => (id !== null && data.buildings.some((b) => b.id === id) ? id : null));
      }
    } catch (cause) {
      if (seq !== requestSeq.current) return;
      if (cause instanceof ApiError && cause.code === "NO_LOCATION") setNeedsLocation(true);
      setError(cause instanceof Error ? cause.message : "Không tải được danh sách.");
      setResult(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  // WAI-ARIA radio group: arrow keys move focus and selection, Home/End jump to the ends.
  function onRadioKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = RADII.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    setRadius(RADII[next]);
    radioRefs.current[next]?.focus();
  }

  useEffect(() => {
    if (loadingUser || !user) return;
    void Promise.resolve().then(() => load(radius, position));
  }, [loadingUser, user, radius, position, load]);

  const building = result?.buildings.find((b) => b.id === buildingId) ?? null;
  const items = (result?.items ?? []).filter((item) => buildingId === null || item.buildingId === buildingId);

  async function locateMe() {
    try {
      setPosition(await currentPosition());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lấy được vị trí.");
    }
  }

  return (
    <UserFlowLayout
      title="Đồ cũ quanh bạn"
      description="Món đồ của sinh viên đang ở trong bán kính bạn chọn, kèm điểm hẹn an toàn trong khuôn viên."
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Bán kính">
          <span className="text-xs font-bold text-muted">Bán kính</span>
          {RADII.map((r, index) => (
            <button
              key={r}
              ref={(el) => {
                radioRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={radius === r}
              tabIndex={radius === r ? 0 : -1}
              onKeyDown={(event) => onRadioKey(event, index)}
              onClick={() => setRadius(r)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-bold transition ${
                radius === r ? "bg-primary text-white" : "bg-surface-2 text-fg hover:bg-primary/10"
              }`}
            >
              {r} km
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex items-center gap-1 font-semibold text-muted">
            {result?.origin.source === "device" ? <LocateFixed className="h-3.5 w-3.5" /> : <Building2 className="h-3.5 w-3.5" />}
            Tính từ: {result?.origin.label ?? (position ? "Vị trí hiện tại" : "chỗ ở KTX của bạn")}
          </span>
          {position ? (
            <button type="button" className="font-bold text-primary hover:underline" onClick={() => setPosition(null)}>
              Dùng chỗ ở KTX
            </button>
          ) : (
            <button type="button" className="inline-flex items-center gap-1 font-bold text-primary hover:underline" onClick={() => void locateMe()}>
              <LocateFixed className="h-3.5 w-3.5" /> Dùng vị trí hiện tại
            </button>
          )}
        </div>
      </div>

      <FlowAlert error={error} />
      {needsLocation && (
        <p className="text-sm text-muted">
          Hệ thống định vị người bán theo tòa KTX họ đang ở; bạn chưa có chỗ ở KTX được xác nhận nên cần cho phép
          lấy vị trí hiện tại (chỉ dùng cho lần tìm này, không lưu lại).
        </p>
      )}

      {result && (
        <section aria-label="Bản đồ quanh bạn" className="overflow-hidden rounded-2xl border border-border bg-surface">
          <NearbyMap result={result} selectedBuildingId={buildingId} onSelectBuilding={setBuildingId} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border-2 border-white bg-brand-600 shadow" /> {result.origin.label}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="rounded-full bg-violet-600 px-1.5 text-[10px] font-black text-white">12</span> Tòa KTX có đồ (số món)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Điểm hẹn an toàn
            </span>
            <span className="ml-auto">Người bán chỉ hiện theo tòa, không hiện vị trí cá nhân.</span>
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section aria-label="Món đồ trong bán kính">
          {building && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="campus-building-filter">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/10 px-3 py-1 font-bold text-orange-700 dark:text-orange-300">
                <Building2 className="h-4 w-4" /> {building.name}: {building.itemCount} món
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                onClick={() => setBuildingId(null)}
              >
                <X className="h-3.5 w-3.5" /> Xem tất cả {result?.items.length} món
              </button>
            </div>
          )}
          {loading ? (
            <div className="rounded-2xl border border-border bg-surface py-16 text-center text-muted">
              <LoaderCircle className="mx-auto mb-2 h-6 w-6 animate-spin" />
              Đang tìm quanh bạn...
            </div>
          ) : result && result.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface px-6 py-14 text-center text-sm text-muted">
              Chưa có món nào trong {result.radiusKm} km. Thử nới bán kính.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((item) => (
                <Link
                  key={item.id}
                  href={`/products/${item.id}`}
                  data-testid={`nearby-${item.id}`}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg"
                >
                  <div className="relative flex h-36 items-center justify-center bg-surface-2">
                    {item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- served by the PHP backend through a rewrite
                      <img src={item.imageUrl} alt={item.title} loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <ShoppingBag className="h-10 w-10 text-muted/35" />
                    )}
                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-lg bg-primary px-2 py-1 text-[11px] font-black text-white shadow">
                      <MapPin className="h-3 w-3" /> ~{item.distanceKm} km
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col p-3">
                    <p className="text-[11px] text-muted">{item.categoryName}</p>
                    <p className="mt-0.5 line-clamp-2 text-sm font-bold text-fg group-hover:text-primary">{item.title}</p>
                    <p className="mt-1 font-black text-primary">
                      {item.type === "exchange" ? "Trao đổi" : item.price !== null ? vnd(item.price) : "Đấu giá"}
                    </p>
                    <p className="mt-auto pt-2 text-xs text-muted">
                      {item.sellerName}
                      {item.sellerVerified && <ShieldCheck className="ml-1 inline h-3.5 w-3.5 text-emerald-600" />} · {item.buildingName} · {item.walkMinutes} phút đi bộ
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        <aside aria-label="Điểm hẹn an toàn gần bạn" className="space-y-3">
          <p className="flex items-center gap-1.5 font-extrabold text-fg">
            <ShieldCheck className="h-4 w-4 text-emerald-600" /> Điểm hẹn an toàn gần bạn
          </p>
          <p className="text-xs leading-5 text-muted">
            Hẹn ở nơi đông người, có camera hoặc bảo vệ; kiểm tra món đồ trước khi trả tiền.
          </p>
          {result && <MeetingPointList items={result.meetingPoints} sellerKnown={false} />}
        </aside>
      </div>
    </UserFlowLayout>
  );
}

export default function NearbyPage() {
  return (
    <UserFlowApp>
      <NearbyContent />
    </UserFlowApp>
  );
}
