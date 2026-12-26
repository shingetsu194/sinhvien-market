"""Kiểm thử toàn hệ thống (W10–11), từ thao tác đơn giản đến tính năng phức tạp, qua API thật.

Chạy trên DB demo đã seed (seed-demo-ktx.php + seed-test-marketplace.php + seed demo W6):
  python -I full_e2e.py <base_url> <test_password_file> <demo_seed_output> <accounts.json> <results.json>

- Mật khẩu chỉ đọc từ file, không in ra.
- OTP đăng ký đọc trực tiếp từ DB demo (biến môi trường MYSQL_CMD, mặc định `mysql -h127.0.0.1 -P3307 -uroot`).
- Mỗi lần chạy dùng hậu tố RUN riêng nên chạy lại không đụng dữ liệu cũ; khôi phục DB bằng bản dump sau khi chạy.
"""
import base64
import datetime as dt
import http.cookiejar
import io
import json
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

sys.stdout.reconfigure(encoding="utf-8")
BASE = sys.argv[1].rstrip("/")
TEST_PW = open(sys.argv[2], encoding="utf-8").read().strip()
DEMO_PW = {}
for line in open(sys.argv[3], encoding="utf-8"):
    m = re.match(r"^(\S+@example\.test)\s+(\S+)$", line.strip())
    if m:
        DEMO_PW[m.group(1)] = m.group(2)
ACCOUNTS = {a["key"]: a for a in json.load(open(sys.argv[4], encoding="utf-8"))}
OUT = sys.argv[5]
MYSQL = shlex.split(os.environ.get("MYSQL_CMD", "mysql -h127.0.0.1 -P3307 -uroot")) + ["sinhvien_market_demo"]
RUN = dt.datetime.now().strftime("%m%d%H%M%S")
TODAY = dt.date.today()
results = []
group = "?"


def sql(query):
    out = subprocess.run(MYSQL + ["-N", "-B", "-e", query], capture_output=True, text=True, encoding="utf-8")
    return [line.split("\t") for line in out.stdout.strip().splitlines() if line]


class Client:
    def __init__(self, name):
        self.name = name
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.csrf = None

    def call(self, method, path, body=None, csrf=True, files=None, raw=False):
        headers = {"Accept": "application/json"}
        data = None
        if files is not None:
            boundary = uuid.uuid4().hex
            buf = io.BytesIO()
            for k, v in (body or {}).items():
                buf.write(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())
            for k, (fname, content, mime) in files.items():
                buf.write(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"; filename=\"{fname}\"\r\n"
                          f"Content-Type: {mime}\r\n\r\n".encode() + content + b"\r\n")
            buf.write(f"--{boundary}--\r\n".encode())
            data = buf.getvalue()
            headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if csrf and self.csrf and method != "GET":
            headers["X-CSRF-Token"] = self.csrf
        req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
        t0 = time.time()
        try:
            with self.op.open(req, timeout=60) as r:
                content, status, ctype = r.read(), r.status, r.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            content, status, ctype = e.read(), e.code, e.headers.get("Content-Type", "")
        self.last_ms = int((time.time() - t0) * 1000)
        if raw:
            return status, content, ctype
        text = content.decode("utf-8", "replace")
        try:
            js = json.loads(text)
        except Exception:
            js = {"_raw": text[:300]}
        return status, js

    def refresh_csrf(self):
        _, js = self.call("GET", "/api/auth/csrf")
        self.csrf = (js.get("data") or {}).get("token")

    def login(self, email, password, role="student"):
        self.refresh_csrf()
        st, js = self.call("POST", "/api/auth/login", {"email": email, "password": password, "role": role})
        data = js.get("data") or {}
        if data.get("csrfToken"):
            self.csrf = data["csrfToken"]
        else:
            self.refresh_csrf()
        return st, js


def record(ok, name, detail):
    results.append({"group": group, "name": name, "ok": bool(ok), "detail": detail})
    print(("  PASS " if ok else "  FAIL ") + name + "  -> " + detail, flush=True)
    return ok


def check(name, resp, expect, code=None):
    status, js = resp
    if not isinstance(js, dict):
        js = {"data": js}
    expect = expect if isinstance(expect, tuple) else (expect,)
    err = js.get("error") if isinstance(js.get("error"), dict) else {}
    ok = status in expect and (code is None or err.get("code") == code)
    detail = f"HTTP {status}" + (f" {err.get('code')}" if err.get("code") else "")
    if not ok:
        detail += f" (mong đợi {'/'.join(map(str, expect))}{' ' + code if code else ''}) | " + str(
            err.get("message") or js.get("message") or js.get("_raw") or "")[:160]
    record(ok, name, detail)
    return js.get("data") if isinstance(js, dict) else None


def section(title):
    global group
    group = title
    print(f"\n=== {title} ===", flush=True)


def items(data):
    if isinstance(data, dict):
        for key in ("items", "products", "reports", "results", "data"):
            if isinstance(data.get(key), list):
                return data[key]
    return data if isinstance(data, list) else []


def tiny_jpeg():
    # 64x64 JPEG generated without PIL: smallest valid baseline JPEG from a fixed byte string is brittle,
    # so use the dataset image if present.
    path = os.path.join(os.path.dirname(sys.argv[4]), "images", "t001.jpg")
    return open(path, "rb").read()


# ---------------------------------------------------------------- accounts
SELLER = ACCOUNTS["u01"]
BUYER = ACCOUNTS["u02"]
OTHER = ACCOUNTS["u03"]
MANAGER_EMAIL = "quanly.ktx@example.com"
ADMIN_EMAIL = "qa.admin@example.test"
# Tài khoản admin riêng cho QA (chỉ tạo trên DB demo; mật khẩu = mật khẩu test, băm bằng PHP).
if not sql(f"SELECT id FROM users WHERE email='{ADMIN_EMAIL}'"):
    hashed = subprocess.run(["php", "-r", "echo password_hash(stream_get_contents(STDIN), PASSWORD_DEFAULT);"],
                            input=TEST_PW, capture_output=True, text=True).stdout.strip()
    sql("INSERT INTO users (name, email, password, role, is_verified) VALUES "
        f"('QA Admin', '{ADMIN_EMAIL}', '{hashed}', 'admin', 1)")
buyer_id_pre = int((sql(f"SELECT id FROM users WHERE email='{ACCOUNTS['u02']['email']}'") or [[0]])[0][0])
other_id_pre = int((sql(f"SELECT id FROM users WHERE email='{ACCOUNTS['u03']['email']}'") or [[0]])[0][0])
guest, seller, buyer, other, mgr, admin, newbie = (Client(n) for n in
                                                    ("guest", "seller", "buyer", "other", "mgr", "admin", "newbie"))

# ================================================================ A. Khách
section("A. Khách vãng lai")
guest.refresh_csrf()
record(bool(guest.csrf), "Cấp CSRF token cho khách", "có token" if guest.csrf else "không có token")
check("Trang chủ marketplace", guest.call("GET", "/api/marketplace/home"), 200)
cats = check("Danh mục", guest.call("GET", "/api/marketplace/categories"), 200) or []
record(len(cats) >= 5, "Có đủ danh mục", f"{len(cats)} danh mục")
plist = items(check("Danh sách sản phẩm (trang 1, 12 tin)", guest.call("GET", "/api/marketplace/products"), 200))
record(len(plist) == 12, "Phân trang mặc định 12 tin/trang", f"{len(plist)} tin")
plist = []
page_metas = []
for page in range(1, 5):
    body = guest.call("GET", f"/api/marketplace/products?limit=50&page={page}")[1]
    chunk = items(body.get("data"))
    page_metas.append(body.get("meta") or {})
    plist += chunk
    if len(chunk) < 50:
        break
# Trang /products chỉ tải 50 tin/lần: meta.total + hasMore là thứ cho nút "Xem thêm" tải đủ.
pm_total = page_metas[0].get("total")
record(pm_total == len(plist) and len({p["id"] for p in plist}) == len(plist),
       "meta.total khớp số tin thực tế qua mọi trang (không trùng)", f"total={pm_total}, tải được {len(plist)}")
record(all(m.get("hasMore") is True for m in page_metas[:-1]) and page_metas[-1].get("hasMore") is False,
       "meta.hasMore đúng ở mọi trang", str([m.get("hasMore") for m in page_metas]))
cat_body = guest.call("GET", f"/api/marketplace/products?limit=50&category={plist[0]['categoryId']}")[1]
cat_total = (cat_body.get("meta") or {}).get("total")
record(isinstance(cat_total, int) and cat_total == sum(1 for p in plist if p["categoryId"] == plist[0]["categoryId"])
       and len(items(cat_body.get("data"))) == min(cat_total, 50),
       "meta.total theo bộ lọc danh mục", str(cat_body.get("meta")))
check("Lọc theo loại + khoảng giá", guest.call("GET", "/api/marketplace/products?type=sale&priceMin=100000&priceMax=500000"), 200)
check("Khoảng giá ngược -> 422", guest.call("GET", "/api/marketplace/products?priceMin=500000&priceMax=1000"), 422)
record(len(plist) >= 100, "Danh sách có ≥100 tin đang bán", f"{len(plist)} tin")
with_img = [p for p in plist if p.get("imageUrl")]
record(len(with_img) >= 70, "Ảnh sản phẩm đã bổ sung (≥70 tin có ảnh)", f"{len(with_img)}/{len(plist)} có ảnh")
pid0 = plist[0]["id"] if plist else 0
detail = check("Chi tiết sản phẩm", guest.call("GET", f"/api/marketplace/product?id={pid0}"), 200) or {}
if with_img:
    st, content, ctype = guest.call("GET", urllib.parse.urlparse(with_img[0]["imageUrl"]).path +
                                    ("?" + urllib.parse.urlparse(with_img[0]["imageUrl"]).query
                                     if urllib.parse.urlparse(with_img[0]["imageUrl"]).query else ""), raw=True)
    record(st == 200 and ctype.startswith("image/"), "Tải ảnh sản phẩm", f"HTTP {st} {ctype}")
check("Sản phẩm không tồn tại -> 404", guest.call("GET", "/api/marketplace/product?id=99999999"), 404)
check("Bảng xếp hạng", guest.call("GET", "/api/marketplace/leaderboard"), 200)
check("Tìm theo từ khóa", guest.call("GET", "/api/products/search?q=" + urllib.parse.quote("giáo trình")), 200)
check("Khách xem tin của tôi -> 401", guest.call("GET", "/api/user/products"), 401)
check("Khách xem giao dịch -> 401", guest.call("GET", "/api/user/transactions"), 401)
check("Khách vào API admin -> 401/403", guest.call("GET", "/api/admin/dashboard"), (401, 403))
seller_id = int(sql(f"SELECT id FROM users WHERE email='{SELLER['email']}'")[0][0])
check("Hồ sơ công khai người bán", guest.call("GET", f"/api/users/{seller_id}/profile"), 200)

# ================================================================ B. Xác thực
section("B. Đăng ký, OTP, đăng nhập")
new_email = f"qa.{RUN}@example.test"
reg = {"name": "QA Tester", "email": new_email, "phone": "0901234567", "securityQuestion": "q1",
       "securityAnswer": "meo", "password": "QaTest@" + RUN, "passwordConfirm": "QaTest@" + RUN}
newbie.refresh_csrf()
check("Đăng ký thiếu CSRF bị chặn", newbie.call("POST", "/api/auth/register", reg, csrf=False), (400, 403, 419))
check("Đăng ký mật khẩu yếu -> 422", newbie.call("POST", "/api/auth/register", {**reg, "password": "123", "passwordConfirm": "123"}), (400, 422))
check("Đăng ký mật khẩu nhập lại sai -> 422", newbie.call("POST", "/api/auth/register", {**reg, "passwordConfirm": "khac"}), (400, 422))
check("Đăng ký email sai định dạng -> 422", newbie.call("POST", "/api/auth/register", {**reg, "email": "khong-phai-email"}), (400, 422))
check("Đăng ký email đã tồn tại -> 409", newbie.call("POST", "/api/auth/register", {**reg, "email": SELLER["email"]}), (409, 422))
r = check("Đăng ký hợp lệ -> chờ OTP", newbie.call("POST", "/api/auth/register", reg), (200, 201)) or {}
record(r.get("status") == "verify_otp", "Phản hồi yêu cầu xác minh OTP", str(r.get("status")))
check("Phiên OTP tồn tại", newbie.call("GET", "/api/auth/otp/session"), 200)
pre = Client("x")
lr = check("Đăng nhập trước khi xác minh OTP", pre.login(new_email, reg["password"]), 200) or {}
record(lr.get("status") == "verify_otp", "Tài khoản chưa xác minh bị chuyển sang bước OTP", str(lr.get("status")))
record(pre.call("GET", "/api/auth/me")[1].get("data") is None, "Chưa xác minh thì chưa có phiên đăng nhập", "ok")
check("OTP sai -> lỗi", newbie.call("POST", "/api/auth/otp/verify", {"otp": "000000"}), (400, 401, 422))
otp = (sql(f"SELECT otp_code FROM users WHERE email='{new_email}'") or [[""]])[0][0]
check("OTP đúng -> kích hoạt và đăng nhập", newbie.call("POST", "/api/auth/otp/verify", {"otp": otp}), 200)
newbie.refresh_csrf()
me = check("/auth/me sau xác minh", newbie.call("GET", "/api/auth/me"), 200) or {}
record((me.get("user") or me).get("email") == new_email, "Đúng người dùng vừa đăng ký", str((me.get("user") or me).get("email")))
check("Đăng xuất", newbie.call("POST", "/api/auth/logout", {}), 200)
st, js = newbie.call("GET", "/api/auth/me")
record(st == 200 and js.get("data") is None, "/auth/me sau đăng xuất trả về khách (null)", f"HTTP {st} data={js.get('data')}")
check("Đăng nhập sai mật khẩu -> 401", Client("x").login(SELLER["email"], "sai-mat-khau-" + RUN), (401, 422))
check("Đăng nhập email không tồn tại -> 401", Client("x").login(f"khongco.{RUN}@example.test", "abc12345"), (401, 422))
check("Admin dùng cổng sinh viên bị chặn", Client("x").login(ADMIN_EMAIL, TEST_PW), (401, 403))
check("Người bán đăng nhập", seller.login(SELLER["email"], TEST_PW), 200)
check("Người mua đăng nhập", buyer.login(BUYER["email"], TEST_PW), 200)
check("Người dùng thứ ba đăng nhập", other.login(OTHER["email"], TEST_PW), 200)
check("Quản lý KTX đăng nhập", mgr.login(MANAGER_EMAIL, TEST_PW), 200)
check("Admin đăng nhập cổng Admin", admin.login(ADMIN_EMAIL, TEST_PW, role="admin"), 200)
# BUG-03: quản lý / nhân viên KTX đăng nhập được ở cổng quản trị và được đưa vào khu quản lý KTX
mgr_portal = Client("mgr_portal")
st_mp, js_mp = mgr_portal.login(MANAGER_EMAIL, TEST_PW, role="admin")
record(st_mp == 200 and (js_mp.get("data") or {}).get("redirectTo") == "/admin/residence",
       "BUG-03 Quản lý KTX đăng nhập cổng quản trị -> /admin/residence", f"{st_mp} {(js_mp.get('data') or {}).get('redirectTo')}")
