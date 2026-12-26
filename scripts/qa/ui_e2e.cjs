// Kiểm thử giao diện thật bằng trình duyệt (W10–11): thao tác như người dùng, dò lỗi mọi trang
// theo 4 vai trò, kiểm tra hiển thị trên điện thoại 390px, XSS, và chụp màn hình cho báo cáo.
// node ui_e2e.cjs <frontend_dir> <base_url> <test_password_file> <accounts.json> <image.jpg> <out_dir>
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const MYSQL = (process.env.MYSQL_CMD || "mysql -h127.0.0.1 -P3307 -uroot --default-character-set=utf8mb4").split(" ").concat(["sinhvien_market_demo"]);
const { createRequire } = require("module");
const req = createRequire(path.join(process.argv[2], "package.json"));
const { chromium } = req("@playwright/test");
const [, , , BASE, PWFILE, ACCOUNTS, IMAGE, OUT] = process.argv;
const PW = fs.readFileSync(PWFILE, "utf8").trim();
const ACC = Object.fromEntries(JSON.parse(fs.readFileSync(ACCOUNTS, "utf8")).map((a) => [a.key, a]));
const ADMIN = "qa.admin@example.test";
const MANAGER = "quanly.ktx@example.com";
const SHOTS = path.join(OUT, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
let group = "?";
const RUN = Date.now().toString().slice(-6);

function record(ok, name, detail = "") {
  results.push({ group, name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(`  ${ok ? "PASS" : "FAIL"} ${name}${detail ? "  -> " + String(detail).slice(0, 200) : ""}`);
}
async function step(name, fn) {
  try {
    const detail = await fn();
    record(true, name, detail ?? "");
  } catch (e) {
    record(false, name, String(e.message || e).split("\n")[0]);
  }
}
function watch(page, issues) {
  page.on("pageerror", (e) => issues.push("JS: " + String(e.message).slice(0, 160)));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource: the server responded with a status of (401|403|404|409|422)/.test(m.text()))
      issues.push("console: " + m.text().slice(0, 160));
  });
  page.on("response", (r) => {
    if (r.url().includes("/api/") && r.status() >= 500) issues.push(`api ${r.status()}: ${r.url().replace(BASE, "").slice(0, 90)}`);
  });
}
async function apiLogin(ctx, email, role = "student") {
  const c = await (await ctx.request.get(BASE + "/api/auth/csrf")).json();
  const r = await ctx.request.post(BASE + "/api/auth/login", {
    data: { email, password: PW, role },
    headers: { "X-CSRF-Token": c.data.token },
  });
  const body = await r.json();
  return body.data?.csrfToken || (await (await ctx.request.get(BASE + "/api/auth/csrf")).json()).data.token;
}
async function api(ctx, token, method, url, data) {
  const r = await ctx.request.fetch(BASE + url, { method, data, headers: { "X-CSRF-Token": token } });
  const body = await r.json().catch(() => ({}));
  if (r.status() >= 400) throw new Error(`${method} ${url} -> ${r.status()} ${body.error?.message || ""}`);
  return body.data;
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: false });

