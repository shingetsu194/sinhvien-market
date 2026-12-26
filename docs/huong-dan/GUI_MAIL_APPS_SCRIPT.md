# Gửi email qua Google Apps Script

Railway chặn kết nối SMTP ra ngoài (cổng 587/465 bị timeout), nên trên Railway hệ thống không gửi được mã OTP qua SMTP của Gmail. Cách xử lý: một ứng dụng web Google Apps Script nhận yêu cầu qua HTTPS và gửi thư bằng `MailApp` từ chính tài khoản Gmail triển khai script.

`core/Mailer.php` chọn cách gửi theo thứ tự:

1. Có `MAIL_HTTP_URL` và `MAIL_HTTP_SECRET`: gửi qua Apps Script.
2. Có `MAIL_USER` và `MAIL_PASS`: gửi qua SMTP (dùng trên máy phát triển).
3. Không có gì: ở môi trường local/development/testing/demo, ghi thư vào `storage/logs/mock_mail.log`; ở production, báo gửi thất bại.

## Cài đặt

1. Đăng nhập tài khoản Gmail dùng để gửi thư, mở https://script.google.com, tạo dự án mới (ví dụ "SinhVienMarket Mail").
2. Thay toàn bộ nội dung `Code.gs` bằng đoạn script bên dưới. Thay `SECRET` bằng một chuỗi ngẫu nhiên dài (ví dụ `python -c "import secrets;print(secrets.token_urlsafe(32))"`).
3. Chọn hàm `thuGuiMail` rồi bấm **Chạy** một lần, cấp quyền khi Google hỏi. Nếu có cảnh báo "Google chưa xác minh ứng dụng này", chọn **Nâng cao → Đi tới … (không an toàn)**: đây là script của chính mình.
4. **Triển khai → Tác vụ triển khai mới → Ứng dụng web**. Thực thi với tư cách: **Tôi**; Người có quyền truy cập: **Bất kỳ ai**. Chép đường link kết thúc bằng `/exec`.
5. Đặt hai biến cho dịch vụ `api`: `MAIL_HTTP_URL` (đường link ở bước 4) và `MAIL_HTTP_SECRET` (chuỗi ở bước 2).

"Bất kỳ ai" chỉ cho phép gọi đường link; script từ chối mọi yêu cầu không có đúng `SECRET`. Giới hạn của tài khoản Gmail thường là khoảng 100 người nhận mỗi ngày.

Mỗi lần sửa script phải tạo **phiên bản mới** trong Quản lý tác vụ triển khai, nếu không đường link vẫn chạy mã cũ.

## Script

```javascript
const SECRET = 'thay-bang-chuoi-ngau-nhien';

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return reply_({ ok: false, error: 'forbidden' });
    if (!d.to || !d.subject || !d.html) return reply_({ ok: false, error: 'bad_request' });
    if (MailApp.getRemainingDailyQuota() < 1) return reply_({ ok: false, error: 'quota_exceeded' });
    MailApp.sendEmail({ to: String(d.to), subject: String(d.subject), htmlBody: String(d.html), name: 'SinhVienMarket' });
    return reply_({ ok: true });
  } catch (err) {
    return reply_({ ok: false, error: String(err).slice(0, 200) });
  }
}

function doGet() {
  return reply_({ ok: false, error: 'use POST' });
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function thuGuiMail() {
  MailApp.sendEmail(Session.getActiveUser().getEmail(), 'SinhVienMarket: thử gửi mail', 'Script gửi mail đã hoạt động.');
}
```