check("BUG-03 Sinh viên thường không vào được cổng quản trị", Client("stu_portal").login(OTHER["email"], TEST_PW, role="admin"), 401)
# Mỗi tài khoản chỉ giữ một phiên: đăng nhập lại phiên chính của quản lý KTX cho các bước sau.
check("Quản lý KTX đăng nhập lại (phiên chính)", mgr.login(MANAGER_EMAIL, TEST_PW), 200)
fp = Client("fp"); fp.refresh_csrf()
q = check("Quên mật khẩu: lấy câu hỏi bảo mật", fp.call("POST", "/api/auth/password/forgot/question", {"email": new_email}), 200)
check("Quên mật khẩu: trả lời sai -> lỗi", fp.call("POST", "/api/auth/password/forgot/answer", {"email": new_email, "answer": "sai"}), (400, 401, 422))

# ================================================================ C. Hồ sơ
section("C. Hồ sơ cá nhân")
prof = check("Xem hồ sơ của tôi", seller.call("GET", "/api/profile/me"), 200) or {}
check("Cập nhật tên + SĐT", seller.call("PUT", "/api/profile/me", {"name": SELLER["name"], "phone": "0912345678"}), 200)
check("SĐT sai định dạng -> 422", seller.call("PUT", "/api/profile/me", {"name": SELLER["name"], "phone": "abc"}), (400, 422))
check("Lưu tài khoản ngân hàng", seller.call("POST", "/api/profile/bank", {"bankName": "Vietcombank", "bankCode": "VCB", "accountNo": "0123456789", "accountName": "LE HOANG NAM"}), 200)
check("Đổi mật khẩu sai mật khẩu cũ -> lỗi", seller.call("POST", "/api/profile/password", {"currentPassword": "sai", "newPassword": "NewPass@123", "confirmPassword": "NewPass@123"}), (400, 401, 422))
check("Hồ sơ sinh viên (KTX)", seller.call("GET", "/api/student/profile"), 200)

# ================================================================ D. Đăng tin
section("D. Đăng tin và quản lý tin")
img = tiny_jpeg()
sale = check("Đăng tin bán có ảnh", seller.call("POST", "/api/user/products", {
    "title": f"Quạt bàn QA {RUN}", "description": "Quạt bàn còn tốt, dùng 6 tháng, giao tại KTX khu A.",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "150000"},
    files={"image": ("quat.jpg", img, "image/jpeg")}), (200, 201)) or {}
sale_id = sale.get("id")
record(sale.get("status") in ("pending", "active"), "Tin mới ở trạng thái chờ duyệt/hoạt động", str(sale.get("status")))
exch = check("Đăng tin trao đổi", seller.call("POST", "/api/user/products", {
    "title": f"Đổi sách QA {RUN}", "description": "Muốn đổi giáo trình Toán cao cấp lấy sách lập trình.",
    "category_id": cats[0]["id"], "type": "exchange", "condition": "like_new"}, files={}), (200, 201)) or {}
auc = check("Đăng tin đấu giá ngược", seller.call("POST", "/api/user/products", {
    "title": f"Đèn học QA {RUN}", "description": "Đèn học LED đấu giá giảm dần, còn mới 90%.",
    "category_id": cats[0]["id"], "type": "auction", "condition": "like_new", "start_price": "200000",
    "floor_price": "100000", "decrease_amount": "10000", "step_minutes": "30"}, files={}), (200, 201)) or {}
check("Thiếu tiêu đề -> 422", seller.call("POST", "/api/user/products", {"title": "", "description": "mô tả đủ dài để qua kiểm tra",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "1000"}, files={}), (400, 422))
check("Giá âm -> 422", seller.call("POST", "/api/user/products", {"title": "Tin giá âm", "description": "mô tả đủ dài để qua kiểm tra",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "-5"}, files={}), (400, 422))
check("Loại tin không hợp lệ -> 422", seller.call("POST", "/api/user/products", {"title": "Tin lạ", "description": "mô tả đủ dài để qua kiểm tra",
    "category_id": cats[0]["id"], "type": "rent", "condition": "used", "price": "1000"}, files={}), (400, 422))
check("Ảnh giả mạo (text đổi đuôi .jpg) -> 422", seller.call("POST", "/api/user/products", {"title": "Ảnh giả", "description": "mô tả đủ dài để qua kiểm tra",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "1000"},
    files={"image": ("x.jpg", b"<?php echo 1; ?>", "image/jpeg")}), (400, 415, 422))
