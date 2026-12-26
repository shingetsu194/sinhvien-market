"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Camera, MapPin, Save, ShieldCheck } from "lucide-react";
import { AdminKtxHeader } from "@/components/admin/AdminKtxHeader";
import { AdminShell, useAdminShell } from "@/components/admin/AdminShell";
import {
  getCampusLocations,
  MEETING_POINT_KIND_VI,
  saveMeetingPoint,
  setBuildingLocation,
  type AdminMeetingPoint,
  type CampusBuilding,
  type MeetingPointKind,
} from "@/lib/api/campus";

const fieldClass =
  "mt-1 block w-full rounded-xl border border-border bg-bg px-3 py-2 text-sm font-normal text-fg outline-none transition focus:border-primary";

const EMPTY: Omit<AdminMeetingPoint, "id" | "openNow"> = {
  name: "", kind: "library", note: "", hasCamera: true, hasGuard: false,
  openTime: "07:00", closeTime: "21:00", lat: 0, lng: 0, active: true,
};

function MeetingPointsAdminContent() {
  const { user } = useAdminShell();
  const canManage = user?.role === "admin" || user?.roles?.includes("dorm_manager") === true;
  const [buildings, setBuildings] = useState<CampusBuilding[]>([]);
  const [points, setPoints] = useState<AdminMeetingPoint[]>([]);
  const [editing, setEditing] = useState<(Omit<AdminMeetingPoint, "openNow" | "id"> & { id?: number }) | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const data = await getCampusLocations();
    setBuildings(data.buildings);
    setPoints(data.meetingPoints);
  }, []);

  useEffect(() => {
    if (!canManage) return;
    void Promise.resolve()
      .then(reload)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu."));
  }, [canManage, reload]);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(done);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được.");
    } finally {
      setBusy(false);
    }
  }

  function saveBuilding(event: FormEvent<HTMLFormElement>, b: CampusBuilding) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const lat = String(data.get("lat") ?? "").trim();
    const lng = String(data.get("lng") ?? "").trim();
    void run(
      () => setBuildingLocation(b.id, lat === "" && lng === "" ? null : { lat: Number(lat), lng: Number(lng) }),
      `Đã cập nhật tọa độ ${b.name}.`,
    );
  }

  function savePoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    void run(async () => {
      await saveMeetingPoint({
        ...editing,
        openTime: editing.openTime || null,
        closeTime: editing.closeTime || null,
        note: editing.note?.trim() || null,
      });
      setEditing(null);
    }, editing.id ? "Đã cập nhật điểm hẹn." : "Đã thêm điểm hẹn.");
  }

  if (!canManage) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-8 text-sm font-semibold text-fg">
        Bạn không có quyền quản lý điểm hẹn.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AdminKtxHeader
        title="Điểm hẹn an toàn & tọa độ tòa nhà"
        description="Tọa độ tòa nhà dùng để tính khoảng cách giữa sinh viên (theo chỗ ở đã xác nhận). Điểm hẹn là nơi công cộng trong khuôn viên hệ thống gợi ý cho người mua – người bán."
      />
      {error && <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</p>}

      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="flex items-center gap-2 font-extrabold text-fg">
          <Building2 className="h-4 w-4 text-primary" /> Tọa độ tòa nhà
        </h2>
        <p className="mt-1 text-xs text-muted">Lấy từ Google Maps (nhấp chuột phải vào tòa nhà → sao chép tọa độ). Để trống cả hai ô để bỏ tọa độ.</p>
        <div className="mt-3 space-y-2">
          {buildings.map((b) => (
            <form key={b.id} onSubmit={(e) => saveBuilding(e, b)} className="flex flex-wrap items-end gap-2" aria-label={`Tọa độ ${b.name}`}>
              <span className="w-28 text-sm font-bold text-fg">{b.name}</span>
              <label className="text-xs font-bold text-muted">
                Vĩ độ
                <input name="lat" defaultValue={b.lat ?? ""} inputMode="decimal" className={fieldClass} />
              </label>
              <label className="text-xs font-bold text-muted">
                Kinh độ
                <input name="lng" defaultValue={b.lng ?? ""} inputMode="decimal" className={fieldClass} />
              </label>
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-60">
                <Save className="h-3.5 w-3.5" /> Lưu
              </button>
              {b.lat === null && <span className="text-xs font-semibold text-amber-600">Chưa có tọa độ: cư dân tòa này chưa xuất hiện trong “Đồ cũ quanh tôi”.</span>}
            </form>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-extrabold text-fg">
            <MapPin className="h-4 w-4 text-primary" /> Điểm hẹn ({points.filter((p) => p.active).length} đang dùng)
          </h2>
          <button type="button" onClick={() => setEditing({ ...EMPTY })} className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white">
            + Thêm điểm hẹn
          </button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr><th className="py-2 pr-3">Tên</th><th className="pr-3">Loại</th><th className="pr-3">Giờ mở</th><th className="pr-3">An ninh</th><th className="pr-3">Trạng thái</th><th /></tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="py-2 pr-3 font-semibold text-fg">{p.name}</td>
                  <td className="pr-3">{MEETING_POINT_KIND_VI[p.kind]}</td>
                  <td className="pr-3">{p.openTime && p.closeTime ? `${p.openTime}–${p.closeTime}` : "Cả ngày"}</td>
                  <td className="pr-3">
                    {p.hasGuard && <ShieldCheck className="mr-1 inline h-4 w-4 text-emerald-600" aria-label="Có bảo vệ" />}
                    {p.hasCamera && <Camera className="inline h-4 w-4 text-flame-600" aria-label="Có camera" />}
                  </td>
                  <td className="pr-3">{p.active ? "Đang dùng" : "Tạm ẩn"}</td>
                  <td className="space-x-2 text-right text-xs font-bold whitespace-nowrap">
                    <button type="button" className="text-primary" onClick={() => setEditing({ ...p, note: p.note ?? "" })}>Sửa</button>
                    <button type="button" className="text-muted" disabled={busy}
                      onClick={() => void run(() => saveMeetingPoint({ ...p, active: !p.active }), p.active ? `Đã ẩn "${p.name}".` : `Đã bật lại "${p.name}".`)}>
                      {p.active ? "Ẩn" : "Bật lại"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editing && (
          <form onSubmit={savePoint} aria-label="Điểm hẹn" className="mt-4 grid gap-3 rounded-xl border border-border bg-surface-2 p-4 sm:grid-cols-2">
            <label className="text-xs font-bold text-fg sm:col-span-2">
              Tên điểm hẹn *
              <input required minLength={3} maxLength={120} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={fieldClass} />
            </label>
            <label className="text-xs font-bold text-fg">
              Loại
              <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as MeetingPointKind })} className={fieldClass}>
                {Object.entries(MEETING_POINT_KIND_VI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-bold text-fg">
                Mở cửa
                <input type="time" value={editing.openTime ?? ""} onChange={(e) => setEditing({ ...editing, openTime: e.target.value })} className={fieldClass} />
              </label>
              <label className="text-xs font-bold text-fg">
                Đóng cửa
                <input type="time" value={editing.closeTime ?? ""} onChange={(e) => setEditing({ ...editing, closeTime: e.target.value })} className={fieldClass} />
              </label>
            </div>
            <label className="text-xs font-bold text-fg">
              Vĩ độ *
              <input required inputMode="decimal" value={editing.lat || ""} onChange={(e) => setEditing({ ...editing, lat: Number(e.target.value) })} className={fieldClass} />
            </label>
            <label className="text-xs font-bold text-fg">
              Kinh độ *
              <input required inputMode="decimal" value={editing.lng || ""} onChange={(e) => setEditing({ ...editing, lng: Number(e.target.value) })} className={fieldClass} />
            </label>
            <label className="text-xs font-bold text-fg sm:col-span-2">
              Ghi chú cho sinh viên
              <input maxLength={255} value={editing.note ?? ""} onChange={(e) => setEditing({ ...editing, note: e.target.value })} className={fieldClass} />
            </label>
            <div className="flex flex-wrap gap-4 text-sm sm:col-span-2">
              <label className="flex items-center gap-2"><input type="checkbox" checked={editing.hasCamera} onChange={(e) => setEditing({ ...editing, hasCamera: e.target.checked })} /> Có camera</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={editing.hasGuard} onChange={(e) => setEditing({ ...editing, hasGuard: e.target.checked })} /> Có bảo vệ</label>
              <span className="text-xs text-muted">Để trống giờ mở và đóng cửa nếu mở cả ngày.</span>
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-xl px-3 py-2 text-xs font-bold text-muted">Hủy</button>
              <button type="submit" disabled={busy} className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white disabled:opacity-60">Lưu điểm hẹn</button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default function MeetingPointsAdminPage() {
  return (
    <AdminShell title="Điểm hẹn & tọa độ">
      <MeetingPointsAdminContent />
    </AdminShell>
  );
}
