<?php

namespace App\Controllers;

use App\Models\MarketplaceMatching;
use App\Models\Product;
use App\Models\RateLimiter;
use App\Services\BuyerRequestValidator;
use App\Services\GoogleAiService;
use App\Services\Matching\MarketPriceResearch;
use App\Services\Matching\PriceAdvisor;
use Core\ApiController;

/**
 * POST /api/marketplace/price-advice — "Trợ lý trả giá AI".
 *
 * Body, one of:
 *   { productId, research? }               advice for an existing sale listing; the viewer is the
 *                                          buyer, or the seller when it is their own listing;
 *   { title, categoryId, condition,        seller advice while writing a new listing.
 *     imageDataUrl?, research? }
 *
 * Steps for a new listing: (1) when a photo is sent, Gemini scans it first (what the item is,
 * its real condition); (2) with research=true, Gemini + Google Search looks up the price in
 * Vietnam, new and second-hand, with the web pages used; (3) PriceAdvisor blends that with
 * comparable listings on the marketplace (deterministic). Every answer carries `attribution`,
 * the "Định giá … – Nguồn: …" line shown to users. Gemini also rewrites the buyer's message;
 * its text is used only if it keeps the offered amount.
 */
class PriceAdviceApiController extends ApiController
{
    public const LIMIT = 20;
    public const WINDOW_SECONDS = 300;
    /** Image scans and web look-ups cost AI quota: a tighter budget, then marketplace data only. */
    public const RESEARCH_LIMIT = 8;
    public const RESEARCH_WINDOW_SECONDS = 600;
    /** Shown with every no-photo suggestion: a photo lets us judge the real condition. User-facing text speaks as "chúng tôi". */
    public const NO_IMAGE_NOTE = 'Gợi ý này chưa có ảnh nên chúng tôi chỉ dựa vào tên món và tình trạng bạn chọn. '
        . 'Nếu bạn thêm ảnh sản phẩm, chúng tôi sẽ quét tình trạng thật của món đồ trước rồi mới định giá, kết quả sẽ sát hơn.';