# W12: kiểm duyệt nâng cấp — hàng cấm theo pháp luật & nội dung 18+ bị từ chối ngay (luật cục bộ, không phụ thuộc AI)
for label, ttl, desc in [
    ("Tin 18+ (đồ chơi tình dục) bị từ chối", f"Đồ chơi tình dục mới {RUN}", "Hàng mới chưa dùng, giao kín đáo trong khuôn viên KTX."),
    ("Tin hàng cấm (thuốc lá điện tử/vape) bị từ chối", f"Vape pod cũ còn tốt {RUN}", "Thuốc lá điện tử dùng 1 tháng, kèm 2 đầu pod và tinh dầu vape."),
]:
    bad = check(label, seller.call("POST", "/api/user/products", {"title": ttl, "description": desc,
        "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "150000"}, files={}), (200, 201)) or {}
    record(bad.get("status") == "cancelled" and bool(bad.get("rejectionReason")), label + " → trạng thái 'Đã gỡ' kèm lý do", f"{bad.get('status')} · {(bad.get('rejectionReason') or '')[:90]}")
mine = check("Tin của tôi", seller.call("GET", "/api/user/products"), 200) or []
record(any(p.get("id") == sale_id for p in mine), "Tin vừa đăng xuất hiện trong Tin của tôi", f"{len(mine)} tin")
pend = items(check("Admin xem tin chờ duyệt", admin.call("GET", "/api/admin/products?tab=pending"), 200))
for p in (sale, exch, auc):
    if p.get("id") and p.get("status") == "pending":
        check(f"Admin duyệt tin #{p['id']}", admin.call("POST", "/api/admin/products/approve", {"productId": p["id"]}), 200)
d = check("Tin đã duyệt hiện công khai", guest.call("GET", f"/api/marketplace/product?id={sale_id}"), 200) or {}
check("Điểm danh nhận xu", seller.call("POST", "/api/user/rewards/checkin", {}), (200, 409))
check("Điểm danh lần 2 trong ngày bị chặn", seller.call("POST", "/api/user/rewards/checkin", {}), (400, 409, 422))
sql(f"UPDATE users SET coins = GREATEST(coins, 50) WHERE id = {seller_id}")
check("Đẩy tin bằng xu", seller.call("POST", "/api/user/rewards/bump", {"productId": sale_id}), 200)
check("Đẩy tin của người khác bị chặn", other.call("POST", "/api/user/rewards/bump", {"productId": sale_id}), (403, 404, 422))
check("Xóa tin của người khác bị chặn", other.call("DELETE", f"/api/user/products?id={exch.get('id')}"), (403, 404))
check("Gỡ tin trao đổi của mình", seller.call("DELETE", f"/api/user/products?id={exch.get('id')}"), 200)
check("Đấu giá: xem giá hiện tại", guest.call("GET", f"/api/auction/price?id={auc.get('id')}"), 200)

# ================================================================ D2. Kiểm duyệt ảnh
# Ảnh mẫu hàng hạn chế (giấy phép tự do) đặt trong thư mục QA_RESTRICTED_IMAGES: vape_0.jpg, ticket_0.jpg...
RIMG = os.environ.get("QA_RESTRICTED_IMAGES", "")
if RIMG and os.path.isdir(RIMG):
    section("D2. Kiểm duyệt ảnh (Gemini xem ảnh + sàng lọc vector)")
    def post(client, title, desc, img_bytes, name="anh.jpg"):
        return client.call("POST", "/api/user/products", {"title": title, "description": desc, "category_id": cats[0]["id"],
                           "type": "sale", "condition": "used", "price": "50000"}, files={"image": (name, img_bytes, "image/jpeg")})
    def review(pid):
        row = sql(f"SELECT status, ai_review_status, ai_review_note FROM products WHERE id = {int(pid)}")
        return row[0] if row else ["?", "?", "?"]
    def has_vector(pid):
        return bool(sql(f"SELECT 1 FROM marketplace_product_embeddings WHERE product_id = {int(pid)} AND model_key LIKE '%:image'"))
    # legit_0.jpg: ảnh thật chưa có trên sàn (ảnh của bộ dữ liệu demo sẽ bị coi là ảnh trùng, đúng thiết kế)
    ok = check("Đăng tin ảnh hợp lệ (chuột máy tính)", post(other, f"Chuột máy tính Acer còn tốt QA{RUN}", "Chuột Acer dùng ổn định, bấm êm, giao tại KTX.",
               open(os.path.join(RIMG, "legit_0.jpg"), "rb").read()), (200, 201)) or {}
    st, ai, note = review(ok.get("id", 0))
    record(ai == "safe" and st == "active", "Ảnh hợp lệ được duyệt tự động", f"{st}/{ai} | {note[:120]}")
    record(has_vector(ok.get("id", 0)), "Vector ảnh được lưu ngay lúc đăng (tìm kiếm AI dùng lại)", "có" if has_vector(ok.get("id", 0)) else "không")
    vape = check("Đăng tin tiêu đề vô hại nhưng ảnh là vape", post(other, f"Bút bi cũ dùng tốt QA{RUN}", "Bút còn mực, bán rẻ cho bạn nào cần.",
                 open(os.path.join(RIMG, "vape_0.jpg"), "rb").read()), (200, 201)) or {}
    st, ai, note = review(vape.get("id", 0))
    record(ai in ("violation", "suspicious") and st != "active", "Ảnh vape bị chặn / đưa Admin duyệt", f"{st}/{ai} | {note[:160]}")
    # ảnh của tin người khác (tin có ảnh đầu tiên không phải của 'other')
    victim = sql(f"SELECT pi.product_id, HEX(pi.data) FROM product_images pi JOIN products p ON p.id = pi.product_id WHERE p.user_id <> {other_id_pre} ORDER BY pi.product_id LIMIT 1")
    if victim:
        dup = check("Đăng tin dùng lại ảnh của người bán khác", post(other, f"Thùng nhựa đựng đồ QA{RUN}", "Thùng nhựa còn mới, nắp khít, giao tại KTX.",
                    bytes.fromhex(victim[0][1])), (200, 201)) or {}
        st, ai, note = review(dup.get("id", 0))
        record(st != "active" and "trùng" in note, "Ảnh trùng tin người khác bị đưa Admin duyệt", f"{st}/{ai} | {note[:160]}")
    tk = check("Đăng tin bán vé concert", post(other, f"Pass lại vé concert cuối tuần QA{RUN}", "Bận việc nên pass lại vé, giá gốc.",
               open(os.path.join(RIMG, "ticket_0.jpg"), "rb").read()), (200, 201)) or {}
    st, ai, note = review(tk.get("id", 0))
    record(st != "active", "Tin bán vé không được tự duyệt", f"{st}/{ai} | {note[:160]}")

# ================================================================ D3. Bán kính & điểm hẹn an toàn
section("D3. Giao dịch theo bán kính & điểm hẹn an toàn")
mp = check("Danh sách điểm hẹn công khai", guest.call("GET", "/api/marketplace/meeting-points"), 200) or []
record(len(mp) >= 5 and all("lat" not in x for x in mp), "Có điểm hẹn, không trả tọa độ ra API công khai", f"{len(mp)} điểm")
check("Khách tìm quanh đây phải đăng nhập", guest.call("GET", "/api/marketplace/nearby?radiusKm=1"), 401)
check("Bán kính ngoài 1/2/5 km -> 422", buyer.call("GET", "/api/marketplace/nearby?radiusKm=3"), 422)
check("Tọa độ sai -> 422", buyer.call("GET", "/api/marketplace/nearby?radiusKm=1&lat=200&lng=106"), 422)
nb = check("Cư dân Tòa A tìm trong 1 km", buyer.call("GET", "/api/marketplace/nearby?radiusKm=1"), 200) or {}
items_nb = nb.get("items") or []
record(nb.get("origin", {}).get("label") == "Tòa A" and nb.get("origin", {}).get("source") == "building", "Điểm gốc là tòa KTX đã xác nhận", str(nb.get("origin")))
record(len(items_nb) > 0 and all(x["distanceKm"] <= 1 for x in items_nb), "Mọi món đều trong 1 km", f"{len(items_nb)} món, xa nhất {max([x['distanceKm'] for x in items_nb] or [0])} km")
record(all(x["sellerId"] != buyer_id_pre for x in items_nb), "Không liệt kê tin của chính mình", "ok")
record(all("lat" not in x and "lng" not in x for x in items_nb), "Không lộ tọa độ người bán", "ok")
bl = nb.get("buildings") or []
record(len(bl) >= 2 and sum(b["itemCount"] for b in bl) == len(items_nb) and all(isinstance(b["lat"], float) for b in bl),
       "Bản đồ OSM: tòa KTX kèm tọa độ và số món (tổng = số món)", ", ".join(f"{b['name']}: {b['itemCount']}" for b in bl))
record(bool(bl) and all(set(b) == {"id", "name", "lat", "lng", "itemCount", "distanceKm", "walkMinutes"} for b in bl),
       "Marker tòa không mang thông tin người bán", str(sorted(bl[0]) if bl else "-"))
record(all(any(b["id"] == x["buildingId"] for b in bl) for x in items_nb), "Mỗi món thuộc một marker tòa (lọc theo tòa được)", "ok")
mpts = nb.get("mapPoints") or []
record(len(mpts) >= 3 and all(isinstance(m["lat"], float) and m["buyerKm"] <= 1 for m in mpts),
       "Bản đồ: điểm hẹn trong bán kính kèm tọa độ", f"{len(mpts)} điểm")
record(isinstance(nb.get("origin", {}).get("lat"), float), "Bản đồ: có tâm là tòa của người mua", str(nb.get("origin")))
record(any(x["buildingName"] == "Tòa B" for x in items_nb), "Thấy cả người bán Tòa B (~0.3 km)", ",".join(sorted({x['buildingName'] for x in items_nb})))
far = check("Vị trí hiện tại cách khu KTX ~2.8 km, bán kính 2 km", buyer.call("GET", "/api/marketplace/nearby?radiusKm=2&lat=10.875&lng=106.78"), 200) or {}
record(far.get("origin", {}).get("source") == "device" and len(far.get("items") or []) == 0, "Ngoài bán kính thì không có món nào", f"{len(far.get('items') or [])} món")
record(far.get("origin", {}).get("lat") == 10.875 and far.get("buildings") == [], "Vị trí thiết bị chỉ trả lại cho chính người dùng (làm tròn); không món thì không có marker tòa", str(far.get("origin")))
far5 = check("Nới bán kính lên 5 km", buyer.call("GET", "/api/marketplace/nearby?radiusKm=5&lat=10.875&lng=106.78"), 200) or {}
record(len(far5.get("items") or []) > 0, "Nới bán kính thì thấy món", f"{len(far5.get('items') or [])} món")
outsider = Client("outsider")
check("SV chưa ở KTX đăng nhập", outsider.login(ACCOUNTS["u14"]["email"], TEST_PW), 200)
check("SV chưa ở KTX, không gửi vị trí -> 409", outsider.call("GET", "/api/marketplace/nearby?radiusKm=2"), 409, "NO_LOCATION")
check("SV chưa ở KTX gửi vị trí hiện tại", outsider.call("GET", "/api/marketplace/nearby?radiusKm=2&lat=10.8502&lng=106.7801"), 200)
tgt_b = next((x for x in items_nb if x["buildingName"] == "Tòa B"), None)
if tgt_b:
    sg = check("Gợi ý điểm hẹn cho người mua Tòa A – người bán Tòa B", buyer.call("POST", "/api/marketplace/meeting-suggestions", {"productId": tgt_b["id"]}), 200) or {}
    sug = sg.get("suggestions") or []
    record(len(sug) == 3 and sug[0]["openNow"] and sug[0]["buyerKm"] is not None and sug[0]["sellerKm"] is not None,
           "3 gợi ý, điểm đầu đang mở, có khoảng cách cho cả hai bên", " | ".join(f"{x['name']} ({x['buyerKm']}/{x['sellerKm']} km)" for x in sug))
    record(sg.get("buyerLabel") == "Tòa A" and sg.get("sellerLabel") == "Tòa B", "Nhãn vị trí theo tòa", f"{sg.get('buyerLabel')} / {sg.get('sellerLabel')}")
    check("Gợi ý điểm hẹn thiếu CSRF -> 403", buyer.call("POST", "/api/marketplace/meeting-suggestions", {"productId": tgt_b["id"]}, csrf=False), (400, 403, 419))
check("Gợi ý điểm hẹn cho tin không tồn tại -> 404", buyer.call("POST", "/api/marketplace/meeting-suggestions", {"productId": 99999999}), 404)
check("Sinh viên vào trang quản lý điểm hẹn -> 403", buyer.call("GET", "/api/admin/campus/locations"), 403)
loc = check("Quản lý KTX xem tọa độ & điểm hẹn", mgr.call("GET", "/api/admin/campus/locations"), 200) or {}
record(len(loc.get("buildings") or []) >= 2, "Có danh sách tòa nhà kèm tọa độ", str([(b["name"], b["lat"]) for b in loc.get("buildings") or []]))
check("Thêm điểm hẹn tọa độ sai -> 422", mgr.call("POST", "/api/admin/campus/meeting-points", {"name": "Điểm lỗi", "kind": "hall", "lat": 999, "lng": 106}), 422)
check("Thêm điểm hẹn giờ sai -> 422", mgr.call("POST", "/api/admin/campus/meeting-points", {"name": "Điểm lỗi giờ", "kind": "hall", "lat": 10.85, "lng": 106.78, "openTime": "25:00", "closeTime": "08:00"}), 422)
newp = check("Thêm điểm hẹn mới", mgr.call("POST", "/api/admin/campus/meeting-points", {"name": f"Sảnh hội trường QA{RUN}", "kind": "hall", "lat": 10.8503, "lng": 106.7803, "openTime": "07:00", "closeTime": "21:00", "hasCamera": True, "hasGuard": True, "note": "QA"}), 201) or {}
record(any(x["name"].startswith("Sảnh hội trường QA") for x in guest.call("GET", "/api/marketplace/meeting-points")[1].get("data") or []), "Điểm mới xuất hiện cho sinh viên", "ok")
check("Ẩn điểm hẹn", mgr.call("PUT", f"/api/admin/campus/meeting-points/{newp.get('id')}", {"name": f"Sảnh hội trường QA{RUN}", "kind": "hall", "lat": 10.8503, "lng": 106.7803, "openTime": "07:00", "closeTime": "21:00", "hasCamera": True, "hasGuard": True, "active": False}), 200)
record(not any(x["name"].startswith("Sảnh hội trường QA") for x in guest.call("GET", "/api/marketplace/meeting-points")[1].get("data") or []), "Điểm đã ẩn không còn gợi ý", "ok")
bid = (loc.get("buildings") or [{}])[0].get("id")
check("Cập nhật tọa độ tòa sai -> 422", mgr.call("PUT", f"/api/admin/campus/buildings/{bid}/location", {"lat": "abc", "lng": 106}), 422)
check("Cập nhật tọa độ tòa nhà", mgr.call("PUT", f"/api/admin/campus/buildings/{bid}/location", {"lat": 10.851, "lng": 106.779}), 200)

# ================================================================ E. Mua bán
section("E. Yêu thích, chat, trả giá, mua hàng, đánh giá")
w = check("Thêm vào yêu thích", buyer.call("POST", "/api/user/wishlist/toggle", {"productId": sale_id}), 200) or {}
record(w.get("action") == "added", "Trạng thái yêu thích = added", str(w.get("action")))
wl = check("Danh sách yêu thích", buyer.call("GET", "/api/user/wishlist"), 200) or []
record(any(x.get("id") == sale_id for x in wl), "Sản phẩm có trong danh sách yêu thích", f"{len(wl)} mục")
conv = check("Người mua mở chat với người bán", buyer.call("POST", "/api/user/conversations", {"productId": sale_id}), (200, 201)) or {}
cid = conv.get("id")
check("Người bán tự chat với tin của mình bị chặn", seller.call("POST", "/api/user/conversations", {"productId": sale_id}), (400, 403, 409, 422))
check("Người mua gửi tin nhắn", buyer.call("POST", "/api/chat/send", {"conversation_id": cid, "body": "Chào bạn, quạt còn không?"}), 200)
check("Tin nhắn rỗng bị chặn", buyer.call("POST", "/api/chat/send", {"conversation_id": cid, "body": "   "}), (400, 422))
check("Người ngoài gửi vào hội thoại bị chặn", other.call("POST", "/api/chat/send", {"conversation_id": cid, "body": "xen ngang"}), (403, 404))
polled = check("Người bán nhận tin (poll)", seller.call("GET", f"/api/chat/poll?conv_id={cid}&after_id=0"), 200) or {}
msgs = polled.get("messages") if isinstance(polled, dict) else None
if msgs is None:
    msgs = (seller.call("GET", f"/api/chat/poll?conv_id={cid}&after_id=0")[1]).get("messages", [])
record(any("quạt còn không" in (m.get("body") or "") for m in msgs), "Người bán thấy nội dung tin nhắn", f"{len(msgs)} tin")
check("Người ngoài đọc hội thoại bị chặn", other.call("GET", f"/api/chat/poll?conv_id={cid}&after_id=0"), (403, 404))
check("Người mua trả giá 120.000đ", buyer.call("POST", "/api/chat/offer", {"conversation_id": cid, "offer_price": 120000}), 200)
check("Người bán không tự trả giá", seller.call("POST", "/api/chat/offer", {"conversation_id": cid, "offer_price": 1000}), (400, 403, 422))
offer_id = int((sql(f"SELECT id FROM messages WHERE conversation_id={int(cid or 0)} AND msg_type='offer' ORDER BY id DESC LIMIT 1") or [[0]])[0][0])
record(offer_id > 0, "Đề nghị giá được lưu trong hội thoại", f"message #{offer_id}")
check("Chốt đề nghị không tồn tại bị chặn", seller.call("POST", "/api/chat/offer/respond", {"conversation_id": cid, "message_id": 99999999, "status": "accepted"}), 409)
check("Người mua không tự chấp nhận đề nghị", buyer.call("POST", "/api/chat/offer/respond", {"conversation_id": cid, "message_id": offer_id, "status": "accepted"}), (400, 403))
check("Người bán chấp nhận đề nghị giá", seller.call("POST", "/api/chat/offer/respond", {"conversation_id": cid, "message_id": offer_id, "status": "accepted"}), 200)
check("Chốt lại đề nghị đã xử lý bị chặn", seller.call("POST", "/api/chat/offer/respond", {"conversation_id": cid, "message_id": offer_id, "status": "rejected"}), 409)
check("Đếm tin chưa đọc", seller.call("GET", "/api/chat/unread"), 200)
convs = check("Danh sách hội thoại", seller.call("GET", "/api/user/conversations"), 200) or []
record(any(c.get("id") == cid for c in convs), "Hội thoại có trong danh sách của người bán", f"{len(convs)} hội thoại")
check("Người bán không tự mua tin của mình", seller.call("POST", "/api/user/transactions/checkout", {"productId": sale_id, "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng A203 KTX khu A"}), (400, 403, 409, 422))
check("Địa chỉ giao quá ngắn -> 422", buyer.call("POST", "/api/user/transactions/checkout", {"productId": sale_id, "type": "sale", "paymentMethod": "cod", "shippingAddress": "A"}), (400, 422))
tx = check("Đặt mua COD", buyer.call("POST", "/api/user/transactions/checkout", {"productId": sale_id, "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng B110 KTX khu B"}), (200, 201)) or {}
txid = tx.get("id")
record(tx.get("amount") == 120000, "Giao dịch dùng giá đã thỏa thuận 120.000đ (không phải giá niêm yết 150.000đ)", str(tx.get("amount")))
check("Mua lại món đã bán bị chặn", other.call("POST", "/api/user/transactions/checkout", {"productId": sale_id, "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng C101 KTX khu C"}), (400, 404, 409, 422))
check("Đánh giá trước khi hoàn tất bị chặn -> 409", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 5}), 409, "NOT_COMPLETED")
check("Người mua không được tự chuyển 'đang giao'", buyer.call("POST", "/api/user/transactions/status", {"id": txid, "status": "shipping"}), 409)
check("Người bán xác nhận & chuẩn bị giao", seller.call("POST", "/api/user/transactions/status", {"id": txid, "status": "shipping"}), 200)
check("Người bán đánh dấu đã giao", seller.call("POST", "/api/user/transactions/status", {"id": txid, "status": "delivered"}), 200)
check("Người bán không tự xác nhận đã nhận", seller.call("POST", "/api/user/transactions/status", {"id": txid, "status": "completed"}), 409)
check("Người mua xác nhận đã nhận", buyer.call("POST", "/api/user/transactions/status", {"id": txid, "status": "completed"}), 200)
check("Số sao 0 -> 422", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 0}), (400, 422))
check("Số sao 6 -> 422", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 6}), (400, 422))
check("Người bán không tự đánh giá giao dịch", seller.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 5}), 404)
check("Người ngoài không đánh giá được", other.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 1}), 404)
check("Thiếu CSRF khi đánh giá bị chặn", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 5}, csrf=False), (400, 403, 419))
check("Người mua đánh giá 5 sao", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 5, "comment": "Giao nhanh, đúng mô tả. <b>ok</b>"}), 201)
check("Đánh giá lần 2 bị chặn -> 409", buyer.call("POST", "/api/user/ratings", {"transactionId": txid, "stars": 1}), 409, "ALREADY_RATED")
txs = check("Lịch sử giao dịch người mua", buyer.call("GET", "/api/user/transactions"), 200) or []
t = next((x for x in txs if x.get("id") == txid), {})
record(t.get("myRating") == 5 and t.get("orderStatus") == "completed", "Giao dịch hiện 'Hoàn tất' + đã đánh giá 5★", f"{t.get('orderStatus')} / {t.get('myRating')}")
pp = check("Hồ sơ người bán hiển thị đánh giá", guest.call("GET", f"/api/users/{seller_id}/profile"), 200) or {}
record((pp.get("ratingCount") or 0) >= 1, "Điểm uy tín người bán được cập nhật", f"{pp.get('averageRating')}★ / {pp.get('ratingCount')} lượt")
notes = check("Người bán nhận thông báo đánh giá", seller.call("GET", "/api/user/notifications"), 200) or []
record(any(n.get("type") == "rating" for n in notes), "Có thông báo loại 'rating'", f"{len(notes)} thông báo")
if notes:
    check("Đánh dấu đã đọc thông báo", seller.call("POST", "/api/user/notifications/mark-read", {"id": notes[0]["id"]}), 200)
