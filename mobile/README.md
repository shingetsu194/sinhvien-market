# SinhVienMarket – ứng dụng Android (Flutter)

Ứng dụng di động của SinhVienMarket, dùng **chung tài khoản, tin đăng, tin nhắn và đơn hàng** với website.
App gọi đúng các API `/api/*` mà website Next.js đang dùng (website chuyển tiếp sang API PHP), nên không có
backend riêng và không có dữ liệu riêng.

Giao diện theo kiểu ứng dụng thương mại điện tử quen thuộc: thanh điều hướng dưới cùng
**Trang chủ · Gần tôi · Đăng bán · Thông báo · Tôi**.

| Màn hình | Nội dung | API |
| --- | --- | --- |
| Trang chủ | Ô tìm kiếm, banner sự kiện KTX + banner chợ, danh mục, dải đấu giá giảm dần, "Gợi ý hôm nay" cuộn vô hạn | `GET /marketplace/home`, `/residence/featured-events`, `/marketplace/products` |
| Tìm kiếm | Từ khóa, lọc kiểu tin (mua bán/đấu giá/trao đổi) và danh mục | `GET /marketplace/products` |
| Chi tiết sản phẩm | Ảnh, giá (giá đấu giá hiện tại), người bán đã xác thực, mô tả, lời khuyên an toàn; **Chat ngay**, **Mua ngay**, yêu thích, mở trên web | `GET /marketplace/product`, `POST /user/conversations`, `/user/transactions/checkout`, `/user/wishlist/toggle` |
| Gần tôi | Bản đồ **OpenStreetMap** (flutter_map): tòa KTX có đồ (chỉ theo tòa, không lộ vị trí người bán), điểm hẹn công cộng, bán kính 1/2/5 km, nhấn giữ bản đồ để tìm quanh chỗ khác, chỉ đường đi bộ (Google Maps, chỉ gửi điểm đến) | `GET /marketplace/nearby` |
| Tin nhắn | Danh sách hội thoại, khung chat (tự lấy tin mới mỗi 4 giây), hiện đề nghị giá | `GET /user/conversations`, `/chat/poll`, `POST /chat/send` |
| Đơn mua / đơn bán | Tab Chờ xác nhận · Đang giao · Đã giao · Hoàn thành · Đã hủy; giao hàng, đã giao, đã nhận hàng, hủy | `GET /user/transactions`, `POST /user/transactions/status` |
| Đăng bán | Chụp/chọn ảnh, tiêu đề, mô tả, danh mục, bán hoặc trao đổi, giá, tình trạng (đấu giá đăng trên web) | `POST /user/products` (multipart) |
| Thông báo, Bảng tin KTX | Thông báo tài khoản (bấm để mở đúng màn hình), thông báo/sự kiện của Ban quản lý | `GET /user/notifications`, `/residence/notices` |
| Tôi | Hồ sơ (xu, hạng, trường), lối tắt đơn hàng/tin đăng/tin nhắn, liên kết các dịch vụ KTX trên web, cài đặt máy chủ, đăng xuất | `GET /profile/me` |

## Bảo mật (giống trình duyệt)

- Đăng nhập bằng phiên PHP (cookie), app lưu cookie để không phải đăng nhập lại; đăng xuất xóa cookie.
- Mọi yêu cầu ghi gửi CSRF token ở header `X-CSRF-Token` (lấy từ `/api/auth/csrf`, tự làm mới một lần nếu hết hạn).
- Các quy tắc của máy chủ vẫn áp dụng nguyên vẹn: khóa sau nhiều lần sai mật khẩu, mỗi tài khoản một phiên,
  phân quyền, kiểm duyệt tin đăng, giữ hàng khi đặt mua.
- Nội dung tin nhắn/tin đăng luôn hiển thị dạng chữ thuần (`Text`), không diễn giải HTML.
- Vị trí khi nhấn giữ bản đồ chỉ gửi cho lượt tìm đó (máy chủ làm tròn ~10 m và không lưu).

## Chạy thử

Yêu cầu: Flutter 3.50+ (Dart 3.14), Android SDK 36. Website và API phải đang chạy
(xem `docs/huong-dan/HUONG_DAN_CHAY.md`).

```bash
cd mobile
flutter pub get
flutter analyze
flutter test
flutter run                      # máy ảo Android: mặc định gọi http://10.0.2.2:3000
```

Địa chỉ máy chủ đổi được trong app: **Tôi → Cài đặt máy chủ**

