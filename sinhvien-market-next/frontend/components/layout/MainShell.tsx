"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Building2,
  Camera,
  ChevronDown,
  Gift,
  Grid,
  Home,
  LogIn,
  LogOut,
  Menu,
  PlusCircle,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  ClipboardList,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { FlashBanner } from "@/components/auth/FlashBanner";
import { PortalAccessDialog } from "@/components/auth/PortalAccessDialog";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { getCurrentUser, logout } from "@/lib/api/auth";
import type { AuthUser } from "@/lib/api/types";
import { cn } from "@/lib/cn";
import { setFlash } from "@/lib/flash";
import { HEADER_IMAGE_KEY } from "@/lib/api/smart-search";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { MyResidenceChip, myResidenceLook } from "@/components/ui/ResidenceBadge";
import { personalMenuGroups } from "@/components/layout/personalMenu";
import { RulesAssistantFab } from "@/components/assistant/RulesAssistantFab";
import { isFocusRoute } from "@/components/layout/focusRoutes";
import { FeaturedEventBanner } from "@/components/residence/FeaturedEventBanner";

interface MainShellContextValue {
  user: AuthUser | null;
  loadingUser: boolean;
  refreshUser: () => void;
}

const MainShellContext = createContext<MainShellContextValue>({
  user: null,
  loadingUser: true,
  refreshUser: () => {},
});

export function useMainShell() {
  return useContext(MainShellContext);
}

interface MainShellProps {
  children: ReactNode;
  initialSearch?: string;
}

interface QuickAccessTarget {
  href: string;
}

interface PortalNotice extends QuickAccessTarget {
  title: string;
  description: string;
  confirmLabel: string;
  intent: "close" | "switch-account" | "open-admin";
}