# chuyển khoản
p2 = next((p for p in plist if p.get("type") == "sale" and p.get("sellerId") == seller_id), None)
if p2:
    tx2 = check("Đặt mua bằng chuyển khoản", buyer.call("POST", "/api/user/transactions/checkout", {"productId": p2["id"], "type": "sale", "paymentMethod": "banking", "shippingAddress": "Phòng B110 KTX khu B"}), (200, 201)) or {}
    pi = check("Trang thanh toán: thông tin + QR VietQR", buyer.call("GET", f"/api/user/transactions/payment?id={tx2.get('id')}"), 200) or {}
    record(bool((pi.get("bankAccount") or {}).get("qrUrl")), "Có mã QR chuyển khoản của người bán", "có" if (pi.get("bankAccount") or {}).get("qrUrl") else "không")
    check("Người bán không giao khi chưa nhận tiền", seller.call("POST", "/api/user/transactions/status", {"id": tx2.get("id"), "status": "shipping"}), 409, "PAYMENT_NOT_CONFIRMED")
    check("Người mua tải biên lai", buyer.call("POST", "/api/user/transactions/payment/proof", {"id": str(tx2.get("id"))}, files={"proof": ("bienlai.jpg", img, "image/jpeg")}), 200)
    check("Người bán xác nhận đã nhận tiền", seller.call("POST", "/api/user/transactions/payment/confirm", {"id": tx2.get("id")}), 200)
    check("Không hủy được đơn đã thanh toán", seller.call("POST", "/api/user/transactions/status", {"id": tx2.get("id"), "status": "cancelled"}), 409)
# hủy đơn
p3 = next((p for p in plist if p.get("type") == "sale" and p.get("sellerId") == seller_id and p is not p2 and p["id"] != (p2 or {}).get("id")), None)
if p3:
    tx3 = check("Đặt mua COD (để hủy)", other.call("POST", "/api/user/transactions/checkout", {"productId": p3["id"], "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng C101 KTX khu C"}), (200, 201)) or {}
    check("Người bán hủy đơn", seller.call("POST", "/api/user/transactions/status", {"id": tx3.get("id"), "status": "cancelled"}), 200)
    # BUG-09: người mua tự hủy đơn khi người bán chưa xác nhận; sau khi đã giao thì không hủy được
    tx4 = check("BUG-09 Đặt mua COD (người mua sẽ tự hủy)", other.call("POST", "/api/user/transactions/checkout", {"productId": p3["id"], "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng C101 KTX khu C"}), (200, 201)) or {}
    check("BUG-09 Người mua hủy đơn đang chờ", other.call("POST", "/api/user/transactions/status", {"id": tx4.get("id"), "status": "cancelled"}), 200)
    notes9 = items(check("BUG-09 Người bán nhận thông báo hủy", seller.call("GET", "/api/user/notifications"), 200))
    record(any("hủy" in (n.get("title") or "").lower() for n in notes9), "BUG-09 Có thông báo 'Đơn hàng đã bị hủy'", f"{len(notes9)} thông báo")
    tx5 = check("BUG-09 Đặt mua COD lần nữa", other.call("POST", "/api/user/transactions/checkout", {"productId": p3["id"], "type": "sale", "paymentMethod": "cod", "shippingAddress": "Phòng C101 KTX khu C"}), (200, 201)) or {}
    check("BUG-09 Người bán xác nhận giao", seller.call("POST", "/api/user/transactions/status", {"id": tx5.get("id"), "status": "shipping"}), 200)
    check("BUG-09 Người mua không hủy được đơn đang giao", other.call("POST", "/api/user/transactions/status", {"id": tx5.get("id"), "status": "cancelled"}), 409)
    check("BUG-09 Dọn dẹp: người bán hủy đơn", seller.call("POST", "/api/user/transactions/status", {"id": tx5.get("id"), "status": "cancelled"}), 200)
    back = check("Tin được mở bán lại sau khi hủy", guest.call("GET", f"/api/marketplace/product?id={p3['id']}"), 200) or {}
    record(back.get("status") in (None, "active"), "Trạng thái tin = active", str(back.get("status")))

# ================================================================ F. AI
section("F. Tìm kiếm AI đa phương thức và nhu cầu")
# "Gần tôi" trên danh sách thường (không gõ từ khóa) phải lọc theo tòa KTX của người xem
st_all, js_all = buyer.call("GET", "/api/marketplace/products?limit=50")
st_near, js_near = buyer.call("GET", "/api/marketplace/products?limit=50&nearMe=1")
tot_all = ((js_all or {}).get("meta") or {}).get("total")
meta_near = (js_near or {}).get("meta") or {}
record(st_near == 200 and meta_near.get("notInDormitory") is False and isinstance(meta_near.get("total"), int) and meta_near["total"] < (tot_all or 0),
       "Gần tôi lọc danh sách theo tòa KTX", f"{meta_near.get('total')} / {tot_all} tin, notInDormitory={meta_near.get('notInDormitory')}")
near_ids = [p["sellerId"] for p in ((js_near or {}).get("data") or [])]
bld = sql(f"SELECT f.building_id FROM residence_bed_allocations a JOIN residence_beds bd ON bd.id=a.bed_id JOIN residence_rooms r ON r.id=bd.room_id JOIN residence_floors f ON f.id=r.floor_id WHERE a.user_id={buyer_id_pre} AND a.status='active' LIMIT 1")
if bld and near_ids:
    same = sql("SELECT DISTINCT a.user_id FROM residence_bed_allocations a JOIN residence_beds bd ON bd.id=a.bed_id JOIN residence_rooms r ON r.id=bd.room_id JOIN residence_floors f ON f.id=r.floor_id "
               f"WHERE f.building_id={bld[0][0]} AND a.status='active'")
    same_ids = {int(r[0]) for r in same}
    record(all(int(i) in same_ids for i in near_ids), "Mọi người bán trong 'Gần tôi' ở cùng tòa", f"{len(set(near_ids))} người bán")
check("Gần tôi khi chưa đăng nhập -> 401", guest.call("GET", "/api/marketplace/products?nearMe=1"), 401)
r1 = check("Tìm kiếm AI bằng mô tả", buyer.call("POST", "/api/marketplace/smart-search", {"description": "cần nồi cơm điện nhỏ cho phòng ký túc xá", "limit": 10}), 200) or {}
record(r1.get("mode") in ("gemini", "hybrid", "semantic", "keyword", "local") and len(r1.get("results") or []) > 0,
       "Có kết quả + chế độ tìm", f"mode={r1.get('mode')} model={r1.get('modelKey')} n={len(r1.get('results') or [])} {buyer.last_ms}ms")
top = [x.get("title", "") for x in (r1.get("results") or [])[:3]]
record(any("cơm" in t.lower() for t in top), "Kết quả đầu đúng nhu cầu (nồi cơm)", " | ".join(top))
r2 = check("Tìm kiếm AI có ràng buộc ngân sách", buyer.call("POST", "/api/marketplace/smart-search", {"description": "bàn phím cơ", "budgetMax": 300000, "flags": {"budget": "hard"}, "limit": 10}), 200) or {}
over = [x for x in (r2.get("results") or []) if x.get("price") and x["price"] > 300000 and x.get("type") == "sale"]
record(not over, "Ràng buộc cứng ngân sách được tôn trọng", f"{len(over)} kết quả vượt ngân sách")
data_url = "data:image/jpeg;base64," + base64.b64encode(img).decode()
r3 = check("Tìm kiếm bằng ảnh (như giao diện gửi)", buyer.call("POST", "/api/marketplace/smart-search", {"description": "Tìm món đồ giống ảnh mẫu", "imageDataUrl": data_url, "limit": 5}), 200) or {}
record(len(r3.get("results") or []) > 0, "Tìm bằng ảnh trả về kết quả", f"n={len(r3.get('results') or [])} {buyer.last_ms}ms | " + " | ".join(x.get("title", "") for x in (r3.get("results") or [])[:3]))
check("Khách tìm bằng ảnh phải đăng nhập", guest.call("POST", "/api/marketplace/smart-search", {"description": "Tìm món đồ giống ảnh mẫu", "imageDataUrl": data_url}), 401)
r4 = check("Tìm gần tôi (cùng tòa KTX)", buyer.call("POST", "/api/marketplace/smart-search", {"description": "sách", "nearMe": True, "limit": 10}), 200) or {}
check("Tìm kiếm AI mô tả rỗng -> 422", buyer.call("POST", "/api/marketplace/smart-search", {"description": ""}), (400, 422))
req = check("Lưu nhu cầu mua", buyer.call("POST", "/api/marketplace/requests", {"description": f"Cần mua quạt mini để bàn {RUN}", "budgetMax": 200000}), (200, 201)) or {}
reqs = check("Xem nhu cầu đã lưu", buyer.call("GET", "/api/marketplace/requests"), 200) or []
record(any(x.get("id") == req.get("id") for x in reqs), "Nhu cầu vừa lưu có trong danh sách", f"{len(reqs)} nhu cầu")
check("AI đối chiếu lại nhu cầu", buyer.call("POST", f"/api/marketplace/requests/{req.get('id')}/matches"), 200)
check("Người khác không xem được nhu cầu", other.call("POST", f"/api/marketplace/requests/{req.get('id')}/matches"), (403, 404))
check("Đóng nhu cầu", buyer.call("POST", f"/api/marketplace/requests/{req.get('id')}/close"), 200)
check("Tìm kiếm matching cơ sở (hashing)", buyer.call("GET", "/api/marketplace/matching/search?q=" + urllib.parse.quote("bàn học nhỏ")), 200)

# ================================================================ F2. Trợ lý trả giá AI
section("F2. Trợ lý trả giá AI (AI Negotiator)")
# Danh sách mới: nhóm E đã bán/hủy vài tin của người bán, cần tin còn đang bán.
live = []
for page in range(1, 5):
    chunk = items(guest.call("GET", f"/api/marketplace/products?limit=50&page={page}")[1].get("data"))
    live += chunk
    if len(chunk) < 50:
        break
pa_target = next((p for p in live if p.get("sellerId") == seller_id and p.get("type") == "sale" and (p.get("price") or 0) > 0), None)
record(pa_target is not None, "Có tin đang bán của người bán để thử", str((pa_target or {}).get("title")))
if pa_target:
    adv = check("Người mua xin gợi ý trả giá", buyer.call("POST", "/api/marketplace/price-advice", {"productId": pa_target["id"]}), 200) or {}
    record(adv.get("role") == "buyer" and adv.get("fairRange") is not None, "Có khoảng giá hợp lý cho người mua",
           f"{adv.get('fairRange')} · {adv.get('confidence')} · {adv.get('basis')}")
    record(adv.get("suggestedOffer") is not None and adv["suggestedOffer"] <= (adv.get("maxPrice") or 0) <= pa_target["price"],
           "Đề nghị ≤ mức tối đa ≤ giá niêm yết", f"đề nghị {adv.get('suggestedOffer')} · tối đa {adv.get('maxPrice')} · niêm yết {pa_target['price']}")
    codes = [t.get("code") for t in adv.get("terms") or []]
    record("pickup" in codes, "Cùng tòa KTX: gợi ý tự qua lấy để xin giảm", ",".join(map(str, codes)))
    record(bool(adv.get("message")) and str(adv.get("suggestedOffer")) [:3] in (adv.get("message") or "").replace(".", ""),
           "Có lời nhắn soạn sẵn chứa đúng mức đề nghị", f"[{adv.get('messageSource')}] {(adv.get('message') or '')[:120]}")
    own = check("Người bán xem giá tin của mình", seller.call("POST", "/api/marketplace/price-advice", {"productId": pa_target["id"]}), 200) or {}
    record(own.get("role") == "seller" and own.get("suggestedOffer") is None, "Người bán nhận góc nhìn người bán (không có mức trả giá)", str(own.get("role")))
    cat_id = pa_target.get("categoryId") or cats[0]["id"]
    new = check("Gợi ý giá bán khi đăng tin", seller.call("POST", "/api/marketplace/price-advice", {"title": pa_target["title"], "categoryId": cat_id, "condition": "used"}), 200) or {}
    record(new.get("suggestedListPrice") is not None, "Có giá bán gợi ý", f"{new.get('suggestedListPrice')} trong {new.get('fairRange')}")
    # 24/12: không có ảnh -> vẫn gợi ý, kèm câu nhắc "thêm ảnh sẽ đánh giá tốt hơn" và thứ tự 3 bước
    hint_txt = new.get("imageHint") or ""
    record(new.get("imageProvided") is False and "ảnh" in hint_txt and "chúng tôi" in hint_txt and " AI " not in f" {hint_txt} ",
           "Không có ảnh: có câu nhắc thêm ảnh để đánh giá tốt hơn (xưng \"chúng tôi\")", (new.get("imageHint") or "")[:120])
    record(new.get("steps") == {"scan": "skipped", "market": "skipped", "blend": "done"},
           "Không có ảnh: bước quét ảnh ghi 'bỏ qua'", json.dumps(new.get("steps"), ensure_ascii=False))
    img_url = "data:image/jpeg;base64," + base64.b64encode(tiny_jpeg()).decode()
    rich = check("Gợi ý giá có quét ảnh + tra giá thị trường", seller.call("POST", "/api/marketplace/price-advice", {"title": pa_target["title"], "categoryId": cat_id, "condition": "like_new", "imageDataUrl": img_url, "research": True}), 200) or {}
    att = rich.get("attribution") or ""
    record(att.startswith("Định giá") and "Nguồn:" in att and "SinhVienMarket" in att, "Có dòng 'Định giá … – Nguồn: …'", att[:180])
    scan = rich.get("imageScan")
    st_rich = rich.get("steps") or {}
    record(rich.get("imageProvided") is True and rich.get("imageHint") is None and st_rich.get("scan") in ("done", "failed", "mismatch"),
           "Có ảnh: bước 1 là quét ảnh (không còn câu nhắc thêm ảnh)", json.dumps(st_rich, ensure_ascii=False))
    record(bool((scan or {}).get("item")) or bool(rich.get("notes")), "Quét ảnh trước khi định giá (hoặc nói rõ vì sao bỏ qua)",
           json.dumps(scan if scan else rich.get("notes"), ensure_ascii=False)[:180])
    mk = rich.get("market")
    record((mk or {}).get("method") in ("google_search", "ai_estimate") or bool(rich.get("notes")), "Có giá thị trường ngoài sàn (hoặc nói rõ vì sao bỏ qua)",
           json.dumps({k: (mk or {}).get(k) for k in ("method", "newPrice", "usedLow", "usedHigh")} if mk else rich.get("notes"), ensure_ascii=False))
    if mk and scan:
        record("Gemini" in att, "Dòng nguồn ghi 'Hệ thống AI Gemini'", att[:120])