(async () => {
  const browser = await chromium.launch();

  // ------------------------------------------------------------ 1. Luồng thật trên giao diện
  group = "UI-1. Đăng nhập & đăng tin qua form";
  console.log("\n=== " + group + " ===");
  const sellerCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const sp = await sellerCtx.newPage();
  const spIssues = [];
  watch(sp, spIssues);
  await step("Trang chủ tải được", async () => {
    await sp.goto(BASE + "/", { waitUntil: "networkidle" });
    await shot(sp, "01-trang-chu");
  });
  await step("Trang Sản phẩm hiển thị ảnh thật (ảnh tải thành công)", async () => {
    await sp.goto(BASE + "/products", { waitUntil: "networkidle" });
    for (let y = 0; y < 8; y++) { await sp.mouse.wheel(0, 900); await sp.waitForTimeout(250); }
    await sp.waitForLoadState("networkidle");
    await sp.waitForTimeout(800);
    const stat = await sp.$$eval("img[src*='/products/image']", (a) => [a.length, a.filter((i) => i.complete && i.naturalWidth > 0).length]);
    await shot(sp, "01b-san-pham");
    if (stat[1] < 20) throw new Error(`chỉ ${stat[1]}/${stat[0]} ảnh tải được`);
    return `${stat[1]}/${stat[0]} ảnh tải thành công`;
  });
  await step("Trang Sản phẩm: nút 'Xem thêm' tải đủ mọi tin đang bán", async () => {
    // Regression: the list used to stop at the first 50 listings with no way to see the rest.
    const meta = (await (await sellerCtx.request.get(BASE + "/api/marketplace/products?limit=50")).json()).meta;
    const total = meta && meta.total;
    if (!(total > 50)) throw new Error(`cần >50 tin để kiểm tra, API báo total=${total}`);
    await sp.goto(BASE + "/products", { waitUntil: "networkidle" });
    const cards = sp.locator("[data-testid='product-list'] > *");
    await cards.first().waitFor({ timeout: 15000 });
    const subtitle = await sp.getByText(/Đang hiển thị \d+ \/ \d+ sản phẩm/).textContent();
    if (!subtitle.includes(`50 / ${total}`)) throw new Error(`dòng tổng số sai: "${subtitle}"`);
    const more = sp.getByTestId("load-more-products");
    let clicks = 0;
    while (await more.isVisible()) {
      const before = await cards.count();
      await more.click();
      await sp.waitForFunction(
        (n) => document.querySelectorAll("[data-testid='product-list'] > *").length > n,
        before,
        { timeout: 15000 },
      );
      if (++clicks > 10) throw new Error("bấm 'Xem thêm' quá 10 lần");
    }
    const shown = await cards.count();
    if (shown !== total) throw new Error(`hiện ${shown}/${total} tin sau ${clicks} lần bấm`);
    await shot(sp, "01c-xem-them");
    return `${shown}/${total} tin sau ${clicks} lần bấm 'Xem thêm'`;
  });
  await step("Đăng nhập sai mật khẩu báo lỗi", async () => {
    await sp.goto(BASE + "/login", { waitUntil: "networkidle" });
    await sp.locator("#email").fill(ACC.u04.email);
    await sp.locator("#password").fill("sai-mat-khau");
    await sp.locator("button[type=submit]").first().click();
    await sp.getByText(/không chính xác|sai/i).first().waitFor({ timeout: 10000 });
  });
  await step("Đăng nhập vẫn được khi phiên PHP đổi lúc trang đang mở (token CSRF cũ)", async () => {
    // Regression: the tab kept its first CSRF token, so after a server restart / idle expiry /
    // logout the form only showed "Token bảo mật không hợp lệ hoặc đã hết hạn" until a reload.
    const ctx = await browser.newContext();
    try {
      const p = await ctx.newPage();
      await p.goto(BASE + "/login", { waitUntil: "networkidle" });
      await p.locator("#email").fill(ACC.u04.email);
      await p.locator("#password").fill("sai-mat-khau-qa");
      await p.locator("button[type=submit]").first().click();
      await p.waitForTimeout(1500);
      await ctx.clearCookies();
      await p.locator("#password").fill(PW);
      await p.locator("button[type=submit]").first().click();
      await p.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 20000 });
      return "đăng nhập thành công sau khi mất phiên: " + p.url().replace(BASE, "");
    } finally {
      await ctx.close();
    }
  });
  await step("Đăng nhập qua form", async () => {
    await sp.locator("#email").fill(ACC.u04.email);
    await sp.locator("#password").fill(PW);
    await sp.locator("button[type=submit]").first().click();
    await sp.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 20000 });
    return sp.url().replace(BASE, "");
  });
  const title = `Máy tính Casio fx-580 QA${RUN}`;
  await step("Đăng tin bán có ảnh qua form", async () => {
    await sp.goto(BASE + "/products/create", { waitUntil: "networkidle" });
    await sp.getByPlaceholder(/Giáo trình Giải tích/).fill(title);
    await sp.getByPlaceholder(/Mô tả tình trạng/).fill("Máy tính Casio fx-580VN X còn bảo hành, đủ chức năng thi đại học. Giao tại KTX khu B.");
    const cat = sp.locator("select").first();
    await cat.selectOption({ index: 1 });
    await sp.locator("input[type=number]").first().fill("350000");
    await sp.locator('input[type=file][accept*="gif"]').setInputFiles(IMAGE);
    await shot(sp, "02-dang-tin");
    await sp.getByRole("button", { name: /Đăng tin/ }).click();
    await sp.waitForURL(/my-listings/, { timeout: 70000 }); // AI moderation may be slow when Gemini is busy
    await sp.getByText(title).first().waitFor({ timeout: 10000 });
    await shot(sp, "03-tin-cua-toi");
    return "chuyển tới Tin của tôi, thấy tin mới";
  });
  await step("Form chặn tiêu đề quá ngắn (kiểm tra phía trình duyệt)", async () => {
    await sp.goto(BASE + "/products/create", { waitUntil: "networkidle" });
    await sp.getByPlaceholder(/Giáo trình Giải tích/).fill("ab");
    await sp.getByRole("button", { name: /Đăng tin/ }).click();
    await sp.waitForTimeout(800);
    if (!/products\/create/.test(sp.url())) throw new Error("form vẫn gửi đi");
    const valid = await sp.getByPlaceholder(/Giáo trình Giải tích/).evaluate((el) => el.validity.valid);
    if (valid) throw new Error("ô tiêu đề vẫn hợp lệ");
  });

  // ------------------------------------------------------------ 2. Tìm kiếm AI trên giao diện
  group = "UI-2. Tìm kiếm AI";
  console.log("\n=== " + group + " ===");
  await step("Tìm kiếm AI 'nồi cơm điện cho phòng ký túc xá'", async () => {
    await sp.goto(BASE + "/products", { waitUntil: "networkidle" });
    const box = sp.getByRole("searchbox").or(sp.getByPlaceholder(/Tìm|tìm/)).first();
    await box.fill("nồi cơm điện cho phòng ký túc xá");
    await box.press("Enter");
    // Wait for the real result cards, not any "Nồi cơm điện" text on the page (24/12: the old wait matched
    // too early and the screenshot caught the loading skeleton).
    const results = sp.getByTestId("smart-results");
    await results.getByText(/Nồi cơm điện/i).first().waitFor({ timeout: 25000 });
    await sp.waitForTimeout(1500);
    await shot(sp, "04-tim-kiem-ai");
    const n = await results.locator(":scope > *").count();
    return `kết quả có 'Nồi cơm điện' (${n} thẻ)`;
  });

  // ------------------------------------------------------------ 3. Báo cáo tin đăng
  group = "UI-3. Báo cáo tin vi phạm";
  console.log("\n=== " + group + " ===");
  const list = await (await sellerCtx.request.get(BASE + "/api/marketplace/products?limit=50")).json();
  const meId = (await (await sellerCtx.request.get(BASE + "/api/auth/me")).json()).data.id;
  const foreign = list.data.find((p) => p.sellerId !== meId);
  await step("Mở form báo cáo, gửi và nhận xác nhận", async () => {
    await sp.goto(`${BASE}/products/${foreign.id}`, { waitUntil: "networkidle" });
    await sp.getByRole("button", { name: /Báo cáo tin đăng/ }).click();
    await sp.getByRole("form", { name: /Báo cáo tin đăng/ }).locator("select").selectOption({ label: "Lừa đảo / giả mạo" });
    await sp.getByPlaceholder(/Nêu rõ điểm vi phạm/).fill("Ảnh lấy trên mạng, người bán yêu cầu chuyển khoản trước rồi chặn liên lạc.");
    await shot(sp, "05-bao-cao-tin");
    await sp.getByRole("button", { name: /Gửi báo cáo/ }).click();
    await sp.getByText(/Đã gửi báo cáo/).waitFor({ timeout: 10000 });
  });
  await step("Gửi báo cáo lần 2 báo trùng", async () => {
    await sp.reload({ waitUntil: "networkidle" });
    await sp.getByRole("button", { name: /Báo cáo tin đăng/ }).click();
    await sp.getByPlaceholder(/Nêu rõ điểm vi phạm/).fill("Gửi lại báo cáo cho cùng một tin đăng.");
    await sp.getByRole("button", { name: /Gửi báo cáo/ }).click();
    await sp.getByText(/đã báo cáo tin này/i).waitFor({ timeout: 10000 });
  });
  await step("Không hiện nút báo cáo trên tin của chính mình", async () => {
    const mine = list.data.find((p) => p.sellerId === meId);
    if (!mine) return "bỏ qua (không có tin)";
    await sp.goto(`${BASE}/products/${mine.id}`, { waitUntil: "networkidle" });
    if (await sp.getByRole("button", { name: /Báo cáo tin đăng/ }).count()) throw new Error("vẫn hiện nút");
  });

  // ------------------------------------------------------------ 4. Đánh giá người bán
  group = "UI-4. Mua hàng & đánh giá người bán";
  console.log("\n=== " + group + " ===");
  const buyerCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const btok = await apiLogin(buyerCtx, ACC.u05.email);
  const stok = await apiLogin(sellerCtx, ACC.u04.email);
  const target = list.data.find((p) => p.sellerId === meId && p.type === "sale");
  let txId;
  await step("Chuẩn bị giao dịch hoàn tất (API)", async () => {
    const tx = await api(buyerCtx, btok, "POST", "/api/user/transactions/checkout", { productId: target.id, type: "sale", paymentMethod: "cod", shippingAddress: "Phòng A203 KTX khu A" });
    txId = tx.id;
    await api(sellerCtx, stok, "POST", "/api/user/transactions/status", { id: txId, status: "shipping" });
    await api(sellerCtx, stok, "POST", "/api/user/transactions/status", { id: txId, status: "delivered" });
    return `giao dịch #${txId}`;
  });
  const bp = await buyerCtx.newPage();
  const bpIssues = [];
  watch(bp, bpIssues);
  await step("Người mua bấm 'Xác nhận đã nhận' trên giao diện", async () => {
    await bp.goto(BASE + "/transactions", { waitUntil: "networkidle" });
    await bp.getByRole("button", { name: /Xác nhận đã nhận/ }).first().click();
    await bp.getByText(/Đã cập nhật trạng thái/).waitFor({ timeout: 10000 });
  });
  await step("Gửi đánh giá khi chưa chọn sao bị nhắc", async () => {
    const form = bp.getByRole("form", { name: "Đánh giá người bán" }).first();
    await form.getByRole("button", { name: /Gửi đánh giá/ }).click();
    await form.getByText("Hãy chọn số sao.").waitFor({ timeout: 5000 });
  });
  await step("Chọn 4 sao + nhận xét, gửi đánh giá", async () => {
    const form = bp.getByRole("form", { name: "Đánh giá người bán" }).first();
    await form.getByRole("radio", { name: "4 sao" }).click();
    await form.getByLabel("Nhận xét").fill("Người bán thân thiện, giao đúng hẹn.");
    await shot(bp, "06-danh-gia-nguoi-ban");
    await form.getByRole("button", { name: /Gửi đánh giá/ }).click();
    await bp.getByText(/Bạn đã đánh giá người bán 4/).first().waitFor({ timeout: 10000 });
  });
  await step("Hồ sơ người bán hiển thị đánh giá mới", async () => {
    await bp.goto(`${BASE}/users/${meId}`, { waitUntil: "networkidle" });
    await bp.getByText(/giao đúng hẹn/).first().waitFor({ timeout: 10000 });
    await shot(bp, "07-ho-so-nguoi-ban");
  });

  // ------------------------------------------------------------ 5. XSS
  group = "UI-5. An toàn hiển thị (XSS)";
  console.log("\n=== " + group + " ===");
  const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const atok = await apiLogin(adminCtx, ADMIN, "admin");
  let dialog = false;
  sp.on("dialog", (d) => { dialog = true; d.dismiss(); });
  await step("Tin chứa mã HTML/JS bị chặn ngay khi đăng (không phụ thuộc AI)", async () => {
    const created = await sellerCtx.request.post(BASE + "/api/user/products", {
      headers: { "X-CSRF-Token": stok },
      multipart: { title: `<img src=x onerror="window.__xss=1"> XSS QA${RUN}`, description: "<script>window.__xss=2</script> mô tả thử nghiệm XSS đủ dài", category_id: String(list.data[0].categoryId), type: "sale", condition: "used", price: "10000" },
    });
    const body = await created.json();
    if (created.status() !== 422) throw new Error(`HTTP ${created.status()}, trạng thái ${body.data?.status}`);
    return "HTTP 422: " + (body.error?.message ?? "");
  });
  await step("Tiêu đề sản phẩm chứa HTML hiển thị nguyên văn, không thực thi", async () => {
    const victim = list.data.find((p) => p.sellerId !== meId && p.id !== foreign.id);
    const payload = '<img src=x onerror="window.__xss=1"> ';
    execFileSync(MYSQL[0], [...MYSQL.slice(1), "-e", `UPDATE products SET title = CONCAT('${payload}', title) WHERE id = ${victim.id}`]);
    let flag, literal;
    try {
      await sp.goto(`${BASE}/products/${victim.id}`, { waitUntil: "networkidle" });
      flag = await sp.evaluate(() => window.__xss);
      literal = await sp.getByText('<img src=x onerror="window.__xss=1">').first().isVisible();
      await shot(sp, "22-xss-hien-thi-an-toan");
    } finally {
      // Put the real title back so the demo catalog is not left showing the test payload.
      execFileSync(MYSQL[0], [...MYSQL.slice(1), "-e", `UPDATE products SET title = SUBSTRING(title, ${payload.length + 1}) WHERE id = ${victim.id} AND title LIKE '${payload}%'`]);
    }
    if (flag || dialog) throw new Error("script đã chạy!");
    if (!literal) throw new Error("không thấy chuỗi HTML hiển thị dạng chữ");
    return "hiển thị dạng chữ, không chạy";
  });
  await step("Tin nhắn chat chứa HTML không thực thi", async () => {
    const buyerId = (await (await buyerCtx.request.get(BASE + "/api/auth/me")).json()).data.id;
    const other = list.data.find((p) => p.sellerId !== buyerId && p.sellerId !== meId);
    const conv = await api(buyerCtx, btok, "POST", "/api/user/conversations", { productId: other.id });
    await api(buyerCtx, btok, "POST", "/api/chat/send", { conversation_id: conv.id, body: '<img src=x onerror="window.__xss=3"> chào bạn' });
    await bp.goto(`${BASE}/chat/${conv.id}`, { waitUntil: "networkidle" });
    await bp.waitForTimeout(800);
    const flag = await bp.evaluate(() => window.__xss);
    if (flag) throw new Error("script trong tin nhắn đã chạy!");
    // The local `php -S` server is single-threaded: the AI auto-reply (Gemini, up to ~30 s)
    // runs after the send response and delays the chat poll. Apache serves it in parallel.
    await bp.getByText(/chào bạn/).first().waitFor({ timeout: 45000 });
    return "tin nhắn hiển thị an toàn";
  });

  // ------------------------------------------------------------ 6. Dò lỗi mọi trang theo vai trò
  group = "UI-6. Dò lỗi toàn bộ trang (4 vai trò)";
  console.log("\n=== " + group + " ===");
  // Passed without the leading "/" (Git Bash would turn "/x" into a Windows path).
  const ADMIN_ENTRY = "/" + (process.env.QA_ADMIN_LOGIN_PATH || "admin-login").replace(/^\/+/, "");
  const PUBLIC = ["/", "/login", ADMIN_ENTRY, "/register", "/forgot-password", "/products", "/leaderboard", `/products/${foreign.id}`];
  const STUDENT = ["/dashboard", "/profile", "/products", "/products/create", "/my-listings", "/wishlist", "/notifications", "/chat", "/transactions", "/rewards", `/users/${meId}`,
    "/requests", "/residence", "/residence/announcements", "/residence/assistant", "/residence/finance", "/residence/services", "/rentals", "/marketplace/matching"];
  const MANAGER_R = ["/admin/residence", "/admin/residence/dashboard", "/admin/residence/finance", "/admin/residence/operations", "/residence/services"];
  const ADMIN_R = ["/admin", "/admin/products", "/admin/categories", "/admin/banners", "/admin/users", "/admin/reports", "/admin/system-reports", "/admin/ratings",
    "/admin/giveaways", "/admin/audit-log", "/admin/residence", "/admin/marketplace/matching"];
  const mgrCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  await apiLogin(mgrCtx, MANAGER);
  const guestCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const studentCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  await apiLogin(studentCtx, ACC.u02.email);
  const shotsFor = { "/residence/finance": "08-ktx-hoa-don-sv", "/residence/services": "09-ktx-sua-chua", "/residence/assistant": "10-tro-ly-noi-quy",
    "/admin/residence/finance": "11-ql-tai-chinh", "/admin/residence/dashboard": "12-ql-dashboard", "/admin/residence/operations": "13-ql-van-hanh",
    "/admin": "14-admin-dashboard", "/admin/system-reports": "15-admin-bao-cao", "/admin/ratings": "16-admin-danh-gia", "/admin/marketplace/matching": "17-admin-so-sanh-mo-hinh",
    "/rentals": "18-mat-bang", "/chat": "19-tin-nhan", "/requests": "20-nhu-cau" };
  const crawl = [];
  for (const [label, ctx, routes] of [["khách", guestCtx, PUBLIC], ["sinh viên", studentCtx, STUDENT], ["quản lý KTX", mgrCtx, MANAGER_R], ["admin", adminCtx, ADMIN_R]]) {
    let bad = 0;
    for (const route of routes) {
      const page = await ctx.newPage();
      const issues = [];
      watch(page, issues);
      try {
        await page.goto(BASE + route, { waitUntil: "networkidle", timeout: 90000 });
        await page.waitForTimeout(600);
        const body = await page.locator("body").innerText();
        if (/Unhandled Runtime Error|Application error|This page could not be found/i.test(body)) issues.push("UI hiển thị lỗi");
        if (shotsFor[route] && label !== "khách") await shot(page, shotsFor[route]);
      } catch (e) {
        issues.push("NAV: " + String(e.message).split("\n")[0]);
      }
      const u = [...new Set(issues)];
      crawl.push({ label, route, final: page.url().replace(BASE, ""), issues: u });
      if (u.length) { bad++; console.log(`     ! [${label}] ${route}: ${u.join(" | ")}`); }
      await page.close();
    }
    record(bad === 0, `Vai trò ${label}: ${routes.length} trang không lỗi JS/API 5xx`, bad ? `${bad} trang có vấn đề` : "");
  }
  await step("Sinh viên bị chặn khỏi trang quản trị", async () => {
    const page = await studentCtx.newPage();
    await page.goto(BASE + "/admin/users", { waitUntil: "networkidle" });
    const text = await page.locator("body").innerText();
    const blocked = !/\/admin\/users/.test(page.url()) || /không có quyền|Không thể truy cập|chỉ dành cho|403/i.test(text);
    await page.close();
    if (!blocked) throw new Error("vẫn xem được trang admin");
    return "hiện thông báo: Không thể truy cập cổng quản trị";
  });

  // ------------------------------------------------------------ 7. Điện thoại 390px
  group = "UI-7. Giao diện điện thoại 390px";
  console.log("\n=== " + group + " ===");
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await apiLogin(mobile, ACC.u02.email);
  const MOBILE = ["/", "/products", "/nearby", `/products/${foreign.id}`, "/products/create", "/transactions", "/chat", "/residence", "/residence/finance", "/residence/services", "/profile", "/requests"];
  const overflow = [];
  for (const route of MOBILE) {
    const page = await mobile.newPage();
    await page.goto(BASE + route, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    if (w > 392) overflow.push(`${route} (${w}px)`);
    if (route === "/products" || route === "/residence/finance") await shot(page, "21-mobile" + route.replace(/\//g, "-"));
    await page.close();
  }
  record(overflow.length === 0, `${MOBILE.length} trang không tràn ngang ở 390px`, overflow.join(", "));

  // ------------------------------------------------------------ 8. Trợ lý trả giá AI
  group = "UI-8. Trợ lý trả giá AI";
  console.log("\n=== " + group + " ===");
  const fresh = await (await sellerCtx.request.get(BASE + "/api/marketplace/products?limit=50")).json();
  const negotiable = fresh.data.find((p) => p.sellerId === meId && p.type === "sale" && p.price > 0);
  await step("Người mua mở trợ lý trả giá trên trang sản phẩm", async () => {
    await bp.goto(`${BASE}/products/${negotiable.id}`, { waitUntil: "networkidle" });
    await bp.getByRole("button", { name: /Trợ lý trả giá AI/ }).click();
    const panel = bp.getByRole("region", { name: "Trợ lý trả giá AI" });
    await panel.getByText(/Khoảng giá hợp lý/).waitFor({ timeout: 60000 });
    await panel.getByTestId("price-attribution").waitFor({ timeout: 5000 });
    await panel.scrollIntoViewIfNeeded();
    await shot(bp, "23-tro-ly-tra-gia");
    return (await panel.getByTestId("suggested-offer").innerText()).trim();
  });
  await step("Bấm 'Nhắn người bán' -> chat mở sẵn mức giá và lời nhắn", async () => {
    const offer = (await bp.getByTestId("suggested-offer").innerText()).replace(/\D/g, "");
    await bp.getByRole("button", { name: /Nhắn người bán với mức/ }).click();
    await bp.waitForURL(/\/chat\/\d+/, { timeout: 20000 });
    await bp.getByLabel("Giá đề nghị").waitFor();
    await bp.waitForFunction((v) => document.querySelector("input[aria-label='Giá đề nghị']")?.value === v, offer, { timeout: 10000 });
    const draft = await bp.getByLabel("Nội dung tin nhắn").inputValue();
    if (!draft) throw new Error("ô tin nhắn trống");
    await bp.getByText("Đang tải tin nhắn...").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    await shot(bp, "24-chat-dien-san-de-nghi");
    return `đề nghị ${offer}đ, lời nhắn: ${draft.slice(0, 60)}…`;
  });
  await step("Người bán bấm 'Gợi ý giá bán (AI)' khi đăng tin", async () => {
    await sp.goto(BASE + "/products/create", { waitUntil: "networkidle" });
    await sp.getByPlaceholder(/Giáo trình Giải tích/).fill("Nồi cơm điện mini 1L");
    await sp.locator("select").first().selectOption({ label: negotiable.categoryName });
    // The photo comes before the price: the AI scans it first.
    await sp.locator("main input[type=file]").first().setInputFiles(IMAGE);
    await sp.getByRole("button", { name: /Gợi ý giá bán/ }).click();
    const box = sp.getByTestId("price-suggestion");
    await box.waitFor({ timeout: 80000 });
    await box.scrollIntoViewIfNeeded();
    await shot(sp, "25-goi-y-gia-ban");
    const price = await sp.locator("input[type=number]").first().inputValue();
    const source = (await box.getByTestId("price-attribution").innerText().catch(() => "")).trim();
    const scanned = await box.getByTestId("price-image-scan").count();
    if (price && !source.includes("Nguồn:")) throw new Error("thiếu dòng nguồn định giá");
    return price ? `giá điền sẵn ${price}đ · ${scanned ? "đã quét ảnh" : "không quét được ảnh"} · ${source.slice(0, 110)}` : "không có dữ liệu so sánh (giá để trống)";
  });

  // ------------------------------------------------------------ 9. Bán kính & điểm hẹn
  group = "UI-9. Đồ cũ quanh bạn & điểm hẹn an toàn";
  console.log("\n=== " + group + " ===");
  await step("Trang 'Đồ cũ quanh bạn' liệt kê món kèm khoảng cách", async () => {
    await bp.goto(BASE + "/nearby", { waitUntil: "networkidle" });
    const cards = bp.locator("[data-testid^='nearby-']");
    await cards.first().waitFor({ timeout: 20000 });
    const n1 = await cards.count();
    await bp.getByRole("radio", { name: "1 km" }).click();
    await bp.waitForLoadState("networkidle");
    const badge = (await cards.first().innerText()).match(/~([\d.]+) km/);
    await shot(bp, "26-do-cu-quanh-ban");
    if (!badge) throw new Error("không thấy khoảng cách trên thẻ");
    return `${n1} món trong 2 km; món đầu ~${badge[1]} km`;
  });
  await step("Bản đồ OpenStreetMap: tòa KTX có đồ + điểm hẹn, bấm tòa để lọc, có chỉ đường đi bộ", async () => {
    await bp.getByTestId("campus-map").locator(".leaflet-marker-icon").first().waitFor({ timeout: 20000 });
    const near = (await (await buyerCtx.request.get(BASE + "/api/marketplace/nearby?radiusKm=1")).json()).data;
    const nb = await bp.locator("[data-testid^='map-building-']:not([data-testid*='popup'])").count();
    const np = await bp.locator("[data-testid^='map-point-']:not([data-testid*='popup'])").count();
    if (nb !== near.buildings.length || np !== near.mapPoints.length) {
      throw new Error(`marker tòa ${nb}/${near.buildings.length}, điểm hẹn ${np}/${near.mapPoints.length}`);
    }
    const target = near.buildings[near.buildings.length - 1];
    await bp.getByTestId(`map-building-${target.id}`).click();
    await bp.getByTestId(`map-building-popup-${target.id}`).getByRole("button").click();
    await bp.getByTestId("campus-building-filter").waitFor();
    const shown = await bp.locator("a[data-testid^='nearby-']").count();
    if (shown !== target.itemCount) throw new Error(`lọc ${target.name}: ${shown} thẻ, cần ${target.itemCount}`);
    const pt = near.mapPoints[0];
    await bp.getByTestId(`map-point-${pt.id}`).click();
    const href = await bp.getByTestId(`map-point-popup-${pt.id}`).getByRole("link").getAttribute("href");
    if (!/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=[\d.]+%2C[\d.]+&travelmode=walking$/.test(href ?? "")) {
      throw new Error("link chỉ đường sai: " + href);
    }
    await shot(bp, "26b-ban-do-gan-toi");
    await bp.getByRole("button", { name: /Xem tất cả/ }).click();
    return `${nb} tòa, ${np} điểm hẹn; lọc ${target.name}: ${shown} món; chỉ đường đi bộ OK`;
  });
  await step("Dùng vị trí hiện tại ở xa (~2.8 km) -> không có món trong 1 km", async () => {
    await buyerCtx.grantPermissions(["geolocation"], { origin: BASE });
    await buyerCtx.setGeolocation({ latitude: 10.875, longitude: 106.78 });
    await bp.getByRole("button", { name: /Dùng vị trí hiện tại/ }).click();
    await bp.getByText(/Chưa có món nào trong 1 km/).waitFor({ timeout: 15000 });
    await bp.getByRole("radio", { name: "5 km" }).click();
    await bp.locator("[data-testid^='nearby-']").first().waitFor({ timeout: 15000 });
    return "1 km: 0 món; 5 km: có món";
  });
  await step("Trang sản phẩm gợi ý điểm hẹn, bấm 'Hẹn ở đây' -> chat có sẵn lời nhắn", async () => {
    const near = await (await buyerCtx.request.get(BASE + "/api/marketplace/nearby?radiusKm=1")).json();
    const target = near.data.items.find((x) => x.buildingName === "Tòa A") ?? near.data.items[0];
    await bp.goto(`${BASE}/products/${target.id}`, { waitUntil: "networkidle" });
    await bp.getByRole("button", { name: /Gợi ý điểm hẹn/ }).click();
    const panel = bp.getByRole("region", { name: "Điểm hẹn an toàn" });
    await panel.locator("[data-testid^='meeting-point-']").first().waitFor({ timeout: 15000 });
    await panel.scrollIntoViewIfNeeded();
    await shot(bp, "27-diem-hen-an-toan");
    const first = (await panel.locator("[data-testid^='meeting-point-'] p").first().innerText()).trim();
    await panel.getByRole("button", { name: /Hẹn ở đây/ }).first().click();
    await bp.waitForURL(/\/chat\/\d+/, { timeout: 20000 });
    await bp.waitForFunction(() => (document.querySelector("textarea[aria-label='Nội dung tin nhắn']")?.value ?? "").includes("hẹn giao nhận"), null, { timeout: 10000 });
    return `điểm đầu: ${first}`;
  });
  await step("Quản lý KTX mở trang điểm hẹn & tọa độ", async () => {
    const mp = await mgrCtx.newPage();
    await mp.goto(BASE + "/admin/residence/meeting-points", { waitUntil: "networkidle" });
    await mp.getByText("Thư viện trung tâm – sảnh tầng 1").waitFor({ timeout: 15000 });
    await shot(mp, "28-ql-diem-hen");
    await mp.close();
  });

  // ------------------------------------------------------------ 10. Hồi quy báo cáo QA 03/12 (Trân)
  group = "UI-10. Hồi quy báo cáo QA 03/12";
  console.log("\n=== " + group + " ===");
  await step("BUG-01 Đăng nhập bằng form, tải lại /products: không lỗi hydration", async () => {
    const page = await sellerCtx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && /hydrat|#418|did not match/i.test(m.text())) errs.push(m.text()); });
    for (let i = 0; i < 3; i++) {
      await page.goto(BASE + "/products", { waitUntil: "networkidle" });
      await page.reload({ waitUntil: "networkidle" });
    }
    await page.getByTestId("filter-near-me").waitFor({ timeout: 10000 });
    await page.close();
    if (errs.length) throw new Error(errs[0].slice(0, 160));
    return "3 lần tải lại, ô 'Gần tôi' vẫn hiện, 0 lỗi";
  });
  await step("BUG-07 Tin nhắn có & < ' \" hiển thị nguyên văn", async () => {
    const list = await (await buyerCtx.request.get(BASE + "/api/user/conversations")).json();
    const conv = list.data[0];
    const text = `Sách A & B giá < 50k nha 'ok' "test" ${RUN}`;
    await bp.goto(`${BASE}/chat/${conv.id}`, { waitUntil: "networkidle" });
    await bp.getByLabel("Nội dung tin nhắn").fill(text);
    await bp.getByLabel("Nội dung tin nhắn").press("Enter");
    await bp.waitForTimeout(800);
    await bp.reload({ waitUntil: "networkidle" });
    await bp.getByText(text, { exact: true }).waitFor({ timeout: 10000 });
    if (await bp.getByText("&amp;").count()) throw new Error("vẫn còn &amp;");
  });
  await step("BUG-12 Bấm 1 km rồi 5 km khi 1 km trả chậm: giữ kết quả 5 km", async () => {
    const expected = (await (await buyerCtx.request.get(BASE + "/api/marketplace/nearby?radiusKm=5")).json()).data.items.length;
    await bp.route("**/api/marketplace/nearby?radiusKm=1*", async (route) => { await new Promise((r) => setTimeout(r, 2000)); await route.continue(); });
    await bp.goto(BASE + "/nearby", { waitUntil: "networkidle" });
    await bp.getByRole("radio", { name: "1 km" }).click();
    await bp.getByRole("radio", { name: "5 km" }).click();
    await bp.waitForTimeout(3000);
    await bp.unroute("**/api/marketplace/nearby?radiusKm=1*");
    const shown = await bp.locator("[data-testid^='nearby-']").count();
    const checked = await bp.getByRole("radio", { name: "5 km" }).getAttribute("aria-checked");
    if (checked !== "true" || shown !== expected) throw new Error(`5 km chọn=${checked}, hiển thị ${shown}/${expected}`);
    return `${shown} món (đúng kết quả 5 km)`;
  });
  await step("BUG-19 Phím mũi tên đổi bán kính", async () => {
    await bp.getByRole("radio", { name: "5 km" }).focus();
    await bp.keyboard.press("ArrowLeft");
    const two = bp.getByRole("radio", { name: "2 km" });
    const ok = (await two.getAttribute("aria-checked")) === "true" && (await two.evaluate((el) => el === document.activeElement));
    if (!ok) throw new Error("mũi tên trái không chuyển sang 2 km");
  });
  const rp = await buyerCtx.newPage(); // the 503s below are simulated: keep them off the watched tab
  await step("BUG-13 Tìm lại cùng từ khóa sau lỗi tạm thời", async () => {
    let calls = 0;
    await rp.route("**/api/marketplace/smart-search", async (route) => {
      calls++;
      if (calls === 1) await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ success: false, error: { code: "SERVER_ERROR", message: "Lỗi tạm thời (giả lập)" } }) });
      else await route.continue();
    });
    await rp.goto(BASE + "/products", { waitUntil: "networkidle" });
    await rp.getByTestId("smart-search-input").fill("máy tính");
    await rp.getByTestId("smart-search-submit").click();
    await rp.getByText("Lỗi tạm thời (giả lập)").waitFor({ timeout: 10000 });
    await rp.getByTestId("smart-search-submit").click();
    await rp.locator("[data-testid^='product-card-']").first().waitFor({ timeout: 25000 });
    await rp.unroute("**/api/marketplace/smart-search");
    if (calls < 2) throw new Error("không gửi lại request");
    return `${calls} request, lần 2 có kết quả`;
  });
  await step("BUG-14 'Giá từ' được áp dụng khi tìm kiếm thông minh", async () => {
    await rp.getByLabel("Giá từ").fill("500000");
    await rp.waitForTimeout(1200);
    const prices = await rp.locator("[data-testid^='product-card-']").evaluateAll((els) => els.map((e) => {
      const m = e.innerText.match(/(\d{1,3}(?:\.\d{3})+)\s*(?:đ|₫)/);
      return m ? Number(m[1].replace(/\./g, "")) : null;
    }));
    const below = prices.filter((p) => p !== null && p < 500000);
    if (below.length) throw new Error(`còn ${below.length} món dưới 500.000đ`);
    return `${prices.length} món hiển thị, tất cả ≥ 500.000đ`;
  });
  await step("BUG-15 Bấm đúp 'Hẹn ở đây' khi API lỗi: 1 request, có báo lỗi", async () => {
    const near = await (await buyerCtx.request.get(BASE + "/api/marketplace/nearby?radiusKm=5")).json();
    const t = near.data.items[0];
    let posts = 0;
    await rp.route("**/api/user/conversations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts++;
      await new Promise((r) => setTimeout(r, 600));
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ success: false, error: { code: "SERVER_ERROR", message: "Máy chủ bận (giả lập)" } }) });
    });
    await rp.goto(`${BASE}/products/${t.id}`, { waitUntil: "networkidle" });
    await rp.getByRole("button", { name: /Gợi ý điểm hẹn/ }).click();
    const btn = rp.getByRole("button", { name: /Hẹn ở đây/ }).first();
    await btn.waitFor({ timeout: 15000 });
    await btn.dblclick();
    await rp.getByRole("region", { name: "Điểm hẹn an toàn" }).getByText("Máy chủ bận (giả lập)").waitFor({ timeout: 10000 });
    await rp.unroute("**/api/user/conversations");
    if (posts !== 1) throw new Error(`${posts} request`);
    if (await btn.isDisabled()) throw new Error("nút không mở lại sau lỗi");
    return "1 request, hiện lỗi, nút mở lại";
  });
  await step("BUG-16 Nhãn tiếng Việt ở trang tài chính & vận hành KTX", async () => {
    const page = await mgrCtx.newPage();
    await page.goto(BASE + "/admin/residence/finance", { waitUntil: "networkidle" });
    const fin = await page.locator("body").innerText();
    await page.goto(BASE + "/admin/residence/operations", { waitUntil: "networkidle" });
    const opts = await page.locator("option").allInnerTexts();
    await page.close();
    if (/Phương thức: (bank_transfer|cash|other)/.test(fin)) throw new Error("còn mã phương thức thô");
    if (opts.some((o) => ["available", "reserved", "occupied", "inactive"].includes(o.trim()))) throw new Error("còn trạng thái ki-ốt tiếng Anh");
    return "không còn mã thô";
  });
  await step("BUG-20 Banner cũ có link javascript: không được dùng làm href", async () => {
    execFileSync(MYSQL[0], [...MYSQL.slice(1), "-e",
      "INSERT INTO banners (title, image, link, is_active, display_order) VALUES ('QA banner cu', 'db', 'javascript:alert(1)', 1, 0)"]);
    const page = await guestCtx.newPage();
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    const hrefs = await page.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href") || ""));
    await page.close();
    if (hrefs.some((h) => /^\s*javascript:/i.test(h))) throw new Error("còn href javascript:");
    if (!(await (await guestCtx.request.get(BASE + "/api/marketplace/home")).text()).includes("javascript:")) throw new Error("banner thử không được tạo");
    return `${hrefs.length} liên kết, không có javascript:`;
  });
  await step("BUG-23 Lưu hồ sơ không làm mất bảng Lịch sử đăng nhập", async () => {
    await sp.goto(BASE + "/profile", { waitUntil: "networkidle" });
    await sp.getByRole("button", { name: /Lưu thay đổi/ }).first().click();
    await sp.getByText("Đã lưu thông tin hồ sơ.").first().waitFor({ timeout: 10000 });
    await sp.getByRole("link", { name: /Bảo mật & tài khoản/ }).or(sp.getByRole("button", { name: /Bảo mật & tài khoản/ })).first().click();
    const section = sp.locator("section").filter({ has: sp.getByRole("heading", { name: "Lịch sử đăng nhập" }) });
    await section.waitFor({ timeout: 10000 });
    const text = await section.innerText();
    if (/Chưa có lịch sử/.test(text)) throw new Error("bảng lịch sử trống sau khi lưu");
    return "vẫn có lịch sử sau khi lưu";
  });


  // ------------------------------------------------------------ W12. Đăng nhập: bỏ trang chọn cổng, cổng admin kín
  group = "UI-W12. Đăng nhập mặc định sinh viên, cổng admin qua đường dẫn kín";
  console.log("\n=== " + group + " ===");
  {
    const gctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const gp = await gctx.newPage();
    await step("/login-role cũ tự chuyển sang /login (sinh viên)", async () => {
      await gp.goto(BASE + "/login-role", { waitUntil: "networkidle" });
      if (new URL(gp.url()).pathname !== "/login") throw new Error(gp.url());
      return gp.url().replace(BASE, "");
    });
    await step("Trang chủ & trang đăng nhập không còn link tới cổng admin", async () => {
      const found = [];
      for (const u of ["/", "/login", "/products"]) {
        await gp.goto(BASE + u, { waitUntil: "networkidle" });
        const hrefs = await gp.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href") || ""));
        found.push(...hrefs.filter((h) => /admin-login|login-role|\/noi-bo/.test(h)));
        const txt = await gp.locator("body").innerText();
        if (/Cổng Quản trị viên|Chọn cổng đăng nhập/.test(txt)) found.push(u + ": còn chữ cổng admin");
      }
      if (found.length) throw new Error(found.join(", "));
      return "không lộ đường dẫn";
    });
    if (process.env.QA_ADMIN_LOGIN_PATH) {
      await step("/admin-login trả 404, đường dẫn kín mở form quản trị", async () => {
        const r = await gp.goto(BASE + "/admin-login");
        if (r.status() !== 404) throw new Error("/admin-login -> " + r.status());
        const r2 = await gp.goto(BASE + ADMIN_ENTRY, { waitUntil: "networkidle" });
        if (r2.status() !== 200) throw new Error("secret -> " + r2.status());
        await gp.locator("#email").fill(ADMIN);
        await gp.locator("#password").fill(PW);
        await gp.locator("button[type=submit]").first().click();
        await gp.waitForURL((u) => u.pathname.startsWith("/admin"), { timeout: 20000 });
        return "đăng nhập admin qua đường dẫn kín → " + gp.url().replace(BASE, "");
      });
    }
    await gctx.close();
  }

  // ------------------------------------------------------------ W12. Họp GVHD: avatar, menu, hủy đơn, Gần tôi
  group = "UI-W12. Avatar thống nhất, menu cá nhân, hủy đơn, Gần tôi";
  console.log("\n=== " + group + " ===");
  await step("Đổi avatar ở Hồ sơ → header, hồ sơ công khai, trang sản phẩm cùng hiện ảnh mới", async () => {
    await sp.goto(BASE + "/profile", { waitUntil: "networkidle" });
    await sp.locator("main input[type=file]").first().setInputFiles(IMAGE);
    await sp.getByText("Đã cập nhật ảnh đại diện.").first().waitFor({ timeout: 15000 });
    const okImg = async (loc) => {
      await loc.waitFor({ timeout: 10000 });
      return loc.evaluate((img) => img.tagName === "IMG" && img.complete && img.naturalWidth > 0);
    };
    const header = sp.locator("nav button [data-testid=user-avatar]").first();
    await sp.waitForTimeout(1500);
    if (!(await okImg(header))) throw new Error("header vẫn là chữ cái/ảnh lỗi");
    const hsrc = await header.getAttribute("src");
    await sp.goto(BASE + `/users/${meId}`, { waitUntil: "networkidle" });
    if (!(await okImg(sp.locator("main [data-testid=user-avatar]").first()))) throw new Error("hồ sơ công khai không có ảnh");
    const mine = (await (await sellerCtx.request.get(BASE + "/api/marketplace/products?limit=100")).json()).data;
    const own = mine.find((p) => p.sellerId === meId);
    if (!own) throw new Error("không còn tin đang bán của người bán để kiểm tra");
    await sp.goto(BASE + `/products/${own.id}`, { waitUntil: "networkidle" });
    await sp.waitForTimeout(800);
    if (!(await okImg(sp.locator("main [data-testid=user-avatar]").first()))) throw new Error("trang sản phẩm không có ảnh người bán");
    await shot(sp, "w12-avatar-san-pham");
    return `header src=${hsrc}`;
  });
  await step("Menu cá nhân chia nhóm Tài khoản / Mua bán / Ký túc xá / Khám phá", async () => {
    await sp.goto(BASE + "/products", { waitUntil: "networkidle" });
    await sp.locator("nav button:has([data-testid=user-avatar])").first().click();
    const ids = await sp.locator("[data-testid^=menu-group-]").evaluateAll((els) => els.map((e) => e.dataset.testid));
    await shot(sp, "w12-menu-ca-nhan");
    await sp.keyboard.press("Escape");
    if (["account", "trade", "dorm", "explore"].some((g) => !ids.includes("menu-group-" + g))) throw new Error(ids.join(","));
    return ids.join(", ");
  });
  await step("BUG-09 Người mua tự hủy đơn đang chờ trên giao diện", async () => {
    const fresh = (await (await buyerCtx.request.get(BASE + "/api/marketplace/products?limit=50")).json()).data;
    const buyerId = (await (await buyerCtx.request.get(BASE + "/api/auth/me")).json()).data.id;
    const prod = fresh.find((p) => p.sellerId !== buyerId && p.type === "sale");
    const tx = await api(buyerCtx, btok, "POST", "/api/user/transactions/checkout", { productId: prod.id, type: "sale", paymentMethod: "cod", shippingAddress: "Phòng A203 KTX khu A" });
    bp.once("dialog", (d) => d.accept());
    await bp.goto(BASE + "/transactions", { waitUntil: "networkidle" });
    const btn = bp.locator(`[data-testid=cancel-order]`).first();
    await btn.waitFor({ timeout: 10000 });
    await btn.click();
    await bp.getByText("Đã hủy đơn hàng.").first().waitFor({ timeout: 10000 });
    return `đơn #${tx.id} đã hủy`;
  });
  await step("Gần tôi làm mới danh sách và dòng tóm tắt nói rõ", async () => {
    await bp.goto(BASE + "/products", { waitUntil: "networkidle" });
    const summary = bp.getByTestId("result-summary");
    const before = await summary.innerText();
    await bp.getByText("Gần tôi").first().click();
    await bp.waitForTimeout(2500);
    const after = await summary.innerText();
    const warn = await bp.getByTestId("near-me-not-in-dorm").count();
    if (before === after && !warn) throw new Error(`không đổi: ${after}`);
    if (/^0 sản phẩm/.test(after)) throw new Error(after);
    return `${before} → ${after}${warn ? " (cảnh báo chưa ở KTX)" : ""}`;
  });

  // ------------------------------------------------------------ W12. Giao diện KTX riêng, hợp đồng chỉ xem, console cán bộ
  group = "UI-W12. Giao diện KTX riêng, hợp đồng chỉ xem, cổng cán bộ KTX";
  console.log("\n=== " + group + " ===");
  {
    const rctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await apiLogin(rctx, "lehoangnam@hutech.example.edu");
    const rp = await rctx.newPage();
    await step("Trang KTX dùng giao diện riêng (thương hiệu KTX, không có ô tìm chợ/Đăng bán)", async () => {
      await rp.goto(BASE + "/residence", { waitUntil: "networkidle" });
      const shell = await rp.locator("nav[data-shell]").first().getAttribute("data-shell");
      const brand = await rp.getByTestId("ktx-brand").count();
      const sell = await rp.getByRole("link", { name: "Đăng sản phẩm" }).count();
      await shot(rp, "w12-ktx-giao-dien-rieng");
      if (shell !== "ktx" || !brand || sell) throw new Error(`shell=${shell} brand=${brand} đăng bán=${sell}`);
      return "data-shell=ktx";
    });
    await step("Người ký xem hợp đồng & thông tin lưu trú (chỉ xem)", async () => {
      await rp.goto(BASE + "/residence", { waitUntil: "networkidle" });
      await rp.getByTestId("view-contract").first().click();
      await rp.getByTestId("contract-detail").waitFor({ timeout: 15000 });
      const inputs = await rp.locator("[data-testid=contract-detail] input, [data-testid=contract-detail] textarea, [data-testid=contract-detail] select").count();
      const ro = await rp.getByTestId("contract-readonly").innerText();
      const rooms = await rp.getByTestId("contract-allocations").innerText().catch(() => "");
      await shot(rp, "w12-hop-dong-chi-xem");
      if (inputs) throw new Error(`có ${inputs} ô nhập trên trang hợp đồng`);
      return `${ro} · ${rooms.split("\n")[0]}`;
    });
    await step("Có hợp đồng đang ở → form hiện nút Gia hạn đúng ngày", async () => {
      await rp.goto(BASE + "/residence", { waitUntil: "networkidle" });
      const banner = await rp.getByTestId("stay-current").innerText();
      await rp.getByTestId("stay-extend").click();
      const start = await rp.getByLabel("Ngày bắt đầu").inputValue();
      if (!start) throw new Error("không điền ngày bắt đầu");
      return `${banner.slice(0, 90)}… → bắt đầu ${start}`;
    });
    await rctx.close();
    const mctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await apiLogin(mctx, MANAGER, "admin");
    const mp = await mctx.newPage();
    await step("Cán bộ KTX vào cổng quản trị thấy bảng 'Ban quản lý KTX' (chỉ mục KTX)", async () => {
      await mp.goto(BASE + "/admin/residence", { waitUntil: "networkidle" });
      const consoleKind = await mp.locator("aside[data-console]").first().getAttribute("data-console");
      const brand = await mp.getByTestId("admin-brand").first().innerText();
      const adminOnly = await mp.locator("aside").first().getByRole("link", { name: /Người dùng|Danh mục|Quản lý Banner/ }).count();
      await shot(mp, "w12-console-can-bo-ktx");
      if (consoleKind !== "ktx" || adminOnly) throw new Error(`console=${consoleKind} mục admin=${adminOnly}`);
      return brand.replace(/\s+/g, " ");
    });
    const festJpg = path.join(process.argv[2], "public", "events", "school-fest-2026.jpg");
    await step("Cán bộ KTX đăng Sự kiện đặc biệt kèm ảnh banner (có xem trước)", async () => {
      await mp.goto(BASE + "/admin/residence/notices", { waitUntil: "networkidle" });
      const title = `Đêm nhạc UI ${RUN}`;
      await mp.locator("select[name=type]").selectOption("event");
      await mp.locator("input[name=title]").fill(title);
      await mp.locator("textarea[name=body]").fill("Đêm nhạc acoustic của CLB Guitar KTX, vào cửa tự do.");
      await mp.locator("input[name=isFeatured]").check();
      await mp.getByTestId("event-banner-input").setInputFiles(festJpg);
      await mp.getByAltText("Xem trước ảnh banner").waitFor({ timeout: 10000 });
      await mp.getByRole("button", { name: "Đăng", exact: true }).click();
      await mp.getByRole("status").filter({ hasText: "Đã đăng" }).waitFor({ timeout: 20000 });
      const article = mp.locator("article", { hasText: title });
      const thumb = article.getByAltText("Ảnh banner sự kiện");
      await thumb.waitFor({ timeout: 10000 });
      // The <img> appears before its bytes arrive: wait for load/error (max 10 s) before measuring.
      await thumb.evaluate((img) => (img.complete && img.naturalWidth > 0) ? null : new Promise((done) => {
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
        setTimeout(done, 10000);
      }));
      const width = await thumb.evaluate((img) => img.naturalWidth);
      await shot(mp, "w12-admin-banner-su-kien");
      if (width < 800) throw new Error(`ảnh thu nhỏ rộng ${width}px`);
      mp.once("dialog", (d) => d.accept());
      await article.getByRole("button", { name: "Gỡ", exact: true }).click();
      await mp.locator("article", { hasText: title }).waitFor({ state: "detached", timeout: 15000 });
      return `${title}: ảnh ${width}px, đã gỡ sau khi kiểm tra`;
    });
    await step("Cán bộ KTX đổi ảnh banner của School Fest", async () => {
      await mp.goto(BASE + "/admin/residence/notices", { waitUntil: "networkidle" });
      const article = mp.locator("article", { hasText: "School Fest 2026" }).first();
      await article.getByLabel("Chọn ảnh banner sự kiện").setInputFiles(festJpg);
      await mp.getByRole("status").filter({ hasText: "Đã cập nhật ảnh banner" }).waitFor({ timeout: 20000 });
      const width = await article.getByAltText("Ảnh banner sự kiện").evaluate((img) => img.complete ? img.naturalWidth : 0);
      return `ảnh mới đã lưu (${width}px)`;
    });
    await mctx.close();
  }

  // ------------------------------------------------------------ W12. Trợ lý nội quy nổi, sự kiện đặc biệt
  group = "UI-W12. Trợ lý nội quy nổi & sự kiện đặc biệt";
  console.log("\n=== " + group + " ===");
  {
    const fctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await apiLogin(fctx, "lehoangnam@hutech.example.edu");
    const fp = await fctx.newPage();
    await step("Banner sự kiện đặc biệt (School Fest) trên trang chợ", async () => {
      await fp.goto(BASE + "/products", { waitUntil: "networkidle" });
      const banner = fp.getByTestId("featured-event-banner");
      await banner.waitFor({ timeout: 10000 });
      const text = (await banner.innerText()).replace(/\s+/g, " ");
      const thumbs = await banner.locator("img").count();
      await shot(fp, "w12-banner-su-kien");
      if (!/School Fest/.test(text)) throw new Error(text);
      if (!thumbs) throw new Error("dải sự kiện không có ảnh thu nhỏ");
      return text.slice(0, 110);
    });
    await step("Bấm 'Xem chi tiết' → trang thông báo có khối sự kiện đặc biệt", async () => {
      await fp.getByTestId("featured-event-banner").getByRole("link", { name: "Xem chi tiết" }).click();
      await fp.getByTestId("featured-event").first().waitFor({ timeout: 15000 });
      const image = fp.getByTestId("featured-event-image").first();
      await image.waitFor({ timeout: 10000 });
      await fp.waitForFunction(() => {
        const img = document.querySelector("[data-testid=featured-event-image]");
        return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
      }, null, { timeout: 10000 });
      const width = await image.evaluate((img) => img.naturalWidth);
      await shot(fp, "w12-su-kien-dac-biet");
      if (width < 800) throw new Error(`ảnh banner rộng ${width}px`);
      return `ảnh banner ${width}px · ` + (await fp.getByTestId("featured-event").first().innerText()).split("\n").slice(0, 3).join(" · ");
    });
    await step("Trang chủ có slide quảng bá sự kiện đặc biệt (ảnh banner)", async () => {
      await fp.goto(BASE + "/", { waitUntil: "networkidle" });
      const slide = fp.getByTestId("home-event-slide").first();
      await slide.waitFor({ timeout: 15000 });
      const width = await slide.locator("img").evaluate((img) => img.naturalWidth);
      const href = await slide.locator("a").getAttribute("href");
      const text = (await slide.innerText()).replace(/\s+/g, " ");
      await shot(fp, "w12-trang-chu-slide-su-kien");
      if (!width || !/School Fest/.test(text) || !/^\/residence\/announcements#event-\d+$/.test(href || "")) {
        throw new Error(`ảnh=${width}px href=${href} ${text.slice(0, 80)}`);
      }
      return `${text.slice(0, 90)} → ${href}`;
    });
    await step("Nút 'Trợ lý nội quy' góc phải trả lời kèm căn cứ", async () => {
      await fp.goto(BASE + "/products", { waitUntil: "networkidle" });
      await fp.getByTestId("rules-assistant-fab").click();
      const panel = fp.getByTestId("rules-assistant-panel");
      await panel.getByLabel("Câu hỏi về nội quy").fill("Có được nuôi mèo trong phòng không?");
      await panel.getByRole("button", { name: "Gửi câu hỏi" }).click();
      const answer = panel.getByTestId("rules-assistant-answer").last();
      await answer.waitFor({ timeout: 15000 });
      const text = await answer.innerText();
      await shot(fp, "w12-tro-ly-noi-quy-noi");
      if (!/thú cưng/i.test(text) || !/Căn cứ/.test(text)) throw new Error(text.slice(0, 120));
      return text.replace(/\s+/g, " ").slice(0, 110);
    });
    await step("Không có nút trợ lý nổi ở trang chat (tập trung trò chuyện)", async () => {
      await fp.goto(BASE + "/chat", { waitUntil: "networkidle" });
      const fab = await fp.getByTestId("rules-assistant-fab").count();
      const banner = await fp.getByTestId("featured-event-banner").count();
      if (fab || banner) throw new Error(`fab=${fab} banner=${banner}`);
      return "ẩn ở /chat";
    });
    await fctx.close();
  }

  // ------------------------------------------------------------ W13 (24/12). Cư dân KTX & gợi ý giá theo ảnh
  group = "UI-W13. Nhận diện cư dân KTX, gợi ý giá theo ảnh, giao diện mới";
  console.log("\n=== " + group + " ===");
  {
    const rctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await apiLogin(rctx, ACC.u02.email);
    const rp = await rctx.newPage();
    watch(rp, spIssues);
    await step("Cư dân KTX: vừa mở web đã thấy chip 'KTX · Tòa …' trên thanh menu", async () => {
      await rp.goto(BASE + "/", { waitUntil: "networkidle" });
      const chip = rp.locator("[data-testid=my-residence-chip]:visible").first();
      await chip.waitFor({ timeout: 15000 });
      const status = await chip.getAttribute("data-status");
      const text = (await chip.innerText()).trim();
      const greet = (await rp.getByTestId("home-residence-greeting").innerText()).replace(/\s+/g, " ");
      await shot(rp, "w13-cu-dan-trang-chu");
      if (status !== "resident" || !/KTX/.test(text)) throw new Error(`${status} ${text}`);
      return `${text} · ${greet.slice(0, 90)}`;
    });
    await step("Thẻ sản phẩm ghi rõ người bán 'Cư dân KTX · Tòa …' hoặc 'Ngoài KTX'", async () => {
      await rp.goto(BASE + "/products", { waitUntil: "networkidle" });
      const yes = await rp.locator("[data-testid=product-list] [data-testid=resident-badge][data-resident=yes]").count();
      const no = await rp.locator("[data-testid=product-list] [data-testid=resident-badge][data-resident=no]").count();
      await shot(rp, "w13-the-san-pham-huy-hieu");
      if (!yes || !no) throw new Error(`cư dân=${yes} ngoài=${no}`);
      return `${yes} tin của cư dân, ${no} tin ngoài KTX`;
    });
    await step("Gợi ý giá khi CHƯA có ảnh: vẫn gợi ý + nhắc 'thêm ảnh sẽ đánh giá tốt hơn'", async () => {
      await rp.goto(BASE + "/products/create", { waitUntil: "networkidle" });
      await rp.getByPlaceholder(/Giáo trình Giải tích/).fill("Nồi cơm điện mini 1L");
      const sel = rp.locator("select").first();
      await sel.selectOption((await sel.locator("option").nth(1).getAttribute("value")) || "");
      await rp.getByRole("button", { name: /Gợi ý giá bán/ }).click();
      const box = rp.getByTestId("price-suggestion");
      await box.waitFor({ timeout: 80000 });
      const hint = (await rp.getByTestId("price-image-hint").innerText()).replace(/\s+/g, " ");
      // 24/12: user-facing wording speaks as "chúng tôi", not "AI".
      if (/\bAI\b/.test(hint) || !/chúng tôi/.test(hint)) throw new Error(`câu nhắc còn chữ AI: ${hint.slice(0, 80)}`);
      const scanState = await rp.locator("[data-testid=price-steps] [data-step=scan]").getAttribute("data-state");
      await box.scrollIntoViewIfNeeded();
      await rp.waitForTimeout(700);
      await shot(rp, "w13-goi-y-gia-chua-co-anh");
      if (scanState !== "skipped" || !/ảnh/.test(hint)) throw new Error(`scan=${scanState} ${hint.slice(0, 80)}`);
      return `bước 1 = bỏ qua · ${hint.slice(0, 100)}`;
    });
    await step("Bấm 'Thêm ảnh để đánh giá lại': hệ thống quét ảnh TRƯỚC rồi mới định giá", async () => {
      const [chooser] = await Promise.all([
        rp.waitForEvent("filechooser"),
        rp.getByRole("button", { name: /Thêm ảnh để đánh giá lại/ }).click(),
      ]);
      await chooser.setFiles(IMAGE);
      const scanning = rp.getByTestId("price-scanning");
      await scanning.waitFor({ timeout: 10000 });
      await scanning.scrollIntoViewIfNeeded();
      await shot(rp, "w13-ai-dang-quet-anh");
      const box = rp.getByTestId("price-suggestion");
      await box.waitFor({ timeout: 80000 });
      const scanState = await rp.locator("[data-testid=price-steps] [data-step=scan]").getAttribute("data-state");
      const hint = await rp.getByTestId("price-image-hint").count();
      await box.scrollIntoViewIfNeeded();
      await rp.waitForTimeout(700);
      await shot(rp, "w13-goi-y-gia-co-anh");
      if (!["done", "mismatch", "failed"].includes(scanState) || hint) throw new Error(`scan=${scanState} hint=${hint}`);
      return `bước 1 quét ảnh = ${scanState}`;
    });
    await step("Đổi giao diện tối: nút mặt trăng chuyển cả trang sang nền tối", async () => {
      await rp.goto(BASE + "/", { waitUntil: "networkidle" });
      await rp.getByTestId("theme-toggle").first().click();
      await rp.waitForTimeout(900);
      const dark = await rp.evaluate(() => document.documentElement.classList.contains("dark"));
      await shot(rp, "w13-giao-dien-toi");
      await rp.getByTestId("theme-toggle").first().click();
      await rp.waitForTimeout(700);
      if (!dark) throw new Error("không có class dark");
      return "sáng → tối → sáng";
    });
    await rctx.close();

    const octx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await apiLogin(octx, "kimngan.ho@example.com");
    const op = await octx.newPage();
    watch(op, spIssues);
    await step("Sinh viên ngoài KTX: chip 'Ngoài KTX' màu xám, phân biệt ngay với cư dân", async () => {
      await op.goto(BASE + "/", { waitUntil: "networkidle" });
      const chip = op.locator("[data-testid=my-residence-chip]:visible").first();
      await chip.waitFor({ timeout: 15000 });
      const status = await chip.getAttribute("data-status");
      const text = (await chip.innerText()).trim();
      await shot(op, "w13-ngoai-ktx-trang-chu");
      if (status !== "outside" || text !== "Ngoài KTX") throw new Error(`${status} ${text}`);
      return text;
    });
    await octx.close();
  }

  record(spIssues.length + bpIssues.length === 0, "Không có lỗi JS/API 5xx trong các luồng thao tác", [...spIssues, ...bpIssues].slice(0, 4).join(" | "));
  fs.writeFileSync(path.join(OUT, "ui_results.json"), JSON.stringify({ results, crawl }, null, 1));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nTỔNG UI: ${passed}/${results.length} PASS`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