    public function advise(): void
    {
        $user = $this->requireApiAuth();
        $this->requireCsrf();
        $userId = (int)$user['id'];
        if (!(new RateLimiter())->hit('price_advice', 'user:' . $userId, self::LIMIT, self::WINDOW_SECONDS)) {
            $this->error('RATE_LIMITED', 'Bạn hỏi giá quá nhanh. Vui lòng thử lại sau ít phút.', 429);
        }
        $data = $this->requestData();
        $products = new Product();
        $matching = new MarketplaceMatching();
        $research = filter_var($data['research'] ?? false, FILTER_VALIDATE_BOOL);
        $notes = [];

        $productId = filter_var($data['productId'] ?? null, FILTER_VALIDATE_INT);
        if ($productId) {
            $product = $products->findById((int)$productId);
            if (!$product || $product['status'] !== 'active') {
                $this->notFound('Không tìm thấy tin đăng đang bán.');
            }
            if ($product['type'] !== 'sale' || (int)$product['price'] <= 0) {
                $this->validationError('Trợ lý trả giá chỉ áp dụng cho tin bán có giá.');
            }
            $sellerId = (int)$product['user_id'];
            $role = $sellerId === $userId ? 'seller' : 'buyer';
            $context = ['role' => $role];
            if ($role === 'buyer') {
                $mine = $matching->currentBuildingId($userId);
                $theirs = $matching->currentBuildingId($sellerId);
                if ($mine !== null && $mine === $theirs) {
                    $context['sameBuilding'] = true;
                    $context['buildingName'] = $matching->buildingName($mine);
                }
            }
            $target = [
                'title' => (string)$product['title'], 'condition' => (string)$product['condition'],
                'price' => (int)$product['price'], 'createdAt' => $product['created_at'] ?? null,
            ];
            $market = null;
            if ($research && $this->researchAllowed($userId, $notes)) {
                $market = MarketPriceResearch::marketPrices((string)$product['title']);
                if ($market === null) {
                    $notes[] = 'Chưa tra được giá thị trường lúc này; giá dựa trên dữ liệu trong sàn.';
                }
            }
            $context['market'] = $market;
            $advice = PriceAdvisor::advise($target, $products->priceComparables((int)$product['category_id'], (int)$product['id']), $context);
            $advice['productId'] = (int)$product['id'];
            $advice['listPrice'] = (int)$product['price'];
            [$advice['message'], $advice['messageSource']] = $this->message($advice, (string)$product['title']);
            $this->success($this->withSources($advice, null, $market, $notes, $advice['fairPrice']));
        }

        $title = trim((string)($data['title'] ?? ''));
        $categoryId = filter_var($data['categoryId'] ?? null, FILTER_VALIDATE_INT);
        $condition = (string)($data['condition'] ?? 'used');
        if (mb_strlen($title) < 3 || mb_strlen($title) > 150) {
            $this->validationError('Nhập tên món đồ (3–150 ký tự) để được gợi ý giá.');
        }
        if (!$categoryId || $categoryId < 1) {
            $this->validationError('Chọn danh mục để được gợi ý giá.');
        }
        if (!(new \App\Models\Category())->findById((int)$categoryId)) {
            $this->validationError('Danh mục không hợp lệ.');
        }
        if (!isset(PriceAdvisor::CONDITION_FACTOR[$condition])) {
            $this->validationError('Tình trạng không hợp lệ.');
        }
        try {
            [$imageMime, $imageBytes] = BuyerRequestValidator::image($data['imageDataUrl'] ?? null);
        } catch (\InvalidArgumentException $e) {
            $this->validationError(str_replace('Ảnh tham khảo', 'Ảnh sản phẩm', $e->getMessage()));
        }

        $scan = null;
        $market = null;
        $effective = $condition;
        // What the AI did, in order, so the seller sees the photo was checked before any price.
        $steps = [
            'scan' => $imageBytes === null ? 'skipped' : 'failed',
            'market' => $research ? 'failed' : 'skipped',
            'blend' => 'done',
        ];
        if (($imageBytes !== null || $research) && $this->researchAllowed($userId, $notes)) {
            // Worst case: scan 25 s + web search 20 s + Gemini estimate 12 s = 57 s, above PHP's default 30 s.
            @set_time_limit(90);
            if ($imageBytes !== null) {
                // Step 1: look at the photo before any number is given.
                $scan = MarketPriceResearch::scanImage($imageBytes, (string)$imageMime, $title);
                if ($scan === null) {
                    $notes[] = 'Chúng tôi chưa quét được ảnh lúc này; giá tính theo tình trạng bạn chọn.';
                } elseif (!$scan['matchesTitle'] && $scan['confidence'] !== 'low') {
                    // A photo of something else says nothing about this item's condition.
                    $steps['scan'] = 'mismatch';
                    $notes[] = "Ảnh có vẻ không khớp tiêu đề: chúng tôi thấy “{$scan['item']}” trong ảnh. Kiểm tra lại ảnh hoặc tiêu đề trước khi đăng; giá tính theo tiêu đề.";
                } else {
                    $steps['scan'] = 'done';
                    $effective = PriceAdvisor::cautiousCondition($condition, $scan['condition'], $scan['confidence']);
                }
            }
            if ($research) {
                // Step 2: the market price outside the platform, for the item the photo shows.
                $market = MarketPriceResearch::marketPrices(self::researchQuery($title, $scan));
                if ($market === null) {
                    $notes[] = 'Chưa tra được giá thị trường lúc này; giá dựa trên dữ liệu trong sàn.';
                } else {
                    $steps['market'] = ($market['method'] ?? '') === 'ai_estimate' ? 'estimate' : 'done';
                }
            }
        }

        // Step 3: blend with comparable listings on the marketplace.
        $advice = PriceAdvisor::advise(['title' => $title, 'condition' => $effective],
            $products->priceComparables((int)$categoryId), ['role' => 'seller', 'market' => $market]);
        $advice['message'] = null;
        $advice['messageSource'] = null;
        $advice['sellerCondition'] = $condition;
        $advice['imageProvided'] = $imageBytes !== null;
        $advice['imageHint'] = $imageBytes === null ? self::NO_IMAGE_NOTE : null;
        $advice['steps'] = $steps;
        if ($scan !== null) {
            $scan['adjusted'] = $effective !== $condition;
        }
        $this->success($this->withSources($advice, $scan, $market, $notes, $advice['suggestedListPrice']));
    }