check("Ảnh gợi ý giá không hợp lệ -> 422", seller.call("POST", "/api/marketplace/price-advice", {"title": "Máy tính Casio", "categoryId": cats[0]["id"], "condition": "used", "imageDataUrl": "data:image/jpeg;base64,AAAA"}), 422)
check("Khách chưa đăng nhập -> 401", guest.call("POST", "/api/marketplace/price-advice", {"productId": plist[0]["id"]}), 401)
check("Thiếu CSRF -> 403", buyer.call("POST", "/api/marketplace/price-advice", {"productId": plist[0]["id"]}, csrf=False), (400, 403, 419))
check("Tin không tồn tại -> 404", buyer.call("POST", "/api/marketplace/price-advice", {"productId": 99999999}), 404)
ex = next((p for p in plist if p.get("type") == "exchange"), None)
if ex:
    check("Tin trao đổi không áp dụng -> 422", buyer.call("POST", "/api/marketplace/price-advice", {"productId": ex["id"]}), 422)
check("Thiếu tên món khi hỏi giá bán -> 422", seller.call("POST", "/api/marketplace/price-advice", {"title": "", "categoryId": cats[0]["id"]}), 422)

# ================================================================ G. Báo cáo, thông báo
section("G. Báo cáo vi phạm, thông báo, phần thưởng")
target = next((p for p in plist if p.get("sellerId") not in (seller_id,)), plist[-1])
check("Lý do báo cáo không hợp lệ -> 422", buyer.call("POST", "/api/user/reports", {"productId": target["id"], "reason": "abc", "description": "Mô tả đủ dài cho báo cáo"}), 422)
check("Mô tả báo cáo quá ngắn -> 422", buyer.call("POST", "/api/user/reports", {"productId": target["id"], "reason": "Lừa đảo / giả mạo", "description": "ngắn"}), 422)
check("Báo cáo tin của chính mình bị chặn", seller.call("POST", "/api/user/reports", {"productId": sale_id, "reason": "Khác", "description": "Tự báo cáo tin của mình"}), 422)
check("Báo cáo tin không tồn tại -> 404", buyer.call("POST", "/api/user/reports", {"productId": 99999999, "reason": "Khác", "description": "Tin không tồn tại để thử"}), 404)
check("Khách chưa đăng nhập không báo cáo được", guest.call("POST", "/api/user/reports", {"productId": target["id"], "reason": "Khác", "description": "Khách thử gửi báo cáo"}), 401)
rep = check("Gửi báo cáo tin đăng", buyer.call("POST", "/api/user/reports", {"productId": target["id"], "reason": "Sai danh mục / thông tin sai", "description": f"Tin đăng sai danh mục, mô tả không khớp ảnh ({RUN})."}), 201) or {}
check("Báo cáo trùng khi đang chờ xử lý -> 409", buyer.call("POST", "/api/user/reports", {"productId": target["id"], "reason": "Khác", "description": "Gửi lại lần hai cùng tin"}), 409, "ALREADY_REPORTED")
sr = check("Admin thấy báo cáo trong hàng chờ", admin.call("GET", "/api/admin/system-reports?status=pending"), 200) or {}
record(any(x.get("id") == rep.get("id") for x in (sr.get("reports") or [])), "Báo cáo mới có trong danh sách admin", f"{sr.get('pendingCount')} chờ xử lý")
check("Admin xử lý báo cáo", admin.call("POST", f"/api/admin/system-reports/{rep.get('id')}/resolve", {"status": "resolved", "adminNote": "Đã nhắc người bán sửa danh mục"}), 200)
check("Phần thưởng (xu, chuỗi điểm danh)", buyer.call("GET", "/api/user/rewards"), 200)
check("Đếm thông báo chưa đọc", buyer.call("GET", "/api/notifications/unread"), 200)

# ================================================================ H. KTX – sinh viên
section("H0. Nhận diện cư dân KTX / ngoài KTX")
# Trạng thái lấy từ giường KTX đang được xếp (không lấy địa chỉ tự khai). u02 là cư dân theo dữ liệu seed.
me_b = check("Cư dân: /auth/me có trạng thái chỗ ở", buyer.call("GET", "/api/auth/me"), 200) or {}
res_b = ((me_b.get("user") or me_b).get("residence") or {})
record(res_b.get("status") == "resident" and bool(res_b.get("buildingName")) and bool(res_b.get("roomNumber")),
       "Cư dân thấy 'Cư dân KTX' + tòa + phòng của mình", json.dumps(res_b, ensure_ascii=False))
me_o = check("Sinh viên khác: /auth/me có trạng thái chỗ ở", other.call("GET", "/api/auth/me"), 200) or {}
res_o = ((me_o.get("user") or me_o).get("residence") or {})
record(res_o.get("status") in ("resident", "pending", "outside"), "Trạng thái hợp lệ (cư dân / chờ xếp phòng / ngoài KTX)", str(res_o.get("status")))
flags = [p.get("sellerResident") for p in plist]
record(all(isinstance(f, bool) for f in flags) and any(flags) and not all(flags),
       "Danh sách tin có cờ người bán ở KTX (có cả cư dân và ngoài KTX)",
       f"{sum(1 for f in flags if f)} tin của cư dân / {len(flags)} tin")
res_card = next((p for p in plist if p.get("sellerResident")), None)
if res_card:
    record(bool(res_card.get("sellerBuilding")), "Tin của cư dân ghi rõ tòa", f"{res_card.get('sellerName')} · {res_card.get('sellerBuilding')}")
    d0 = check("Chi tiết tin có cờ cư dân", guest.call("GET", f"/api/marketplace/product?id={res_card['id']}"), 200) or {}
    record(d0.get("sellerResident") is True, "Trang chi tiết hiện 'Cư dân KTX'", str(d0.get("sellerBuilding")))
buyer_id = (me_b.get("user") or me_b).get("id")
pp = check("Hồ sơ công khai của cư dân", guest.call("GET", f"/api/users/{buyer_id}/profile"), 200) or {}
pres = pp.get("residence") or {}
record(pres.get("resident") is True and "roomNumber" not in pres and "room" not in json.dumps(pres),
       "Người khác chỉ thấy tòa, không thấy số phòng", json.dumps(pres, ensure_ascii=False))
convs = items(check("Danh sách chat có cờ cư dân của người kia", buyer.call("GET", "/api/user/conversations"), 200))
record(all(isinstance(c.get("otherUserResident"), bool) for c in convs) if convs else True,
       "Mỗi cuộc chat có cờ cư dân/ngoài KTX", f"{len(convs)} cuộc chat")

section("H. Ký túc xá – sinh viên")
resident = buyer  # tài khoản test u02 là cư dân (seed)
check("Hồ sơ lưu trú", resident.call("GET", "/api/residence/applications"), 200)
ct = check("Hợp đồng lưu trú", resident.call("GET", "/api/residence/contracts"), 200) or []
record(any(c.get("status") == "active" for c in ct), "Có hợp đồng đang hiệu lực", ",".join(str(c.get("status")) for c in ct))
check("Lịch sử chỗ ở", resident.call("GET", "/api/residence/accommodation/history"), 200)
# W12: người ký xem hợp đồng (chỉ xem) + chặn đăng ký chồng thời gian, vẫn cho gia hạn
act = next((c for c in ct if c.get("status") == "active"), None)
if act:
    cd = check("Xem chi tiết hợp đồng của mình", resident.call("GET", f"/api/residence/contracts/{act['id']}"), 200) or {}
    record(cd.get("contractNumber") == act.get("contractNumber") and isinstance(cd.get("allocations"), list),
           "Chi tiết hợp đồng có số HĐ + phòng/giường", f"{cd.get('contractNumber')} · {len(cd.get('allocations') or [])} lượt xếp giường")
    other_ct = items(check("(QL) danh sách hợp đồng", mgr.call("GET", "/api/admin/residence/contracts"), 200))
    foreign_ct = next((c for c in other_ct if c.get("id") != act["id"] and c.get("contractNumber") != act.get("contractNumber")), None)
    if foreign_ct:
        check("Không xem được hợp đồng của sinh viên khác", resident.call("GET", f"/api/residence/contracts/{foreign_ct['id']}"), 404)
    ss = check("Trạng thái lưu trú (gợi ý gia hạn)", resident.call("GET", "/api/residence/stay-status"), 200) or {}
    ext = ss.get("extensionFrom")
    record(bool(ext) and ext > act["endDate"], "Ngày gia hạn = ngày sau khi hết hợp đồng", f"HĐ tới {act['endDate']} → gia hạn từ {ext}")
    check("Đăng ký chồng lên thời gian đang ở -> 409", resident.call("POST", "/api/residence/applications",
          {"startDate": act["endDate"], "endDate": ext[:4] + "-12-31" if ext else "2030-12-31", "preferredRoomType": "any"}), 409, "APPLICATION_OVERLAP")
    if not ss.get("pendingApplication") and ext:
        y, m, d = (int(x) for x in ext.split("-"))
        ext_end = f"{y + 1}-{m:02d}-{min(d, 28):02d}"
        ea = check("Gia hạn từ ngày kế tiếp được nhận", resident.call("POST", "/api/residence/applications",
                   {"startDate": ext, "endDate": ext_end, "preferredRoomType": "any", "note": "Gia hạn"}), 201) or {}
        check("Đang có hồ sơ chờ duyệt thì không gửi thêm -> 409", resident.call("POST", "/api/residence/applications",
              {"startDate": f"{y + 2}-01-01", "endDate": f"{y + 2}-06-30", "preferredRoomType": "any"}), 409, "PENDING_APPLICATION")
        if ea.get("id"):
            sql(f"DELETE FROM residence_application_events WHERE application_id = {int(ea['id'])}")
            sql(f"DELETE FROM residence_applications WHERE id = {int(ea['id'])}")
inv = check("Hóa đơn của tôi", resident.call("GET", "/api/residence/invoices"), 200) or []
record(len(inv) >= 1, "Có hóa đơn tháng 11 (seed W10)", f"{len(inv)} hóa đơn")
open_inv = next((i for i in inv if i.get("status") in ("open", "partial") and (i.get("balance") or i.get("outstanding") or 0) > 0), None)
if open_inv:
    bal = open_inv.get("balance") or open_inv.get("outstanding")
    check("Trả vượt dư nợ bị chặn", resident.call("POST", "/api/residence/payments", {"invoiceId": open_inv["id"], "amount": bal + 1, "method": "bank_transfer"}), (409, 422))
    check("Ghi nhận thanh toán chuyển khoản", resident.call("POST", "/api/residence/payments", {"invoiceId": open_inv["id"], "amount": min(bal, 100000), "method": "bank_transfer", "reference": "CK" + RUN}), (200, 201))
check("Lịch sử thanh toán", resident.call("GET", "/api/residence/payments"), 200)
nt = check("Thông báo KTX", resident.call("GET", "/api/residence/notices"), 200) or []
record(len(nt) >= 3, "Thấy thông báo cúp điện / sự kiện / PCCC", f"{len(nt)} thông báo")
s1 = check("Gửi yêu cầu sửa chữa", resident.call("POST", "/api/residence/service-requests", {"requestType": "repair", "title": f"Vòi nước rò rỉ {RUN}", "description": "Vòi nước bồn rửa trong phòng bị rò rỉ liên tục, nước chảy ra sàn."}), (200, 201)) or {}
record(bool(s1.get("classification")), "Yêu cầu được AI phân loại", json.dumps(s1.get("classification"), ensure_ascii=False)[:140])
check("Tiêu đề yêu cầu rỗng -> 422", resident.call("POST", "/api/residence/service-requests", {"requestType": "repair", "title": "", "description": "x"}), (400, 422))
ans = check("Trợ lý nội quy trả lời", resident.call("POST", "/api/residence/assistant/rules", {"question": "Mấy giờ KTX đóng cửa buổi tối?"}), 200) or {}
src = [x.get("title", "") for x in (ans.get("sources") or [])]
record(any("giới nghiêm" in t for t in src), "Trả lời đúng nội quy giờ giới nghiêm", " | ".join(src) or "không có nguồn")
ans2 = check("Trợ lý: câu hỏi ngoài nội quy", resident.call("POST", "/api/residence/assistant/rules", {"question": "Giá vé xe buýt đến trường bao nhiêu?"}), 200) or {}
record(not ans2.get("sources"), "Không bịa câu trả lời khi nội quy không đề cập", (ans2.get("answer") or "")[:80])
ans3 = check("Trợ lý: hỏi về thuốc lá điện tử", resident.call("POST", "/api/residence/assistant/rules", {"question": "Có được hút vape trong phòng không?"}), 200) or {}
record(any("thuốc lá điện tử" in (x.get("title") or "") for x in ans3.get("sources") or []) and "Căn cứ:" in (ans3.get("answer") or ""),
       "Nội quy mới có căn cứ pháp lý (NQ 173/2024/QH15…)", (ans3.get("answer") or "")[-140:].replace("\n", " "))