- Máy ảo Android, website chạy trên máy tính: `http://10.0.2.2:3000` (mặc định).
- Điện thoại thật cùng Wi-Fi: `http://<IP LAN của máy tính>:3000` (chạy `next start -H 0.0.0.0`).
- Bản đã triển khai: địa chỉ `https://…` của website.

Đặt sẵn địa chỉ lúc build: `flutter build apk --dart-define=SVM_BASE_URL=https://ten-mien-cua-ban`.

## Build APK

```bash
flutter build apk --release
# → build/app/outputs/flutter-apk/app-release.apk
```

> **Lưu ý trên Windows:** nếu đường dẫn thư mục có dấu tiếng Việt (ví dụ `ĐỒ ÁN CHUYÊN NGÀNH`), Gradle báo
> `Could not find or load main class org.gradle.wrapper.GradleWrapperMain`. Hãy sao chép thư mục `mobile/`
> (trừ `build/`, `.dart_tool/`, `android/.gradle/`) sang một đường dẫn không dấu, ví dụ `C:\svm\mobile`, rồi build ở đó.

- Bản demo cho phép `http://` (máy chủ local). Khi build cho website `https://` đã triển khai, tắt http:
  `SVM_HTTPS_ONLY=1 flutter build apk --release --dart-define=SVM_BASE_URL=https://…`
- Bản release hiện ký bằng khóa debug (đủ để cài thử). Muốn phát hành thật cần tạo keystore riêng
  (`android/key.properties`, không đưa vào git).

### Đăng nhập bằng Google

Nút **"Tiếp tục với Google"** ở màn hình đăng nhập dùng gói `google_sign_in`. App hỏi máy chủ
`GET /api/auth/google/config` để lấy OAuth client ID (Web client mà website đang dùng), xin Google
một ID token cho client đó rồi gửi `POST /api/auth/google/token`. Máy chủ kiểm tra chữ ký, nguồn
phát, đối tượng (aud) và hạn của token bằng khóa công khai của Google, sau đó áp dụng đúng quy tắc
như đăng nhập Google trên web (tìm theo Google ID → liên kết email đã xác minh → tạo tài khoản mới;
tài khoản bị khóa và tài khoản quản trị không vào được).

Cần thêm một lần trên Google Cloud Console (cùng project với Web client):
**APIs & Services → Credentials → Create credentials → OAuth client ID → Android**, điền
- Package name: `vn.sinhvienmarket.sinhvien_market`
- SHA-1 của khóa ký APK. Bản release hiện ký bằng khóa debug của máy build, xem bằng
  `keytool -list -v -keystore %USERPROFILE%\.android\debug.keystore -alias androiddebugkey -storepass android`.
  Build trên máy khác (khóa debug khác) thì thêm SHA-1 của máy đó.

Thiếu bước này, Google báo lỗi cấu hình và app hiện "Ứng dụng chưa được đăng ký với Google".

### Liên kết với website

- Chép APK vào `sinhvien-market-next/frontend/public/downloads/sinhvienmarket.apk` (đã có trong `.gitignore`):
  trang **`/app`** của website (link "Tải ứng dụng Android" ở chân trang) cho tải file này.
- Trên điện thoại, trang sản phẩm của website có nút **"Mở trong ứng dụng"** → deep link
  `svmarket://app/product/<id>` mở thẳng màn hình sản phẩm trong app.
- Trong app, nút "Mở trên web" và các mục dịch vụ KTX mở trang tương ứng của website.

Thử deep link trên máy ảo: `adb shell am start -a android.intent.action.VIEW -d "svmarket://app/product/46"`.

## Cấu trúc

```text
lib/
  main.dart              app, theme, route (kể cả deep link), thanh điều hướng 5 tab
  config.dart            địa chỉ máy chủ (dart-define + cài đặt trong app)
  api/api_client.dart    HTTP: cookie phiên, CSRF, lỗi tiếng Việt, upload ảnh
  api/models.dart        model JSON (giống DTO của API)
  api/services.dart      một hàm cho mỗi endpoint
  state/session.dart     người dùng đang đăng nhập
  ui/                    theme, định dạng tiền/thời gian, widget dùng chung (thẻ sản phẩm…)
  screens/               các màn hình ở bảng trên
test/widget_test.dart    model, định dạng, deep link, widget
```

Giới hạn hiện tại: chưa có thông báo đẩy (push), tìm kiếm AI và dịch vụ KTX (phòng, hóa đơn, sửa chữa) dùng trên web;
thanh toán chuyển khoản gửi biên lai trên web; bản iOS chưa cấu hình (chỉ tạo nền tảng Android).
