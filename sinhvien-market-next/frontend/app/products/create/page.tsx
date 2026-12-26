"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, LoaderCircle, PackagePlus, Sparkles } from "lucide-react";
import {
  FlowAlert,
  UserFlowApp,
  UserFlowLayout,
} from "@/components/flows/FlowFrame";
import { useMainShell } from "@/components/layout/MainShell";
import { Button } from "@/components/ui/Button";
import { getMarketplaceCategories } from "@/lib/api/marketplace";
import { CONDITION_LABEL, PriceImageScanCard, PriceSourcesBlock, PriceStepsTrace } from "@/components/flows/PriceSources";
import { compressListingImage, createListing, getPriceAdvice, type PriceAdvice } from "@/lib/api/user-flows";
import type { AdminCategory, ProductCondition, ProductType } from "@/lib/types/admin";

const fieldClass =
  "mt-1.5 w-full rounded-xl border border-border bg-bg px-4 py-3 text-sm text-fg outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10";

function CreateListingContent() {
  const { user } = useMainShell();
  const router = useRouter();
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    title: "",
    description: "",
    categoryId: "",
    type: "sale" as ProductType,
    condition: "used" as ProductCondition,
    price: "",
    startPrice: "",
    floorPrice: "",
    decreaseAmount: "5000",
    stepMinutes: "10",
  });
  const [image, setImageFile] = useState<File | undefined>();
  // Local preview of the chosen photo (object URL, released when replaced or on leave).
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  function setImage(file: File | undefined) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = file ? URL.createObjectURL(file) : null;
    setPreviewUrl(previewRef.current);
    setImageFile(file);
  }
  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );
  const [advice, setAdvice] = useState<PriceAdvice | null>(null);
  const [adviceBusy, setAdviceBusy] = useState(false);
  const [adviceError, setAdviceError] = useState("");
  const imageInputRef = useRef<HTMLInputElement>(null);
  // The seller pressed "Thêm ảnh" under a no-photo suggestion: price again once a photo is picked.
  const [rerunWithImage, setRerunWithImage] = useState(false);

  // Step 1 scans the photo (when there is one), step 2 looks up the market price, step 3 blends.
  async function suggestPrice(photo: File | undefined = image) {
    if (!user) return;
    setAdviceBusy(true);
    setAdviceError("");
    try {
      const imageDataUrl = photo ? await compressListingImage(photo) : undefined;
      const result = await getPriceAdvice(user, {
        title: form.title.trim(),
        categoryId: Number(form.categoryId),
        condition: form.condition,
        imageDataUrl,
        research: true,
      });
      setAdvice(result);
      if (result.suggestedListPrice !== null) {
        setForm((current) => ({ ...current, price: String(result.suggestedListPrice) }));
      }
    } catch (cause) {
      setAdviceError(cause instanceof Error ? cause.message : "Không lấy được gợi ý giá.");
    } finally {
      setAdviceBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    getMarketplaceCategories()
      .then((items) => {
        if (active) setCategories(items);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Không tải được danh mục.");
        }
      })
      .finally(() => {
        if (active) setLoadingCategories(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setSaving(true);
    setError("");
    try {
      const created = await createListing(user, {
        title: form.title,
        description: form.description,
        categoryId: Number(form.categoryId),
        type: form.type,
        condition: form.condition,
        image,
        price:
          form.type === "exchange"
            ? null
            : Number(form.type === "auction" ? form.startPrice : form.price),
        ...(form.type === "auction"
          ? {
              startPrice: Number(form.startPrice),
              floorPrice: Number(form.floorPrice),
              decreaseAmount: Number(form.decreaseAmount),
              stepMinutes: Number(form.stepMinutes),
            }
          : {}),
      });
      router.push(`/my-listings?created=${created.id}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Không thể tạo tin đăng.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <UserFlowLayout
      title="Đăng sản phẩm"
      description="Mô tả rõ ràng để sinh viên khác dễ tìm thấy món đồ của bạn."
    >
      <FlowAlert error={error} />
      <form
        onSubmit={submit}
        className="mx-auto max-w-3xl space-y-5 rounded-2xl border border-border bg-surface p-5 sm:p-7"
      >
        <label className="block text-sm font-bold text-fg">
          Tiêu đề tin đăng *
          <input
            required
            minLength={5}
            maxLength={150}
            className={fieldClass}
            placeholder="Ví dụ: Giáo trình Giải tích 1 còn mới"
            value={form.title}
            onChange={(event) =>
              setForm((current) => ({ ...current, title: event.target.value }))
            }
          />
        </label>

        <label className="block text-sm font-bold text-fg">
          Mô tả chi tiết *
          <textarea
            required
            minLength={10}
            maxLength={5000}
            rows={5}
            className={fieldClass}
            placeholder="Mô tả tình trạng, phụ kiện đi kèm, địa điểm giao..."
            value={form.description}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                description: event.target.value,
              }))
            }
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-bold text-fg">
            Danh mục *
            <select
              required
              className={fieldClass}
              disabled={loadingCategories}
              value={form.categoryId}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  categoryId: event.target.value,
                }))
              }
            >
              <option value="">
                {loadingCategories ? "Đang tải..." : "Chọn danh mục"}
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-bold text-fg">
            Tình trạng *
            <select
              className={fieldClass}
              value={form.condition}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  condition: event.target.value as ProductCondition,
                }))
              }
            >
              <option value="new">Mới</option>
              <option value="like_new">Như mới</option>
              <option value="used">Đã sử dụng</option>
            </select>
          </label>
        </div>

        <label className="block text-sm font-bold text-fg">
          Ảnh sản phẩm
          <span className="ml-1 text-xs font-normal text-muted">
            (tải ảnh trước khi bấm gợi ý giá để chúng tôi quét tình trạng thật của món đồ)
          </span>
          <input
            ref={imageInputRef}
            type="file"
            data-testid="listing-image-input"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className={`${fieldClass} file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-primary`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) {
                setImage(undefined);
                setAdvice(null);
                setRerunWithImage(false);
                return;
              }
              if (file.size > 3 * 1024 * 1024) {
                setError("Ảnh sản phẩm không được vượt quá 3MB.");
                event.target.value = "";
                setImage(undefined);
                return;
              }
              setError("");
              setImage(file);
              setAdvice(null);
              if (rerunWithImage) {
                setRerunWithImage(false);
                void suggestPrice(file);
              }
            }}
          />
          {image && previewUrl && (
            <span className="mt-2 flex items-center gap-3 text-xs font-normal text-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
              <img
                src={previewUrl}
                alt="Ảnh sản phẩm đã chọn"
                data-testid="listing-image-preview"
                className="svm-rise-in h-14 w-14 rounded-lg border border-border object-cover"
              />
              <span className="min-w-0 truncate">{image.name}</span>
            </span>
          )}
        </label>

        <label className="block text-sm font-bold text-fg">
          Hình thức *
          <select
            className={fieldClass}
            value={form.type}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                type: event.target.value as ProductType,
              }))
            }
          >
            <option value="sale">Mua bán</option>
            <option value="exchange">Trao đổi</option>
            <option value="auction">Đấu giá ngược</option>
          </select>
        </label>

        {form.type === "sale" && (
          <div>
            <label className="block text-sm font-bold text-fg">
              Giá bán (VNĐ) *
              <input
                required
                type="number"
                min={1000}
                max={1000000000}
                step={1000}
                className={fieldClass}
                value={form.price}
                onChange={(event) =>
                  setForm((current) => ({ ...current, price: event.target.value }))
                }
              />
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={adviceBusy || form.title.trim().length < 3 || !form.categoryId}
                onClick={() => void suggestPrice()}
              >
                {adviceBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {adviceBusy ? (image ? "Đang quét ảnh & tra giá…" : "Đang tra giá thị trường…") : "Gợi ý giá bán (AI)"}
              </Button>
              {form.title.trim().length < 3 || !form.categoryId ? (
                <span className="text-xs text-muted">Nhập tiêu đề và chọn danh mục trước.</span>
              ) : (
                !image && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted">
                    <ImageUp className="h-3.5 w-3.5" />
                    Chưa có ảnh: chúng tôi chỉ tra giá theo tên món.
                  </span>
                )
              )}
            </div>
            {adviceError && <p role="alert" className="mt-1 text-xs font-semibold text-rose-600">{adviceError}</p>}
            {adviceBusy && (
              <div
                role="status"
                data-testid="price-scanning"
                className="svm-rise-in mt-3 flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-3"
              >
                {image && previewUrl ? (
                  <span className="svm-scan h-28 w-28 shrink-0 rounded-xl border border-brand-200 dark:border-brand-800">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                    <img src={previewUrl} alt="" className="h-full w-full object-cover" />
                  </span>
                ) : (
                  <span className="flex h-28 w-28 shrink-0 items-center justify-center rounded-xl border border-dashed border-brand-200 bg-surface text-muted dark:border-brand-800">
                    <ImageUp className="h-6 w-6" aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 text-xs leading-5">
                  <p className="font-bold text-fg">
                    {image ? "Bước 1: Chúng tôi đang quét ảnh để xem tình trạng thật của món đồ…" : "Chúng tôi đang tra giá thị trường theo tên món…"}
                  </p>
                  <p className="text-muted">
                    {image
                      ? "Sau đó chúng tôi tra giá thị trường và so với các món tương tự trên SinhVienMarket."
                      : "Chưa có ảnh nên bỏ qua bước quét ảnh; thêm ảnh để chúng tôi đánh giá sát hơn."}
                  </p>
                </div>
              </div>
            )}
            {advice && !adviceBusy && (
              <div role="status" data-testid="price-suggestion" className="svm-rise-in mt-3 space-y-2 rounded-2xl border border-primary/20 bg-primary/5 p-3">
                {advice.steps && <PriceStepsTrace steps={advice.steps} comparables={advice.platformRange?.count ?? 0} />}
                {advice.imageHint && (
                  <div
                    data-testid="price-image-hint"
                    className="flex flex-wrap items-start gap-2 rounded-xl border border-flame-300 bg-flame-50 p-3 text-xs leading-5 text-flame-900 dark:border-flame-700 dark:bg-flame-500/10 dark:text-flame-100"
                  >
                    <ImageUp className="mt-0.5 h-4 w-4 shrink-0 text-flame-700 dark:text-flame-300" />
                    <p className="min-w-0 flex-1">{advice.imageHint}</p>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setRerunWithImage(true);
                        imageInputRef.current?.click();
                      }}
                    >
                      <ImageUp className="h-4 w-4" />
                      Thêm ảnh để đánh giá lại
                    </Button>
                  </div>
                )}
                {advice.imageScan && (
                  <PriceImageScanCard
                    scan={advice.imageScan}
                    sellerCondition={advice.sellerCondition}
                    conditionUsed={advice.conditionUsed}
                  />
                )}
                {advice.imageScan?.adjusted &&
                  advice.conditionUsed &&
                  advice.conditionUsed !== "worn" &&
                  advice.conditionUsed !== form.condition && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setForm((current) => ({
                          ...current,
                          condition: advice.conditionUsed as ProductCondition,
                        }))
                      }
                    >
                      Đổi tình trạng thành “{CONDITION_LABEL[advice.conditionUsed]}”
                    </Button>
                  )}
                <p className="text-xs leading-5 text-muted">
                  {advice.fairRange && advice.suggestedListPrice !== null
                    ? `Đã điền giá gợi ý ${advice.suggestedListPrice.toLocaleString("vi-VN")}đ (còn chỗ để người mua trả giá), khoảng hợp lý ${advice.fairRange.low.toLocaleString("vi-VN")}đ – ${advice.fairRange.high.toLocaleString("vi-VN")}đ. `
                    : ""}
                  {advice.basis}
                </p>
                <PriceSourcesBlock advice={advice} />
              </div>
            )}
          </div>
        )}

        {form.type === "auction" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["startPrice", "Giá khởi điểm (VNĐ) *"],
                ["floorPrice", "Giá sàn (VNĐ) *"],
                ["decreaseAmount", "Mức giảm mỗi lượt (VNĐ) *"],
                ["stepMinutes", "Khoảng thời gian mỗi lượt (phút) *"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block text-sm font-bold text-fg">
                {label}
                <input
                  required
                  type="number"
                  min={key === "stepMinutes" ? 1 : 1000}
                  max={key === "stepMinutes" ? 10080 : 1000000000}
                  step={key === "stepMinutes" ? 1 : 1000}
                  className={fieldClass}
                  value={form[key]}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
              </label>
            ))}
          </div>
        )}

        {form.type === "exchange" && (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Với tin trao đổi, hãy ghi rõ món đồ bạn muốn đổi trong phần mô tả.
            Thỏa thuận sẽ được thực hiện qua tin nhắn với người bán.
          </p>
        )}

        <div className="rounded-xl bg-surface-2 px-4 py-3 text-xs leading-5 text-muted">
          Tin đăng mới có thể cần được duyệt trước khi hiển thị công khai. Ảnh
          được giới hạn tối đa 3MB.
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={saving || loadingCategories}>
            {saving ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <PackagePlus className="h-4 w-4" />
            )}
            {saving ? "Đang đăng..." : "Đăng tin"}
          </Button>
        </div>
      </form>
    </UserFlowLayout>
  );
}

export default function CreateListingPage() {
  return (
    <UserFlowApp>
      <CreateListingContent />
    </UserFlowApp>
  );
}