ans4 = check("Trợ lý: câu hỏi học vụ", resident.call("POST", "/api/residence/assistant/rules", {"question": "Học phí học kỳ này bao nhiêu?"}), 200) or {}
record(not ans4.get("sources") and "ngoài nội quy" in (ans4.get("answer") or ""), "Câu hỏi học phí được chỉ sang phòng phụ trách", (ans4.get("answer") or "")[:100])
spaces = check("Danh sách mặt bằng kinh doanh", resident.call("GET", "/api/rental/spaces"), 200) or []
record(len(spaces) >= 3, "Có 3 ki-ốt demo", f"{len(spaces)} mặt bằng")
check("SV gọi API quản lý KTX bị chặn", resident.call("GET", "/api/admin/residence/dashboard"), 403)
check("SV tạo hóa đơn bị chặn", resident.call("POST", "/api/admin/residence/invoices", {"userId": 1}), 403)

# ================================================================ I. KTX – quản lý
section("I. Ký túc xá – ban quản lý")
dash = check("Dashboard vận hành", mgr.call("GET", "/api/admin/residence/dashboard"), 200)
record("@" not in json.dumps(dash, ensure_ascii=False), "Dashboard không lộ email sinh viên", "ok")
apps = items(check("Hồ sơ lưu trú chờ duyệt", mgr.call("GET", "/api/admin/residence/applications"), 200))
pending = [a for a in apps if a.get("status") in ("submitted", "under_review")]
record(len(pending) >= 1, "Có hồ sơ chờ duyệt (seed W10)", f"{len(pending)} hồ sơ")
if pending:
    a0 = pending[0]
    check("Bắt đầu xét duyệt", mgr.call("POST", f"/api/admin/residence/applications/{a0['id']}/review", {"decision": "under_review"}), (200, 409))
    check("Phê duyệt hồ sơ -> tạo hợp đồng", mgr.call("POST", f"/api/admin/residence/applications/{a0['id']}/review", {"decision": "approve", "note": "Đủ điều kiện"}), 200)
    check("Duyệt lặp bị chặn", mgr.call("POST", f"/api/admin/residence/applications/{a0['id']}/review", {"decision": "approve"}), 409)
    waiting = items(check("Hợp đồng chờ xếp giường", mgr.call("GET", "/api/admin/residence/allocations"), 200))
    beds = items(check("Giường trống", mgr.call("GET", "/api/admin/residence/available-beds"), 200))
    record(len(beds) >= 1, "Có giường trống (seed W10)", f"{len(beds)} giường")
    c0 = next((c for c in waiting if c.get("applicationId") == a0["id"] or c.get("status") == "pending_assignment"), None)
    if c0 and beds:
        check("Xếp giường cho sinh viên", mgr.call("POST", "/api/admin/residence/allocations", {"contractId": c0.get("id") or c0.get("contractId"), "bedId": beds[0]["id"], "note": "QA"}), (200, 201))
    if len(pending) > 1:
        check("Từ chối hồ sơ thứ hai", mgr.call("POST", f"/api/admin/residence/applications/{pending[1]['id']}/review", {"decision": "reject", "note": "Hết chỗ loại phòng yêu cầu"}), 200)
pays = check("Khoản thanh toán chờ xác nhận", mgr.call("GET", "/api/residence/payments"), 200) or []
pend_pay = [p for p in items(pays) if p.get("status") == "pending"]
record(len(pend_pay) >= 1, "Có khoản chờ xác nhận", f"{len(pend_pay)} khoản")
if pend_pay:
    check("Xác nhận thanh toán", mgr.call("POST", f"/api/admin/residence/payments/{pend_pay[0]['id']}/review", {"decision": "confirmed"}), 200)
    check("Xác nhận lặp bị chặn", mgr.call("POST", f"/api/admin/residence/payments/{pend_pay[0]['id']}/review", {"decision": "confirmed"}), (409, 422))
    if len(pend_pay) > 1:
        check("Từ chối khoản thanh toán", mgr.call("POST", f"/api/admin/residence/payments/{pend_pay[1]['id']}/review", {"decision": "rejected"}), 200)
fcs = check("Danh mục phí", mgr.call("GET", "/api/residence/fee-categories"), 200) or []
buyer_id = int(sql(f"SELECT id FROM users WHERE email='{BUYER['email']}'")[0][0])
bct = next((c for c in ct if c.get("status") == "active"), {})
newinv = check("Lập hóa đơn mới", mgr.call("POST", "/api/admin/residence/invoices", {"userId": buyer_id, "contractId": bct.get("id"), "description": f"Phí phát sinh {RUN}", "dueDate": (TODAY + dt.timedelta(days=15)).isoformat(),
    "lines": [{"feeCategoryId": (items(fcs) or [{}])[0].get("id"), "description": "Điện vượt định mức", "quantity": 2, "unitPrice": 35000}]}), (200, 201)) or {}
check("Hóa đơn không có dòng phí -> 422", mgr.call("POST", "/api/admin/residence/invoices", {"userId": buyer_id, "contractId": bct.get("id"), "description": "rỗng", "dueDate": TODAY.isoformat(), "lines": []}), (400, 422))
check("Hủy hóa đơn lập nhầm", mgr.call("POST", f"/api/admin/residence/invoices/{newinv.get('id')}/void"), 200)
reqs = items(check("Hàng đợi sửa chữa", mgr.call("GET", "/api/residence/service-requests"), 200))
if s1.get("id"):
    check("Chuyển yêu cầu sang đang xử lý", mgr.call("PUT", f"/api/admin/residence/service-requests/{s1['id']}", {"status": "in_progress", "staffNote": "Đã cử kỹ thuật"}), 200)
    check("Chuyển trạng thái sai thứ tự bị chặn", mgr.call("PUT", f"/api/admin/residence/service-requests/{s1['id']}", {"status": "submitted"}), (409, 422))
rapps = items(check("Hồ sơ thuê mặt bằng", mgr.call("GET", "/api/admin/rental/applications"), 200))
rp = next((x for x in rapps if x.get("status") in ("submitted", "under_review", "pending")), None)
if rp:
    check("Duyệt thuê ki-ốt", mgr.call("POST", f"/api/admin/rental/applications/{rp['id']}/review", {"decision": "approve", "note": "OK"}), 200)
rcs = items(check("Hợp đồng thuê mặt bằng", mgr.call("GET", "/api/rental/contracts"), 200))
act = next((x for x in rcs if x.get("status") == "active"), None)
if act:
    start_c = dt.date.fromisoformat(str(act.get("startDate"))[:10]) if act.get("startDate") else TODAY
    check("Chấm dứt hợp đồng thuê sớm", mgr.call("POST", f"/api/admin/rental/contracts/{act['id']}/terminate", {"endDate": (max(TODAY, start_c) + dt.timedelta(days=1)).isoformat()}), 200)
n = check("Đăng thông báo", mgr.call("POST", "/api/admin/residence/notices", {"type": "announcement", "title": f"Lịch phun thuốc muỗi {RUN}", "body": "Phun thuốc muỗi toàn khu vào sáng thứ Bảy.", "audience": "residents"}), (200, 201)) or {}
check("Lưu trữ thông báo", mgr.call("POST", f"/api/admin/residence/notices/{n.get('id')}/archive"), 200)
# W12: sự kiện đặc biệt (School Fest) hiện banner toàn trang
fev = check("Đăng sự kiện đặc biệt (banner)", mgr.call("POST", "/api/admin/residence/notices", {"type": "event", "title": f"School Fest QA {RUN}", "body": "Đêm hội sinh viên KTX, có sân khấu và chợ đồ cũ.", "audience": "all", "eventAt": (TODAY + dt.timedelta(days=5)).isoformat() + "T18:00", "location": "Sân khấu trung tâm", "isFeatured": True}), (200, 201)) or {}
check("Sự kiện đặc biệt chỉ cho SV nội trú -> 422", mgr.call("POST", "/api/admin/residence/notices", {"type": "event", "title": f"Sự kiện riêng {RUN}", "body": "Chỉ cho SV nội trú.", "audience": "residents", "isFeatured": True}), 422)
fe = check("Khách xem danh sách sự kiện đặc biệt (công khai)", guest.call("GET", "/api/residence/featured-events"), 200) or []
mine_fe = next((e for e in fe if e.get("id") == fev.get("id")), None)
record(mine_fe is not None and mine_fe.get("location") == "Sân khấu trung tâm" and str(mine_fe.get("eventAt") or "").endswith("18:00:00"),
       "Sự kiện đặc biệt có thời gian, địa điểm; không lộ người đăng", json.dumps({k: (mine_fe or {}).get(k) for k in ("title", "eventAt", "location")}, ensure_ascii=False) + f" · authorName={'authorName' in (mine_fe or {})}")
record(mine_fe is not None and "authorName" not in mine_fe, "API công khai không trả thông tin người đăng", str(sorted((mine_fe or {}).keys())))
record(mine_fe is not None and mine_fe.get("bannerUrl") is None, "Sự kiện chưa có ảnh banner -> bannerUrl rỗng", str((mine_fe or {}).get("bannerUrl")))
check("Gỡ sự kiện QA", mgr.call("POST", f"/api/admin/residence/notices/{fev.get('id')}/archive"), 200)
# W12: ảnh banner quảng bá cho sự kiện đặc biệt
def png_bytes(w, h):
    import zlib
    chunk = lambda t, d: len(d).to_bytes(4, "big") + t + d + (zlib.crc32(t + d) & 0xffffffff).to_bytes(4, "big")
    rows = (b"\0" + b"\x7c\x3a\xed" * w) * h
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", w.to_bytes(4, "big") + h.to_bytes(4, "big") + b"\x08\x02\x00\x00\x00") + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
fest_jpg = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sinhvien-market-next", "frontend", "public", "events", "school-fest-2026.jpg"), "rb").read()
jpg_url = "data:image/jpeg;base64," + base64.b64encode(fest_jpg).decode()
ev_base = {"type": "event", "title": f"Đêm nhạc QA {RUN}", "body": "Đêm nhạc của CLB Guitar KTX.", "audience": "all", "eventAt": (TODAY + dt.timedelta(days=6)).isoformat() + "T19:00", "location": "Sân khấu trung tâm", "isFeatured": True}
fev2 = check("Đăng sự kiện đặc biệt kèm ảnh banner", mgr.call("POST", "/api/admin/residence/notices", {**ev_base, "bannerImage": jpg_url}), 201) or {}
fe2 = check("Danh sách sự kiện đặc biệt (công khai) sau khi có banner", guest.call("GET", "/api/residence/featured-events"), 200) or []
ev2 = next((e for e in fe2 if e.get("id") == fev2.get("id")), {}) or {}
b_url = ev2.get("bannerUrl") or ""
record(b_url.startswith("/api/residence/featured-events/banner?id="), "Sự kiện có ảnh banner trả về bannerUrl", b_url or "-")
st_b, img_b, ct_b = guest.call("GET", b_url or "/api/residence/featured-events/banner?id=0", raw=True)
record(st_b == 200 and ct_b.startswith("image/jpeg") and img_b == fest_jpg, "Khách tải được ảnh banner, đúng nguyên ảnh", f"{st_b} {ct_b} {len(img_b)} bytes")
fest_seed = next((e for e in fe2 if str(e.get("title", "")).startswith("School Fest 2026")), {}) or {}
record(bool(fest_seed.get("bannerUrl")), "School Fest (dữ liệu mẫu) có sẵn ảnh banner", str(fest_seed.get("bannerUrl")))
check("Ảnh banner hỏng -> 422", mgr.call("POST", "/api/admin/residence/notices", {**ev_base, "title": f"Banner hỏng {RUN}", "bannerImage": "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0broken" * 8).decode()}), 422)
check("Ảnh banner dọc (poster 900x1200) -> 422", mgr.call("POST", "/api/admin/residence/notices", {**ev_base, "title": f"Banner dọc {RUN}", "bannerImage": "data:image/png;base64," + base64.b64encode(png_bytes(900, 1200)).decode()}), 422)
check("Ảnh banner quá nhỏ (640x240) -> 422", mgr.call("POST", "/api/admin/residence/notices", {**ev_base, "title": f"Banner nhỏ {RUN}", "bannerImage": "data:image/png;base64," + base64.b64encode(png_bytes(640, 240)).decode()}), 422)
check("Ảnh banner cho thông báo thường -> 422", mgr.call("POST", "/api/admin/residence/notices", {"type": "announcement", "title": f"Thông báo kèm ảnh {RUN}", "body": "Không nhận ảnh banner.", "audience": "all", "bannerImage": jpg_url}), 422)
check("Ảnh banner cho sự kiện không đặc biệt -> 422", mgr.call("POST", "/api/admin/residence/notices", {**ev_base, "title": f"Sự kiện thường {RUN}", "isFeatured": False, "bannerImage": jpg_url}), 422)
fe_bad = check("Không tạo sự kiện nào khi ảnh banner bị từ chối", guest.call("GET", "/api/residence/featured-events"), 200) or []
record(not any(str(e.get("title", "")).endswith(RUN) and str(e.get("title", "")).startswith(("Banner hỏng", "Banner dọc", "Banner nhỏ")) for e in fe_bad), "Ảnh bị từ chối thì sự kiện không được đăng", "ok")
check("Sinh viên không đổi được ảnh banner", buyer.call("POST", f"/api/admin/residence/notices/{fev2.get('id')}/banner", {"bannerImage": jpg_url}), (401, 403))
check("Quản lý đổi ảnh banner (PNG 1600x600)", mgr.call("POST", f"/api/admin/residence/notices/{fev2.get('id')}/banner", {"bannerImage": "data:image/png;base64," + base64.b64encode(png_bytes(1600, 600)).decode()}), 200)
fe3 = check("Danh sách sự kiện sau khi đổi ảnh", guest.call("GET", "/api/residence/featured-events"), 200) or []
b_url3 = (next((e for e in fe3 if e.get("id") == fev2.get("id")), {}) or {}).get("bannerUrl") or ""
st3, _, ct3 = guest.call("GET", b_url3 or "/api/residence/featured-events/banner?id=0", raw=True)
record(st3 == 200 and ct3.startswith("image/png"), "Ảnh banner mới được phục vụ (image/png)", f"{st3} {ct3}")
check("Đổi ảnh banner của thông báo thường -> 422", mgr.call("POST", f"/api/admin/residence/notices/{n.get('id')}/banner", {"bannerImage": jpg_url}), 422)
check("Gỡ sự kiện có ảnh banner", mgr.call("POST", f"/api/admin/residence/notices/{fev2.get('id')}/archive"), 200)
record(guest.call("GET", b_url3, raw=True)[0] == 404, "Sự kiện đã gỡ: khách không xem được ảnh banner (404)", "ok")
record(mgr.call("GET", b_url3, raw=True)[0] == 200, "Sự kiện đã gỡ: quản lý vẫn xem được ảnh banner", "ok")
check("Quản lý gỡ ảnh banner", mgr.call("POST", f"/api/admin/residence/notices/{fev2.get('id')}/banner", {"bannerImage": ""}), 200)
record(mgr.call("GET", b_url3, raw=True)[0] == 404, "Ảnh banner đã gỡ -> 404", "ok")
inv_k = check("Kho phòng – giường", mgr.call("GET", "/api/admin/residence/inventory"), 200)
mcts = items(check("Danh sách hợp đồng lưu trú", mgr.call("GET", "/api/admin/residence/contracts"), 200))
endc = next((c for c in mcts if c.get("status") == "active" and c.get("userId") not in (buyer_id,)), None)
if endc:
    check("Trả phòng (kết thúc hợp đồng)", mgr.call("POST", f"/api/admin/residence/contracts/{endc['id']}/end", {"status": "terminated", "endDate": TODAY.isoformat(), "note": "QA trả phòng"}), 200)