    /** Spend one unit of the research budget; when it is used up, say so and carry on without. */
    private function researchAllowed(int $userId, array &$notes): bool
    {
        if ((new RateLimiter())->hit('price_research', 'user:' . $userId, self::RESEARCH_LIMIT, self::RESEARCH_WINDOW_SECONDS)) {
            return true;
        }
        $notes[] = 'Bạn đã dùng hết lượt quét ảnh / tra giá thị trường (8 lần mỗi 10 phút); lần này chỉ dùng dữ liệu trong sàn.';
        return false;
    }

    /** What to look up on the web: the seller's title, made more precise by brand/model seen in the photo. */
    private static function researchQuery(string $title, ?array $scan): string
    {
        if ($scan === null || $scan['confidence'] === 'low' || !$scan['matchesTitle']) {
            return $title;
        }
        $query = $title;
        foreach ([$scan['brand'], $scan['model']] as $extra) {
            if ($extra !== null && mb_stripos($query, $extra) === false) {
                $query .= ' ' . $extra;
            }
        }
        return mb_substr($query, 0, 150);
    }

    /** Adds the image scan, the market look-up, the notes and the "Nguồn: …" line. */
    private function withSources(array $advice, ?array $scan, ?array $market, array $notes, ?int $price): array
    {
        $sources = $market['sources'] ?? [];
        $advice['imageScan'] = $scan;
        $advice['market'] = $market === null ? null : [
            'newPrice' => $market['newPrice'], 'usedLow' => $market['usedLow'], 'usedHigh' => $market['usedHigh'],
            'note' => $market['note'], 'method' => $market['method'], 'sources' => $sources,
            'cached' => (bool)($market['cached'] ?? false),
        ];
        $advice['notes'] = array_values(array_unique($notes));
        $advice['attribution'] = $advice['fairRange'] === null
            ? null
            : PriceAdvisor::attribution($price, count($advice['comparables']), $scan !== null, $market['method'] ?? null, $sources,
                ($advice['messageSource'] ?? null) === 'ai');
        return $advice;
    }

    /** @return array{0:?string, 1:?string} message and where it came from ('ai' | 'template') */
    private function message(array $advice, string $title): array
    {
        $draft = PriceAdvisor::draftMessage($advice, $title);
        if ($draft === null) {
            return [null, null];
        }
        $amount = PriceAdvisor::vnd((int)$advice['suggestedOffer']);
        $prompt = "Viết lại tin nhắn trả giá dưới đây cho tự nhiên, lịch sự, kiểu sinh viên nói chuyện với nhau "
            . "(xưng mình – bạn), tối đa 45 chữ, KHÔNG đổi số tiền {$amount}, không thêm điều kiện mới, "
            . "không dùng markdown, chỉ trả về đúng tin nhắn:\n\n" . $draft;
        $ai = GoogleAiService::tryAsk($prompt, 8);
        $ai = $ai === null ? '' : trim(str_replace(['**', '__', '"'], '', $ai));
        $digits = fn (string $s): string => preg_replace('/\D/', '', $s);
        // Keep the model's wording only when it still states the exact offer.
        if ($ai !== '' && mb_strlen($ai) <= 400 && str_contains($digits($ai), $digits($amount))) {
            return [$ai, 'ai'];
        }
        return [$draft, 'template'];
    }
}