export function MainShell({ children, initialSearch = "" }: MainShellProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [searchText, setSearchText] = useState(initialSearch);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [ktxMenuOpen, setKtxMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [portalNotice, setPortalNotice] = useState<PortalNotice | null>(null);

  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const notifMenuRef = useRef<HTMLDivElement | null>(null);
  const ktxMenuRef = useRef<HTMLDivElement | null>(null);
  const navImageInputRef = useRef<HTMLInputElement | null>(null);

  const loadUser = useCallback(() => {
    getCurrentUser()
      .then((u) => {
        setUser(u);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setLoadingUser(false);
      });
  }, []);

  useEffect(() => {
    loadUser();
  }, [loadUser]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(e.target as Node)
      ) {
        setUserMenuOpen(false);
      }
      if (
        notifMenuRef.current &&
        !notifMenuRef.current.contains(e.target as Node)
      ) {
        setNotifOpen(false);
      }
      if (
        ktxMenuRef.current &&
        !ktxMenuRef.current.contains(e.target as Node)
      ) {
        setKtxMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    setMobileOpen(false);
    if (q) {
      router.push(`/products?q=${encodeURIComponent(q)}`);
    } else {
      router.push("/products");
    }
  };

  const handleNavImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        try {
          window.sessionStorage.setItem(
            HEADER_IMAGE_KEY,
            JSON.stringify({
              dataUrl: reader.result,
              fileName: file.name,
            }),
          );
          window.dispatchEvent(new Event("svm-ai-image-updated"));
        } catch {
          // ignore storage quota
        }
        setMobileOpen(false);
        router.push(`/products?aiImage=${Date.now()}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setUserMenuOpen(false);
    setMobileOpen(false);
    try {
      await logout();
      setUser(null);
      setFlash({ variant: "success", message: "Đã đăng xuất thành công." });
      router.push("/login");
    } catch {
      setFlash({ variant: "danger", message: "Chưa thể đăng xuất. Vui lòng thử lại." });
    } finally {
      setLoggingOut(false);
    }
  };

  const handleQuickAccessClick = async ({ href }: QuickAccessTarget) => {
    let activeUser = user;
    if (loadingUser) {
      try {
        activeUser = await getCurrentUser();
        setUser(activeUser);
      } catch {
        setFlash({
          variant: "danger",
          message: "Chưa thể xác minh phiên đăng nhập. Vui lòng thử lại.",
        });
        return;
      }
    }

    if (!activeUser) {
      router.push(href);
      return;
    }

    const accountType =
      activeUser.role === "admin" ? "Quản trị viên" : "Sinh viên";
    setPortalNotice({
      href,
      title: "Bạn đã đăng nhập rồi",
      description: `Bạn đang đăng nhập với tài khoản ${accountType}. Nếu muốn chuyển sang cổng đăng nhập này, hãy đăng xuất tài khoản hiện tại trước.`,
      confirmLabel: "Đăng xuất và tiếp tục",
      intent: "switch-account",
    });
  };

  const handlePortalNoticeConfirm = async () => {
    if (!portalNotice) return;
    if (portalNotice.intent === "close") {
      setPortalNotice(null);
      return;
    }
    if (portalNotice.intent === "open-admin") {
      const { href } = portalNotice;
      setPortalNotice(null);
      router.push(href);
      return;
    }

    setLoggingOut(true);
    try {
      await logout();
      const { href } = portalNotice;
      setUser(null);
      setPortalNotice(null);
      setFlash({
        variant: "success",
        message: "Đã đăng xuất. Bạn có thể tiếp tục sang cổng đã chọn.",
      });
      router.push(href);
    } catch {
      setPortalNotice(null);
      setFlash({
        variant: "danger",
        message: "Chưa thể đăng xuất. Vui lòng thử lại sau.",
      });
    } finally {
      setLoggingOut(false);
    }
  };

  const isAdmin = user?.role === "admin";
  // "Cư dân KTX" / "Ngoài KTX" at a glance: avatar ring + chip (students only).
  const residenceLook = myResidenceLook(user);
  // KTX residence services get their own look: KTX brand, no marketplace search,
  // Giveaway or "Đăng bán"; one button leads back to the marketplace.
  const ktxMode =
    pathname.startsWith("/residence") || pathname.startsWith("/rentals");
  // Paying and chatting need full attention: no event banner, no floating assistant.
  const focusRoute = isFocusRoute(pathname);

  return (
    <MainShellContext.Provider
      value={{ user, loadingUser, refreshUser: loadUser }}
    >
      <div className="flex min-h-screen flex-col overflow-x-clip bg-bg text-fg">
        <nav
          data-shell={ktxMode ? "ktx" : "market"}
          className={cn(
            "sticky top-0 z-50 border-b bg-white/95 text-stone-800 shadow-xs backdrop-blur-md dark:border-stone-800 dark:bg-stone-900/95 dark:text-white",
            ktxMode
              ? "border-t-4 border-emerald-200 border-t-emerald-500"
              : "border-brand-100",
          )}
        >
          <div className="mx-auto max-w-7xl px-4">
            <div className="flex h-16 items-center justify-between gap-2.5">
              {ktxMode ? (
                <Link
                  href="/residence"
                  data-testid="ktx-brand"
                  className="flex shrink-0 items-center gap-2 text-stone-900 no-underline dark:text-white"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-linear-to-br from-emerald-600 to-teal-500 text-white shadow-[0_4px_12px_rgba(5,150,105,0.3)]">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <span className="leading-tight">
                    <span className="block text-lg font-black tracking-tight whitespace-nowrap">
                      KTX<span className="text-emerald-600 dark:text-emerald-400"> Nội trú</span>
                    </span>
                    <span className="block text-[10px] font-bold tracking-wider text-muted uppercase">
                      Dịch vụ lưu trú sinh viên
                    </span>
                  </span>
                </Link>
              ) : (
                <Link
                  href="/"
                  className="flex shrink-0 items-center gap-2 text-stone-900 no-underline dark:text-white"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-linear-to-br from-brand-600 to-flame-500 text-white shadow-[0_4px_12px_rgba(204,59,24,0.3)]">
                    <ShoppingBag className="h-5 w-5" />
                  </div>
                  <span className="text-lg font-black tracking-tight whitespace-nowrap sm:text-xl">
                    SinhVien<span className="text-brand-600 dark:text-flame-400">Market</span>
                  </span>
                </Link>
              )}

              <input
                ref={navImageInputRef}
                type="file"
                accept="image/*"
                onChange={handleNavImageChange}
                className="sr-only"
                aria-label="Tải ảnh tìm kiếm AI"
              />

              {!ktxMode && (
              <form
                onSubmit={handleSearchSubmit}
                className="hidden w-64 shrink-0 xl:flex 2xl:w-80"
              >
                <div className="flex w-full items-center overflow-hidden rounded-full border border-brand-200/90 bg-white transition focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20 dark:border-stone-700 dark:bg-stone-800">
                  <Sparkles className="ml-3 h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-flame-400" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Tìm sách, đồ dùng KTX..."
                    className="min-w-0 flex-1 border-0 bg-transparent px-2.5 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 focus:ring-0 focus:outline-none 2xl:text-sm dark:text-white dark:placeholder:text-stone-400"
                  />
                  <button
                    type="button"
                    onClick={() => navImageInputRef.current?.click()}
                    title="Tìm sản phẩm bằng hình ảnh mẫu AI"
                    aria-label="Tìm bằng hình ảnh AI"
                    className="mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-brand-600 transition hover:bg-brand-50 dark:text-flame-300 dark:hover:bg-stone-700"
                  >
                    <Camera className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="submit"
                    aria-label="Tìm kiếm"
                    className="flex h-8 shrink-0 cursor-pointer items-center justify-center bg-brand-600 px-3.5 text-white transition hover:bg-brand-700"
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
              )}

              <div className="hidden items-center gap-0.5 xl:flex 2xl:gap-1">
                {ktxMode ? (
                  <Link
                    href="/products"
                    data-testid="ktx-back-market"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-200 px-3 py-1.5 text-[13px] font-bold whitespace-nowrap text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-stone-800"
                  >
                    <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
                    Chợ SinhVienMarket
                  </Link>
                ) : (
                  <>
                <Link
                  href="/"
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1.5 text-[13px] font-semibold whitespace-nowrap transition 2xl:gap-1.5 2xl:px-2.5 2xl:py-2 2xl:text-sm",
                    pathname === "/"
                      ? "svm-nav-active bg-brand-50 font-bold text-brand-600 dark:bg-brand-500/15 dark:text-flame-300"
                      : "text-stone-600 hover:bg-brand-50/70 hover:text-brand-600 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white",
                  )}
                >
                  <Home className="h-3.5 w-3.5 shrink-0 2xl:h-4 2xl:w-4" />
                  Trang chủ
                </Link>

                <Link
                  href="/products"
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1.5 text-[13px] font-semibold whitespace-nowrap transition 2xl:gap-1.5 2xl:px-2.5 2xl:py-2 2xl:text-sm",
                    pathname.startsWith("/products") &&
                      pathname !== "/products/create"
                      ? "svm-nav-active bg-brand-50 font-bold text-brand-600 dark:bg-brand-500/15 dark:text-flame-300"
                      : "text-stone-600 hover:bg-brand-50/70 hover:text-brand-600 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white",
                  )}
                >
                  <Grid className="h-3.5 w-3.5 shrink-0 2xl:h-4 2xl:w-4" />
                  Sản phẩm
                </Link>

                <div ref={ktxMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    data-testid="nav-ktx-trigger"
                    onClick={() => {
                      setKtxMenuOpen((prev) => !prev);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-xl px-2 py-1.5 text-[13px] font-semibold whitespace-nowrap transition 2xl:gap-1.5 2xl:px-2.5 2xl:py-2 2xl:text-sm",
                      pathname.startsWith("/residence") ||
                        pathname.startsWith("/rentals")
                        ? "svm-nav-active bg-brand-50 font-bold text-brand-600 dark:bg-brand-500/15 dark:text-flame-300"
                        : "text-stone-600 hover:bg-brand-50/70 hover:text-brand-600 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white",
                    )}
                  >
                    <ClipboardList className="h-3.5 w-3.5 shrink-0 text-brand-600 2xl:h-4 2xl:w-4 dark:text-flame-400" />
                    Ký túc xá
                    <ChevronDown
                      className={cn(
                        "h-3 w-3 shrink-0 opacity-75 transition-transform",
                        ktxMenuOpen && "rotate-180",
                      )}
                    />
                  </button>

                  {ktxMenuOpen && (
                    <div className="absolute left-0 mt-2 w-72 overflow-hidden rounded-2xl border border-brand-100 bg-surface p-2 text-fg shadow-2xl dark:border-border">
                      <div className="px-3 py-1.5 text-[11px] font-extrabold tracking-wider text-muted uppercase">
                        Dịch vụ nội trú KTX
                      </div>
                      {[
                        {
                          href: "/residence",
                          label: "Hồ sơ & Hợp đồng lưu trú",
                          desc: "Đăng ký phòng KTX & theo dõi hợp đồng",
                        },
                        {
                          href: "/residence/announcements",
                          label: "Thông báo & Nội quy",
                          desc: "Bản tin, sự kiện và quy định KTX",
                        },
                        {
                          href: "/residence/finance",
                          label: "Hóa đơn & Phí lưu trú",
                          desc: "Tra cứu công nợ và gửi xác nhận đóng phí",
                        },
                        {
                          href: "/residence/services",
                          label: "Yêu cầu sửa chữa & Hỗ trợ",
                          desc: "Báo hỏng điện nước, dịch vụ phòng ở",
                        },
                        {
                          href: "/residence/assistant",
                          label: "Trợ lý Nội quy KTX",
                          desc: "Hỏi đáp nhanh quy định giờ giấc, sinh hoạt",
                        },
                        {
                          href: "/rentals",
                          label: "Mặt bằng cho thuê KTX",
                          desc: "Ki-ốt dịch vụ sinh viên trong khuôn viên",
                        },
                        {
                          href: "/nearby",
                          label: "Đồ cũ quanh tôi & điểm hẹn",
                          desc: "Món đồ trong bán kính 1–5 km, điểm giao nhận an toàn",
                        },
                      ].map((item) => (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setKtxMenuOpen(false)}
                          className={cn(
                            "block rounded-xl px-3 py-2 transition hover:bg-brand-50/60 dark:hover:bg-surface-2",
                            pathname === item.href &&
                              "bg-brand-50 font-bold text-primary dark:bg-brand-500/10",
                          )}
                        >
                          <div className="text-sm font-bold text-fg">
                            {item.label}
                          </div>
                          <div className="text-xs text-muted">{item.desc}</div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <Link
                  href="/#giveaway"
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1.5 text-[13px] font-semibold whitespace-nowrap text-brand-600 transition hover:bg-brand-50 2xl:gap-1.5 2xl:px-2.5 2xl:py-2 2xl:text-sm dark:text-flame-300 dark:hover:bg-stone-800"
                >
                  <Gift className="h-3.5 w-3.5 shrink-0 2xl:h-4 2xl:w-4" />
                  Giveaway
                </Link>
                  </>
                )}

                {user ? (
                  <>
                    {isAdmin ? (
                      <Link
                        href="/admin"
                        className="ml-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap text-brand-700 shadow-xs transition hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/20 dark:text-flame-200"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-flame-300" />
                        Admin Panel
                      </Link>
                    ) : ktxMode ? null : (
                      <Link
                        href="/products/create"
                        aria-label="Đăng sản phẩm"
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-brand-600 px-2.5 py-1.5 text-[13px] font-semibold whitespace-nowrap text-white shadow-xs transition hover:bg-brand-700 2xl:gap-1.5 2xl:px-3 2xl:py-2 2xl:text-sm"
                      >
                        <PlusCircle className="h-3.5 w-3.5 shrink-0 2xl:h-4 2xl:w-4" />
                        Đăng bán
                      </Link>
                    )}

                    <div ref={notifMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setNotifOpen((prev) => !prev)}
                        aria-label="Thông báo"
                        className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-stone-600 transition hover:bg-brand-50 hover:text-brand-600 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-white"
                      >
                        <Bell className="h-4 w-4" />
                        <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-brand-600" />
                      </button>

                      {notifOpen && (
                        <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-2xl border border-border bg-surface text-fg shadow-2xl">
                          <div className="border-b border-border px-4 py-2.5 text-xs font-extrabold tracking-wider text-muted uppercase">
                            Thông báo hệ thống
                          </div>
                          <div className="divide-y divide-border text-xs">
                            <div className="px-4 py-3">
                              <p className="font-bold text-fg">
                                🎉 Chào mừng đến với SinhVienMarket!
                              </p>
                              <p className="mt-0.5 text-muted">
                                Hệ thống chợ sinh viên KTX đã liên kết đồng bộ cả cổng Sinh Viên và Admin Panel.
                              </p>
                            </div>
                            <div className="px-4 py-3">
                              <p className="font-bold text-fg">
                                🎁 Sự kiện Giveaway đang mở
                              </p>
                              <p className="mt-0.5 text-muted">
                                Tham gia bốc thăm trúng thưởng miễn phí ngay tại trang chủ.
                              </p>
                            </div>
                          </div>
                          <Link
                            href="/notifications"
                            onClick={() => setNotifOpen(false)}
                            className="block border-t border-border px-4 py-3 text-center text-xs font-bold text-primary hover:bg-surface-2"
                          >
                            Xem tất cả thông báo
                          </Link>
                        </div>
                      )}
                    </div>

                    <MyResidenceChip user={user} compact greet className="ml-0.5" />

                    <ThemeToggle />

                    <div ref={userMenuRef} className="relative ml-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setUserMenuOpen((prev) => !prev)}
                        className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-brand-100 bg-brand-50/70 px-2 py-1.5 text-xs font-semibold whitespace-nowrap text-stone-800 transition hover:bg-brand-100/70 2xl:gap-2 2xl:px-2.5 2xl:text-sm dark:border-stone-700 dark:bg-stone-800 dark:text-white dark:hover:bg-stone-700"
                      >
                        <UserAvatar
                          userId={user.id}
                          name={user.name}
                          size="xs"
                          className={cn("2xl:h-7 2xl:w-7", residenceLook?.ring)}
                        />
                        <span className="max-w-[110px] truncate 2xl:max-w-[160px]">
                          {user.name}
                        </span>
                        <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
                      </button>

                      {userMenuOpen && (
                        <div className="absolute right-0 mt-2 max-h-[calc(100vh-5rem)] w-60 overflow-y-auto rounded-2xl border border-brand-100 bg-surface py-2 text-fg shadow-2xl dark:border-border">
                          <div className="border-b border-border px-4 py-2.5">
                            <p className="truncate text-sm font-extrabold text-fg">
                              {user.name}
                            </p>
                            <p className="truncate text-xs text-muted">
                              {user.email}
                            </p>
                            {residenceLook && (
                              <div className="mt-2 space-y-0.5">
                                <MyResidenceChip user={user} />
                                {residenceLook.detail && (
                                  <p data-testid="my-residence-detail" className="text-[11px] text-muted">
                                    {residenceLook.detail}
                                  </p>
                                )}
                              </div>
                            )}
                            <span
                              className={cn(
                                "mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                                isAdmin
                                  ? "bg-brand-500/15 text-brand-700 dark:text-flame-300"
                                  : "bg-brand-500/15 text-brand-600 dark:text-flame-300",
                              )}
                            >
                              {isAdmin ? (
                                <>
                                  <ShieldCheck className="h-3 w-3" />
                                  Quản trị viên
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3 w-3" />
                                  Sinh viên đã xác thực
                                </>
                              )}
                            </span>
                          </div>

                          <div className="py-1">
                            {isAdmin ? (
                              <>
                                <Link
                                  href="/admin"
                                  onClick={() => setUserMenuOpen(false)}
                                  className="flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-brand-600 transition hover:bg-brand-50/60 dark:text-flame-400 dark:hover:bg-surface-2"
                                >
                                  <ShieldCheck className="h-4 w-4" />
                                  Vào trang Quản trị (/admin)
                                </Link>
                                <Link
                                  href="/admin/residence"
                                  onClick={() => setUserMenuOpen(false)}
                                  className="flex items-center gap-2.5 px-4 py-2 text-sm font-semibold text-fg transition hover:bg-brand-50/60 dark:hover:bg-surface-2"
                                >
                                  <ClipboardList className="h-4 w-4 text-brand-600" />
                                  Xét duyệt KTX
                                </Link>
                              </>
                            ) : (
                              personalMenuGroups(user).map((group) => (
                                <div
                                  key={group.id}
                                  data-testid={`menu-group-${group.id}`}
                                  className="border-t border-border/60 py-1 first:border-t-0"
                                >
                                  <p className="px-4 pt-1.5 pb-0.5 text-[10px] font-black tracking-wider text-muted uppercase">
                                    {group.title}
                                  </p>
                                  {group.items.map(({ href, label, icon: Icon }) => (
                                    <Link
                                      key={href}
                                      href={href}
                                      onClick={() => setUserMenuOpen(false)}
                                      className="flex items-center gap-2.5 px-4 py-1.5 text-sm font-semibold text-fg transition hover:bg-brand-50/60 dark:hover:bg-surface-2"
                                    >
                                      <Icon className="h-4 w-4 text-brand-600" />
                                      {label}
                                    </Link>
                                  ))}
                                </div>
                              ))
                            )}
                          </div>

                          <div className="border-t border-border pt-1">
                            <button
                              type="button"
                              disabled={loggingOut}
                              onClick={handleLogout}
                              className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                            >
                              <LogOut className="h-4 w-4" />
                              {loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="ml-2 flex shrink-0 items-center gap-2">
                    <ThemeToggle />

                    <Link
                      href="/login"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold whitespace-nowrap text-stone-700 transition hover:bg-brand-50 hover:text-brand-600 dark:text-stone-200 dark:hover:bg-stone-800"
                    >
                      <LogIn className="h-4 w-4 shrink-0" />
                      Đăng nhập
                    </Link>

                    <Link
                      href="/register"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-linear-to-r from-brand-600 to-flame-600 px-3.5 py-2 text-sm font-bold whitespace-nowrap text-white shadow-[0_4px_14px_rgba(204,59,24,0.3)] transition hover:-translate-y-0.5 hover:brightness-105"
                    >
                      <UserPlus className="h-4 w-4 shrink-0" />
                      Đăng ký
                    </Link>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 xl:hidden">
                <MyResidenceChip user={user} compact greet />
                <ThemeToggle />
                <button
                  type="button"
                  onClick={() => setMobileOpen((prev) => !prev)}
                  aria-label="Mở menu"
                  className="rounded-xl p-2 text-stone-700 hover:bg-brand-50 dark:text-white dark:hover:bg-stone-800"
                >
                  {mobileOpen ? (
                    <X className="h-6 w-6" />
                  ) : (
                    <Menu className="h-6 w-6" />
                  )}
                </button>
              </div>
            </div>

            {mobileOpen && (
              <div className="space-y-3 border-t border-brand-100 pt-3 pb-4 xl:hidden dark:border-stone-800">
                <form onSubmit={handleSearchSubmit}>
                  <div className="flex items-center overflow-hidden rounded-full border border-brand-200 bg-brand-50/50 dark:border-stone-700 dark:bg-stone-800">
                    <Sparkles className="ml-3.5 h-4 w-4 shrink-0 text-brand-600" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Tìm bằng AI: sách, đồ KTX, ảnh mẫu..."
                      className="flex-1 bg-transparent px-3 py-2 text-sm text-stone-800 placeholder:text-stone-400 focus:outline-none dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => navImageInputRef.current?.click()}
                      aria-label="Tìm bằng hình ảnh AI"
                      className="px-2.5 text-brand-600"
                    >
                      <Camera className="h-4 w-4" />
                    </button>
                    <button
                      type="submit"
                      className="bg-brand-600 px-4 py-2 text-white"
                    >
                      <Search className="h-4 w-4" />
                    </button>
                  </div>
                </form>

                <div className="flex flex-col gap-1">
                  <Link
                    href="/"
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-700 hover:bg-brand-50 hover:text-brand-600 dark:text-stone-200 dark:hover:bg-stone-800"
                  >
                    <Home className="h-4 w-4" />
                    Trang chủ
                  </Link>
                  <Link
                    href="/products"
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-700 hover:bg-brand-50 hover:text-brand-600 dark:text-stone-200 dark:hover:bg-stone-800"
                  >
                    <Grid className="h-4 w-4" />
                    Sản phẩm
                  </Link>
                  <Link
                    href="/#giveaway"
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:text-flame-300 dark:hover:bg-stone-800"
                  >
                    <Gift className="h-4 w-4" />
                    Sự kiện Giveaway
                  </Link>

                  {user ? (
                    <>
                      {isAdmin && (
                        <>
                          <Link
                            href="/admin"
                            onClick={() => setMobileOpen(false)}
                            className="flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2.5 text-sm font-bold text-brand-700 dark:bg-brand-500/20 dark:text-flame-200"
                          >
                            <ShieldCheck className="h-4 w-4" />
                            Vào Admin Panel (/admin)
                          </Link>
                          <Link
                            href="/admin/residence"
                            onClick={() => setMobileOpen(false)}
                            className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-700 hover:bg-brand-50 dark:text-stone-200 dark:hover:bg-stone-800"
                          >
                            <ClipboardList className="h-4 w-4" />
                            Xét duyệt KTX
                          </Link>
                        </>
                      )}
                      {!isAdmin &&
                        personalMenuGroups(user).map((group) => (
                          <div key={group.id} className="pt-1">
                            <p className="px-3 pb-0.5 text-[10px] font-black tracking-wider text-muted uppercase">
                              {group.title}
                            </p>
                            {group.items.map(({ href, label, icon: Icon }) => (
                              <Link
                                key={href}
                                href={href}
                                onClick={() => setMobileOpen(false)}
                                className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-700 hover:bg-brand-50 dark:text-stone-200 dark:hover:bg-stone-800"
                              >
                                <Icon className="h-4 w-4" />
                                {label}
                              </Link>
                            ))}
                          </div>
                        ))}
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-bold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-stone-800"
                      >
                        <LogOut className="h-4 w-4" />
                        Đăng xuất ({user.name})
                      </button>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/login"
                        onClick={() => setMobileOpen(false)}
                        className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-700 hover:bg-brand-50 dark:text-stone-200 dark:hover:bg-stone-800"
                      >
                        <LogIn className="h-4 w-4" />
                        Đăng nhập
                      </Link>
                      <Link
                        href="/register"
                        onClick={() => setMobileOpen(false)}
                        className="flex items-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-bold text-white"
                      >
                        <UserPlus className="h-4 w-4" />
                        Đăng ký tài khoản
                      </Link>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </nav>

        {!focusRoute && <FeaturedEventBanner />}

        <div className="mx-auto w-full max-w-7xl px-4 pt-3">
          <FlashBanner />
        </div>

        <main className="flex-1">
          <div key={pathname} className="page-enter">
            {children}
          </div>
        </main>

        <footer className="mt-16 border-t border-brand-100 bg-white py-12 text-stone-600 dark:border-stone-800 dark:bg-stone-950 dark:text-stone-400">
          <div className="mx-auto max-w-7xl px-4">
            <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
              <div className="md:col-span-5">
                <div className="flex items-center gap-2 text-lg font-black text-stone-900 dark:text-white">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
                    <ShoppingBag className="h-4 w-4" />
                  </div>
                  SinhVien<span className="text-brand-600 dark:text-flame-400">Market</span>
                </div>
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-stone-500 dark:text-stone-400">
                  Nền tảng mua bán, trao đổi & đấu giá ngược dành riêng cho sinh viên{" "}
                  <strong className="text-stone-800 dark:text-white">KTX Đại học Quốc gia</strong>.
                  Tiết kiệm chi phí, kết nối cộng đồng sinh viên.
                </p>
              </div>

              <div className="md:col-span-3">
                <h3 className="mb-3 text-xs font-extrabold tracking-wider text-stone-900 uppercase dark:text-white">
                  Khám phá
                </h3>
                <ul className="space-y-2 text-sm">
                  <li>
                    <Link
                      href="/products"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Tất cả sản phẩm
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/products?type=auction"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Đấu giá ngược
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/products?type=exchange"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Trao đổi đồ dùng
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/leaderboard"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Bảng xếp hạng người bán
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="md:col-span-4">
                <h3 className="mb-3 text-xs font-extrabold tracking-wider text-stone-900 uppercase dark:text-white">
                  Cổng truy cập nhanh
                </h3>
                <ul className="space-y-2 text-sm">
                  <li>
                    <Link
                      href="/login"
                      onClick={(event) => {
                        event.preventDefault();
                        void handleQuickAccessClick({ href: "/login" });
                      }}
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Đăng nhập
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/register"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Đăng ký tài khoản
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/app"
                      data-testid="footer-app-link"
                      className="text-stone-600 transition hover:text-brand-600 dark:text-stone-400 dark:hover:text-white"
                    >
                      Tải ứng dụng Android
                    </Link>
                  </li>
                </ul>
              </div>
            </div>

            <div className="mt-10 border-t border-brand-100 pt-6 text-center text-xs text-stone-400 dark:border-stone-800">
              © 2026 SinhVienMarket — Hệ thống Thương mại Điện tử Sinh viên (Next.js 16 + React 19 + Tailwind CSS 4)
            </div>
          </div>
        </footer>
      </div>
      {!focusRoute && !loadingUser && <RulesAssistantFab user={user} />}
      {portalNotice && (
        <PortalAccessDialog
          title={portalNotice.title}
          description={portalNotice.description}
          confirmLabel={portalNotice.confirmLabel}
          busy={loggingOut}
          onClose={() => setPortalNotice(null)}
          onConfirm={
            portalNotice.intent === "switch-account" ||
            portalNotice.intent === "open-admin"
              ? handlePortalNoticeConfirm
              : undefined
          }
        />
      )}
    </MainShellContext.Provider>
  );
}