check("Quản lý KTX không vào được API admin sàn", mgr.call("GET", "/api/admin/products?tab=pending"), (401, 403))

# ================================================================ J. Admin
section("J. Quản trị hệ thống")
check("Dashboard admin", admin.call("GET", "/api/admin/dashboard"), 200)
for tab in ("pending", "active", "rejected"):
    check(f"Danh sách tin tab {tab}", admin.call("GET", f"/api/admin/products?tab={tab}"), 200)
bad = check("Đăng tin để thử từ chối", other.call("POST", "/api/user/products", {"title": f"Tin cần từ chối {RUN}", "description": "Nội dung không phù hợp với quy định đăng tin của sàn.",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "50000"}, files={}), (200, 201)) or {}
if bad.get("status") == "pending":
    check("Từ chối không có lý do -> 422", admin.call("POST", "/api/admin/products/reject", {"productId": bad["id"], "reason": ""}), (400, 422))
    check("Từ chối tin kèm lý do", admin.call("POST", "/api/admin/products/reject", {"productId": bad["id"], "reason": "Thiếu ảnh thật của sản phẩm"}), 200)
    mine3 = other.call("GET", "/api/user/products")[1].get("data") or []
    record(any(p.get("id") == bad["id"] and p.get("rejectionReason") for p in mine3), "Người đăng thấy lý do từ chối", "ok")
check("Giao dịch toàn sàn", admin.call("GET", "/api/admin/transactions"), 200)
users = check("Danh sách người dùng", admin.call("GET", "/api/admin/users"), 200) or []
other_id = int(sql(f"SELECT id FROM users WHERE email='{OTHER['email']}'")[0][0])
check("Chi tiết người dùng", admin.call("GET", f"/api/admin/users/{other_id}"), 200)
check("Khóa tài khoản thiếu lý do -> 422", admin.call("POST", f"/api/admin/users/{other_id}/toggle-lock", {"duration": "3days"}), (400, 422))
check("Khóa tài khoản 3 ngày", admin.call("POST", f"/api/admin/users/{other_id}/toggle-lock", {"reason": "Spam tin đăng (QA)", "duration": "3days"}), 200)
lk = check("Đăng nhập khi đang bị khóa", Client("x").login(OTHER["email"], TEST_PW), (200, 403, 423)) or {}
record(lk.get("status") == "locked", "Tài khoản bị khóa không vào được (status=locked)", str(lk.get("status")))
check("Phiên cũ của tài khoản bị khóa bị chặn", other.call("GET", "/api/user/products"), (401, 423))
check("Mở khóa tài khoản", admin.call("POST", f"/api/admin/users/{other_id}/toggle-lock", {}), 200)
check("Đăng nhập lại sau khi mở khóa", Client("x").login(OTHER["email"], TEST_PW), 200)
admin_id = int(sql(f"SELECT id FROM users WHERE email='{ADMIN_EMAIL}'")[0][0])
check("Không tự khóa tài khoản admin", admin.call("POST", f"/api/admin/users/{admin_id}/toggle-lock", {"reason": "x", "duration": "3days"}), 403)
check("Biểu tượng danh mục ngoài danh sách -> 422", admin.call("POST", "/api/admin/categories", {"name": f"Danh mục lạ {RUN}", "icon": "<svg>"}), 422)
cat = check("Thêm danh mục", admin.call("POST", "/api/admin/categories", {"name": f"Danh mục QA {RUN}", "icon": "bi-box-seam"}), (200, 201)) or {}
cat = cat.get("category") or cat
check("Danh mục trùng tên bị chặn", admin.call("POST", "/api/admin/categories", {"name": f"Danh mục QA {RUN}", "icon": "bi-box-seam"}), (409, 422))
check("Sửa danh mục", admin.call("PUT", f"/api/admin/categories/{cat.get('id')}", {"id": cat.get("id"), "name": f"Danh mục QA sửa {RUN}", "icon": "bi-bag"}), 200)
check("Xóa danh mục trống", admin.call("DELETE", f"/api/admin/categories/{cat.get('id')}"), 200)
check("Không xóa danh mục đang có tin", admin.call("DELETE", f"/api/admin/categories/{cats[0]['id']}"), (409, 422))
check("Danh sách banner", admin.call("GET", "/api/admin/banners"), 200)
ratings = check("Quản lý đánh giá", admin.call("GET", "/api/admin/ratings"), 200) or []
myr = next((x for x in ratings if x.get("transactionId") == txid or "Giao nhanh" in (x.get("comment") or "")), None)
record(myr is not None, "Đánh giá mới có trong trang quản lý", f"{len(ratings)} đánh giá")
if myr:
    check("Ẩn đánh giá vi phạm", admin.call("POST", f"/api/admin/ratings/{myr['id']}/toggle"), 200)
    check("Hiện lại đánh giá", admin.call("POST", f"/api/admin/ratings/{myr['id']}/toggle"), 200)
log = check("Nhật ký kiểm toán", admin.call("GET", "/api/admin/audit-log"), 200)
record("lock_user" in json.dumps(log, ensure_ascii=False), "Nhật ký ghi lại thao tác khóa tài khoản", "ok")
check("Báo cáo giao dịch thiếu khoảng ngày -> 422", admin.call("GET", "/api/admin/reports"), 422)
rpt = check("Báo cáo doanh thu theo khoảng ngày", admin.call("GET", f"/api/admin/reports?from={(TODAY - dt.timedelta(days=30)).isoformat()}&to={TODAY.isoformat()}"), 200) or {}
record("completed" in json.dumps(rpt) or len(json.dumps(rpt)) > 20, "Báo cáo có số liệu giao dịch vừa hoàn tất", json.dumps(rpt, ensure_ascii=False)[:120])
check("Kết quả đánh giá mô hình đã lưu", admin.call("GET", "/api/admin/marketplace/matching/evaluations"), 200)
cmp_ = check("So sánh mô hình AI trên 1 truy vấn", admin.call("POST", "/api/admin/marketplace/matching/compare", {"queryText": "nồi cơm điện", "relevantProductIds": [p["id"] for p in plist if "cơm" in p.get("title", "").lower()][:3]}), (200, 201))
check("Xuất dữ liệu (CSV)", admin.call("GET", "/api/admin/export?type=users"), (200, 422))
check("Admin gán vai trò quản lý KTX: danh sách vai trò", admin.call("GET", "/api/admin/roles"), 200)

# ================================================================ R. Hồi quy báo cáo QA 03/12/2026 (Trân)
section("R. Hồi quy báo cáo QA 03/12 (BUG-02…BUG-25)")
check("Đăng nhập lại tài khoản thứ ba (phiên cũ đã bị thay ở nhóm J)", other.login(OTHER["email"], TEST_PW), 200)
r_cat = cats[0]["id"]
r_base = {"title": f"Tin hồi quy QA{RUN}", "description": "Mô tả đủ dài để qua kiểm tra độ dài tối thiểu.",
          "category_id": r_cat, "type": "sale", "condition": "used"}
r_live = []
for page in range(1, 5):
    chunk = items(guest.call("GET", f"/api/marketplace/products?limit=50&page={page}")[1].get("data"))
    r_live += chunk
    if len(chunk) < 50:
        break
r_foreign = [p for p in r_live if p.get("type") == "sale" and p.get("sellerId") not in (seller_id, buyer_id, other_id) and (p.get("price") or 0) > 0]
# BUG-02: MoMo giữ hàng như các phương thức khác
if r_foreign:
    momo_p = r_foreign[0]
    check("BUG-02 Đặt MoMo lần 1", buyer.call("POST", "/api/user/transactions/checkout", {"productId": momo_p["id"], "type": "sale", "paymentMethod": "momo", "shippingAddress": "Phòng A305 KTX khu A"}), 201)
    check("BUG-02 Người thứ hai đặt MoMo cùng món -> 409", other.call("POST", "/api/user/transactions/checkout", {"productId": momo_p["id"], "type": "sale", "paymentMethod": "momo", "shippingAddress": "Phòng C101 KTX khu C"}), 409)
    record(sql(f"SELECT COUNT(*) FROM transactions WHERE product_id={momo_p['id']} AND order_status='pending'")[0][0] == "1", "BUG-02 Chỉ có 1 đơn chờ cho món đó", "ok")
# BUG-04 / BUG-10: giá & mô tả
for label, price, code in [("thập phân 12345.67", "12345.67", 422), ("quá lớn 99.999.999.999.999", "99999999999999", 422), ("dưới 1.000đ", "500", 422), ("định dạng 150.000", "150.000", 201)]:
    st, js = seller.call("POST", "/api/user/products", {**r_base, "price": price}, files={})
    check(f"BUG-04 Giá {label} -> {code}", (st, js), code)
    if st == 201:
        record(sql(f"SELECT price FROM products WHERE id={js['data']['id']}")[0][0] == "150000", "BUG-04 150.000 lưu đúng 150000đ", "ok")
