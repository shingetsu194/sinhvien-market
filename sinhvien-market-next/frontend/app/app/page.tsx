import Link from "next/link";
import {
  Bell,
  Camera,
  Download,
  Link2,
  Map as MapIcon,
  MessageCircle,
  Receipt,
  Search,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { MainShell } from "@/components/layout/MainShell";

/**
 * Download page of the Android app (Flutter, folder `mobile/`), which uses the same
 * accounts and API as this website. The APK is copied to public/downloads (not in git).
 */
const APK_PATH = "/downloads/sinhvienmarket.apk";

const FEATURES = [
  { icon: Search, title: "Trang chủ & tìm kiếm", text: "Banner sự kiện KTX, danh mục, gợi ý hôm nay cuộn vô hạn, lọc mua bán / đấu giá / trao đổi." },
  { icon: MapIcon, title: "Gần tôi trên bản đồ", text: "Bản đồ OpenStreetMap: tòa KTX có đồ (chỉ theo tòa, không lộ vị trí người bán), điểm hẹn công cộng, chỉ đường đi bộ." },
  { icon: MessageCircle, title: "Chat với người bán", text: "Cùng hội thoại với web: tin nhắn, đề nghị giá, trợ lý AI." },
  { icon: Receipt, title: "Đơn mua / đơn bán", text: "Các tab Chờ xác nhận, Đang giao, Đã giao, Hoàn thành, Đã hủy; xác nhận đã nhận hàng ngay trên điện thoại." },
  { icon: Camera, title: "Đăng bán bằng camera", text: "Chụp ảnh và đăng tin; tin mới đi qua cùng quy trình kiểm duyệt AI + Admin như trên web." },
  { icon: Bell, title: "Thông báo & bảng tin KTX", text: "Kết quả duyệt tin, cập nhật đơn hàng, thông báo và sự kiện của Ban quản lý." },
];

function AppPageContent() {
  return (
    <div className="mx-auto max-w-5xl space-y-8 py-6">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-brand-600 to-violet-600 p-8 text-white shadow-lg">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="max-w-xl">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-bold">
              <Smartphone className="h-3.5 w-3.5" /> Ứng dụng Android
            </p>
            <h1 className="mt-3 text-3xl font-black">SinhVienMarket trên điện thoại</h1>
            <p className="mt-2 text-sm leading-6 text-brand-50">
              Dùng chung tài khoản, tin đăng, tin nhắn và đơn hàng với website. Mua bán đồ cũ trong KTX nhanh như các
              ứng dụng thương mại điện tử quen thuộc.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <a
              href={APK_PATH}
              download
              data-testid="app-download"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white px-6 py-3 font-extrabold text-brand-700 shadow hover:bg-brand-50"
            >
              <Download className="h-5 w-5" /> Tải file APK
            </a>
            <span className="text-center text-xs text-brand-100">Android 7.0 trở lên</span>
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="rounded-2xl border border-border bg-surface p-5">
            <Icon className="h-6 w-6 text-primary" aria-hidden="true" />
            <h2 className="mt-3 font-extrabold text-fg">{title}</h2>
            <p className="mt-1 text-sm leading-6 text-muted">{text}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="flex items-center gap-2 font-extrabold text-fg">
            <ShieldCheck className="h-5 w-5 text-emerald-600" /> Cài đặt
          </h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-muted">
            <li>Tải file APK ở trên và mở để cài (cho phép &quot;Cài ứng dụng không rõ nguồn&quot; nếu Android hỏi).</li>
            <li>
              Mở app, vào <strong>Tôi → Cài đặt máy chủ</strong> và nhập địa chỉ website này nếu khác mặc định (máy ảo
              Android: <code>http://10.0.2.2:3000</code>; điện thoại thật cùng Wi-Fi: <code>http://&lt;IP máy chủ&gt;:3000</code>).
            </li>
            <li>Đăng nhập bằng tài khoản sinh viên. Đăng ký, xác thực OTP và quên mật khẩu làm trên website.</li>
          </ol>
          <p className="mt-3 text-xs text-muted">
            Mỗi tài khoản chỉ có một phiên đăng nhập: đăng nhập trên app sẽ đăng xuất phiên trên trình duyệt khác.
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="flex items-center gap-2 font-extrabold text-fg">
            <Link2 className="h-5 w-5 text-primary" /> Liên kết web ↔ app
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-muted">
            <li>
              Trên điện thoại, trang sản phẩm của website có nút <strong>&quot;Mở trong ứng dụng&quot;</strong> (liên kết{" "}
              <code>svmarket://app/product/&lt;mã&gt;</code>).
            </li>
            <li>Trong app, nút &quot;Mở trên web&quot; mở đúng trang đó trên website; các dịch vụ KTX đầy đủ vẫn dùng trên web.</li>
            <li>Ảnh, giá, tin nhắn và đơn hàng là một nguồn dữ liệu: thay đổi ở đâu cũng thấy ở cả hai nơi.</li>
          </ul>
          <Link href="/products" className="mt-4 inline-block text-sm font-bold text-primary hover:underline">
            Xem sản phẩm trên web →
          </Link>
        </div>
      </section>
    </div>
  );
}

export default function AppDownloadPage() {
  return (
    <MainShell>
      <AppPageContent />
    </MainShell>
  );
}