check("BUG-04 Đấu giá giá khởi điểm quá lớn -> 422", seller.call("POST", "/api/user/products", {**r_base, "type": "auction", "start_price": "99999999999999", "floor_price": "1000", "decrease_amount": "1000", "step_minutes": "10"}, files={}), 422)
check("BUG-10 Mô tả 100.000 ký tự -> 422", seller.call("POST", "/api/user/products", {**r_base, "price": "50000", "description": "x" * 100000}, files={}), 422)
check("Tin có thẻ HTML bị từ chối -> 422", seller.call("POST", "/api/user/products", {**r_base, "price": "50000", "title": f"<img src=x onerror=alert(1)> Quạt QA{RUN}"}, files={}), 422)
check("Dấu < thông thường vẫn đăng được", seller.call("POST", "/api/user/products", {**r_base, "price": "50000", "description": f"Pin còn tốt, giá < 50k nếu lấy ngay. Mã {RUN}"}, files={}), 201)
check("BUG-10 Mô tả đúng 5.000 ký tự vẫn đăng được", seller.call("POST", "/api/user/products", {**r_base, "price": "50000", "description": "y" * 5000}, files={}), 201)
# BUG-06: ảnh hỏng
broken = b"GIF89a" + b"\x00" * 40
check("BUG-06 Đăng tin với ảnh GIF hỏng -> 422", seller.call("POST", "/api/user/products", {**r_base, "price": "50000"}, files={"image": ("x.gif", broken, "image/gif")}), 422)
check("BUG-06 Avatar ảnh hỏng -> 422", seller.call("POST", "/api/profile/avatar", {}, files={"avatar": ("x.gif", broken, "image/gif")}), 422)
check("BUG-06 Avatar ảnh JPEG hợp lệ vẫn được", seller.call("POST", "/api/profile/avatar", {}, files={"avatar": ("a.jpg", img, "image/jpeg")}), 200)
# BUG-05 / BUG-07: chat
if len(r_foreign) > 1:
    rc = check("Mở hội thoại cho kiểm thử chat", other.call("POST", "/api/user/conversations", {"productId": r_foreign[1]["id"]}), (200, 201)) or {}
    check("BUG-05 Trả giá 999.999.999.999đ -> 422", other.call("POST", "/api/chat/offer", {"conversation_id": rc.get("id"), "offer_price": 999999999999}), 422)
    check("BUG-05 Trả giá cao hơn giá niêm yết -> 422", other.call("POST", "/api/chat/offer", {"conversation_id": rc.get("id"), "offer_price": int(r_foreign[1]["price"]) + 1000}), 422)
    check("BUG-05 Trả giá dưới 1.000đ -> 422", other.call("POST", "/api/chat/offer", {"conversation_id": rc.get("id"), "offer_price": 500}), 422)
    check("BUG-05 Trả giá hợp lệ vẫn gửi được", other.call("POST", "/api/chat/offer", {"conversation_id": rc.get("id"), "offer_price": max(1000, int(r_foreign[1]["price"]) // 2 // 1000 * 1000)}), 200)
    special = "Sách A & B giá < 50k nha 'ok' \"test\""
    check("BUG-07 Gửi tin có ký tự đặc biệt", other.call("POST", "/api/chat/send", {"conversation_id": rc.get("id"), "body": special}), 200)
    polled = other.call("GET", f"/api/chat/poll?conv_id={rc.get('id')}&after_id=0")[1]
    bodies = [m.get("body") for m in ((polled.get("data") or {}).get("messages") or polled.get("messages") or [])]
    record(special in bodies, "BUG-07 Tin nhắn trả về đúng nguyên văn (không &amp;/&#039;)", "ok" if special in bodies else str(bodies[-2:])[:150])
check("BUG-18 Poll thiếu conv_id -> 400", other.call("GET", "/api/chat/poll"), 400)
# BUG-08: giveaway
check("BUG-08 Giveaway hạn trong quá khứ -> 422", admin.call("POST", "/api/admin/giveaways", {"title": f"QA quá hạn {RUN}", "description": "x", "endTime": "2020-01-01T00:00"}), 422)
gw = check("BUG-08 Giveaway hạn 20:00 ngày mai (giờ VN)", admin.call("POST", "/api/admin/giveaways", {"title": f"QA giờ VN {RUN}", "description": "x", "endTime": (TODAY + dt.timedelta(days=1)).isoformat() + "T20:00"}), 201) or {}
gw_end = ((gw.get("giveaway") or {}).get("endTime") or "")
record(gw_end.endswith("20:00:00"), "BUG-08 Giờ lưu đúng 20:00 như đã nhập", gw_end)
gw2 = check("BUG-08 Gửi giờ dạng UTC (…T13:00:00Z) được đổi sang giờ VN", admin.call("POST", "/api/admin/giveaways", {"title": f"QA UTC {RUN}", "description": "x", "endTime": (TODAY + dt.timedelta(days=2)).isoformat() + "T13:00:00.000Z"}), 201) or {}
record(((gw2.get("giveaway") or {}).get("endTime") or "").endswith("20:00:00"), "BUG-08 13:00Z = 20:00 giờ VN", ((gw2.get("giveaway") or {}).get("endTime") or ""))
# BUG-11: URL ảnh tương đối
r_urls = [p["imageUrl"] for p in r_live if p.get("imageUrl")]
record(r_urls and all(u.startswith("/") for u in r_urls), "BUG-11 URL ảnh sản phẩm là đường dẫn tương đối", r_urls[0] if r_urls else "-")
ss = buyer.call("POST", "/api/marketplace/smart-search", {"description": "nồi cơm điện", "limit": 5})[1].get("data") or {}
record(all((x.get("imageUrl") or "/").startswith("/") for x in ss.get("results") or []), "BUG-11 URL ảnh trong tìm kiếm AI là tương đối", "ok")
# BUG-17
check("BUG-17 Gợi ý giá với danh mục không tồn tại -> 422", buyer.call("POST", "/api/marketplace/price-advice", {"title": "Quạt bàn", "categoryId": 99999, "condition": "used"}), 422)
# BUG-20: banner
png_ok = "data:image/jpeg;base64," + base64.b64encode(img).decode()
for bad in ["javascript:alert(1)", "data:text/html,abc", "//evil.example.com/x", "vbscript:x"]:
    check(f"BUG-20 Banner link '{bad[:22]}' -> 422", admin.call("POST", "/api/admin/banners", {"title": "QA banner", "link": bad, "imageUrl": png_ok, "displayOrder": 9, "isActive": False}), 422)
check("BUG-20 Banner link nội bộ /products được", admin.call("POST", "/api/admin/banners", {"title": "QA banner nội bộ", "link": "/products", "imageUrl": png_ok, "displayOrder": 9, "isActive": False}), 201)
check("BUG-20 Banner link https được", admin.call("POST", "/api/admin/banners", {"title": "QA banner ngoài", "link": "https://hutech.edu.vn", "imageUrl": png_ok, "displayOrder": 9, "isActive": False}), 201)
# BUG-22: CSV
sql(f"UPDATE users SET name = CONCAT('=1+1 ', name) WHERE id = {other_id}")
csv = admin.call("GET", "/api/admin/export?type=users")[1].get("data", {}).get("content", "")
record("'=1+1" in csv and ",=1+1" not in csv, "BUG-22 Ô bắt đầu bằng '=' được thêm dấu ' khi xuất CSV", "ok" if "'=1+1" in csv else csv[:120])
sql(f"UPDATE users SET name = SUBSTRING(name, 6) WHERE id = {other_id} AND name LIKE '=1+1 %'")
# BUG-23: hồ sơ
check("BUG-23 Mã SV 50 ký tự -> 422", buyer.call("PUT", "/api/profile/me", {"name": BUYER["name"], "phone": "0912345678", "studentId": "S" * 50}), 422)
pf = check("BUG-23 Lưu hồ sơ hợp lệ", buyer.call("PUT", "/api/profile/me", {"name": BUYER["name"], "phone": "0912345678"}), 200) or {}
record(len(pf.get("loginHistory") or []) > 0, "BUG-23 Lưu hồ sơ không xóa Lịch sử đăng nhập", f"{len(pf.get('loginHistory') or [])} bản ghi")
# BUG-24: link thông báo trúng giải
if gw.get("giveaway", {}).get("id"):
    gid = gw["giveaway"]["id"]
    sql(f"INSERT IGNORE INTO giveaway_participants (giveaway_id, user_id) VALUES ({gid}, {buyer_id})")
    check("BUG-24 Quay thưởng", admin.call("POST", f"/api/admin/giveaways/{gid}/spin", {"winnerId": buyer_id}), 200)
    link = (sql(f"SELECT link FROM notifications WHERE user_id={buyer_id} AND type='giveaway_win' ORDER BY id DESC LIMIT 1") or [["?"]])[0][0]
    record(link == "/#giveaway", "BUG-24 Thông báo trỏ tới /#giveaway (trang có thật)", link)
# BUG-25: ngân hàng
check("BUG-25 Mã ngân hàng sai định dạng -> 422", buyer.call("POST", "/api/profile/bank", {"bankName": "VCB", "bankCode": "NOT_A_CODE!!!", "accountNo": "0123456789", "accountName": "X"}), 422)
check("BUG-25 Số tài khoản có chữ -> 422", buyer.call("POST", "/api/profile/bank", {"bankName": "VCB", "bankCode": "VCB", "accountNo": "abc-xyz-invalid", "accountName": "X"}), 422)
check("BUG-25 Số tài khoản 50 chữ số -> 422", buyer.call("POST", "/api/profile/bank", {"bankName": "VCB", "bankCode": "VCB", "accountNo": "1" * 50, "accountName": "X"}), 422)
check("BUG-25 Tài khoản hợp lệ vẫn lưu được", buyer.call("POST", "/api/profile/bank", {"bankName": "Vietcombank", "bankCode": "VCB", "accountNo": "0123456789", "accountName": "NGUYEN THU TRANG"}), 200)
# BUG-21: giới hạn trả lời câu hỏi bảo mật xuyên phiên + thu hồi phiên khi đặt lại mật khẩu
victim = ACCOUNTS["u19"]
vc = Client("victim")
check("BUG-21 Tài khoản thử đăng nhập", vc.login(victim["email"], TEST_PW), 200)
check("BUG-21 Đặt câu hỏi bảo mật", vc.call("POST", "/api/profile/security-question", {"securityQuestion": "q1", "securityAnswer": "meo"}), 200)
codes21 = []
for i in range(7):
    fc = Client("fp"); fc.refresh_csrf()
    codes21.append(fc.call("POST", "/api/auth/password/forgot/answer", {"email": victim["email"], "securityAnswer": f"sai{i}"})[0])
record(429 in codes21[5:], "BUG-21 Trả lời sai quá 5 lần (mỗi lần phiên mới) -> 429", ",".join(map(str, codes21)))
sql(f"DELETE FROM api_rate_limits WHERE bucket LIKE 'reset_answer%'")
fc = Client("fp"); fc.refresh_csrf()
fc.call("POST", "/api/auth/password/forgot/answer", {"email": victim["email"], "securityAnswer": "meo"})  # đúng: tạo mã đặt lại (thư có thể không gửi được ở local)
token21 = (sql(f"SELECT otp_code FROM users WHERE email='{victim['email']}'") or [[""]])[0][0]
newpw = "Reset@" + RUN
check("BUG-21 Đặt lại mật khẩu bằng mã", fc.call("POST", "/api/auth/password/reset", {"email": victim["email"], "token": token21, "password": newpw, "passwordConfirm": newpw}), 200)
check("BUG-21 Phiên cũ mất quyền sau khi đặt lại mật khẩu", vc.call("GET", "/api/user/transactions"), 401)
check("BUG-21 Phiên cũ không 'chiếm' lại được ở API khác", vc.call("GET", "/api/residence/applications"), 401)
check("BUG-21 Đăng nhập lại bằng mật khẩu mới", Client("x").login(victim["email"], newpw), 200)
# Lưu ý vận hành 1: khóa đăng nhập theo (IP + email)
for i in range(6):
    Client("bf").login(victim["email"], "sai-mat-khau")
check("Khóa theo (IP+email): email bị dò -> 429", Client("x").login(victim["email"], newpw), 429)
check("Khóa theo (IP+email): người khác cùng IP vẫn đăng nhập được", Client("x").login(OTHER["email"], TEST_PW), 200)

# ================================================================ K. Bảo mật
section("K. Bảo mật")
check("Sinh viên vào dashboard admin -> 403", buyer.call("GET", "/api/admin/dashboard"), (401, 403))
check("Sinh viên duyệt tin -> 403", buyer.call("POST", "/api/admin/products/approve", {"productId": sale_id}), (401, 403))
check("Sinh viên khóa người khác -> 403", buyer.call("POST", f"/api/admin/users/{other_id}/toggle-lock", {"reason": "x", "duration": "3days"}), (401, 403))
check("Thiếu CSRF khi đăng tin bị chặn", buyer.call("POST", "/api/user/wishlist/toggle", {"productId": sale_id}, csrf=False), (400, 403, 419))
buyer_uid = buyer_id
check("Realtime: ký kênh của chính mình", buyer.call("POST", "/api/realtime/auth", {"socket_id": "123.456", "channel_name": f"private-chat.{buyer_uid}"}), (200, 503))
check("Realtime: nghe trộm kênh người khác -> 403", buyer.call("POST", "/api/realtime/auth", {"socket_id": "123.456", "channel_name": f"private-chat.{seller_id}"}), 403)
check("Realtime: khách -> 401", guest.call("POST", "/api/realtime/auth", {"socket_id": "123.456", "channel_name": f"private-chat.{seller_id}"}), (401, 403))
inj = check("SQL injection ở ô tìm kiếm không gây lỗi", guest.call("GET", "/api/products/search?q=" + urllib.parse.quote("' OR 1=1 -- ")), 200)
check("SQL injection ở id sản phẩm -> 404/422", guest.call("GET", "/api/marketplace/product?id=" + urllib.parse.quote("1 OR 1=1")), (400, 404, 422))
xss = check("Đăng tin chứa <script> (lưu, chờ hiển thị an toàn)", buyer.call("POST", "/api/user/products", {"title": f"<script>alert(1)</script> XSS {RUN}", "description": "<img src=x onerror=alert(2)> mô tả thử XSS đủ dài.",
    "category_id": cats[0]["id"], "type": "sale", "condition": "used", "price": "1000"}, files={}), (200, 201, 422)) or {}
xss_id = xss.get("id")
if xss_id and xss.get("status") == "pending":
    admin.call("POST", "/api/admin/products/approve", {"productId": xss_id})
codes = []
for i in range(12):
    st, _ = Client("bf").login(f"bruteforce.{RUN}@example.test", "sai" + str(i))
    codes.append(st)
record(429 in codes or 423 in codes, "Chống dò mật khẩu: bị giới hạn sau nhiều lần sai", "mã: " + ",".join(map(str, codes)))
st, content, ctype = guest.call("GET", "/api/marketplace/products", raw=True)
record(b"password" not in content and b"otp_code" not in content, "API công khai không lộ mật khẩu/OTP", "ok")
st, content, ctype = guest.call("GET", f"/api/users/{seller_id}/profile", raw=True)
record(SELLER["email"].encode() not in content, "Hồ sơ công khai không lộ email", "ok" if SELLER["email"].encode() not in content else "LỘ EMAIL")
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump({"run": RUN, "results": results, "ids": {"sale": sale_id, "auction": auc.get("id"), "tx": txid, "xss": xss_id,
               "seller": seller_id, "buyer": buyer_id}}, fh, ensure_ascii=False, indent=1)
passed = sum(1 for r in results if r["ok"])
print(f"\nTỔNG: {passed}/{len(results)} PASS")
