import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../api/services.dart';
import '../state/session.dart';
import '../ui/format.dart';
import '../ui/theme.dart';
import '../ui/residence_badge.dart';
import '../ui/widgets.dart';
import 'chat_screen.dart';

class ProductScreen extends StatefulWidget {
  const ProductScreen({super.key, required this.productId});

  final int productId;

  @override
  State<ProductScreen> createState() => _ProductScreenState();
}

class _ProductScreenState extends State<ProductScreen> {
  Product? _product;
  Object? _error;
  bool _busy = false;
  bool? _wished;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final p = await Api.product(widget.productId);
      if (mounted) setState(() => _product = p);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  bool get _isMine => Session.instance.user?.id == _product?.sellerId;

  Future<bool> _ensureSignedIn() async {
    if (Session.instance.signedIn) return true;
    await Navigator.of(context).pushNamed('/login');
    return Session.instance.signedIn;
  }

  Future<void> _chat() async {
    if (!await _ensureSignedIn() || !mounted) return;
    setState(() => _busy = true);
    try {
      final conversation = await Api.startConversation(widget.productId);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(conversation: conversation)));
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _wishlist() async {
    if (!await _ensureSignedIn() || !mounted) return;
    try {
      final added = await Api.toggleWishlist(widget.productId);
      if (!mounted) return;
      setState(() => _wished = added);
      showSnack(context, added ? 'Đã thêm vào yêu thích' : 'Đã bỏ khỏi yêu thích');
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    }
  }

  Future<void> _buy() async {
    final product = _product!;
    if (!await _ensureSignedIn() || !mounted) return;
    final orderId = await showModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _CheckoutSheet(product: product),
    );
    if (orderId == null || !mounted) return;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Đặt mua thành công'),
        content: Text('Đơn #$orderId đã được gửi tới người bán. Theo dõi trong "Tôi → Đơn mua".'),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Tiếp tục xem')),
          FilledButton(
            onPressed: () {
              Navigator.of(dialogContext).pop();
              Navigator.of(context).pushNamed('/orders');
            },
            child: const Text('Xem đơn'),
          ),
        ],
      ),
    );
    if (mounted) Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final p = _product;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Chi tiết sản phẩm'),
        actions: [
          IconButton(
            tooltip: 'Yêu thích',
            icon: Icon(_wished == true ? Icons.favorite : Icons.favorite_border),
            onPressed: p == null ? null : _wishlist,
          ),
          IconButton(
            tooltip: 'Mở trên web',
            icon: const Icon(Icons.open_in_browser),
            onPressed: () => openWeb(context, '/products/${widget.productId}'),
          ),
        ],
      ),
      body: p == null
          ? (_error != null ? ErrorState(_error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
          : ListView(children: [
              AspectRatio(aspectRatio: 1, child: NetImage(p.imageUrl, fit: BoxFit.contain)),
              Container(
                color: Colors.white,
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  PriceText(p, size: 22),
                  if (p.type == 'auction') _AuctionInfo(p),
                  const SizedBox(height: 6),
                  Text(p.title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 8),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    _Tag(typeLabel(p.type)),
                    _Tag(conditionLabel(p.condition)),
                    if (p.categoryName.isNotEmpty) _Tag(p.categoryName),
                    if (p.createdAt.isNotEmpty) _Tag('Đăng ${timeAgo(p.createdAt)}'),
                  ]),
                ]),
              ),
              const SizedBox(height: 8),
              Container(
                color: Colors.white,
                child: ListTile(
                  leading: CircleAvatar(
                    backgroundColor: Brand.primary.withValues(alpha: .1),
                    child: Text(p.sellerName.isEmpty ? '?' : p.sellerName.characters.first.toUpperCase(),
                        style: const TextStyle(color: Brand.primary, fontWeight: FontWeight.w700)),
                  ),
                  title: Row(children: [
                    Flexible(child: Text(p.sellerName, overflow: TextOverflow.ellipsis)),
                    if (p.sellerVerified) ...[
                      const SizedBox(width: 4),
                      const Icon(Icons.verified, size: 16, color: Brand.primary),
                    ],
                  ]),
                  subtitle: Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    Text(p.sellerVerified ? 'Sinh viên đã xác thực' : 'Người bán'),
                    ResidentBadge(resident: p.sellerResident, building: p.sellerBuilding),
                  ]),
                ),
              ),
              const SizedBox(height: 8),
              Container(
                color: Colors.white,
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Mô tả sản phẩm', style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  Text(p.description.isEmpty ? 'Người bán chưa viết mô tả.' : p.description, style: const TextStyle(height: 1.4)),
                ]),
              ),
              const SizedBox(height: 8),
              Container(
                color: Colors.white,
                padding: const EdgeInsets.all(14),
                child: const Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Icon(Icons.shield_outlined, color: Brand.safe),
                  SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Hẹn gặp ở điểm công cộng trong KTX (thư viện, căng tin, sảnh tòa) và kiểm tra hàng trước khi trả tiền. '
                      'Xem các điểm hẹn có camera/bảo vệ ở tab "Gần tôi".',
                      style: TextStyle(fontSize: 13, color: Colors.black87, height: 1.35),
                    ),
                  ),
                ]),
              ),
              const SizedBox(height: 90),
            ]),
      bottomNavigationBar: p == null || _isMine
          ? null
          : SafeArea(
              child: Container(
                height: 56,
                decoration: const BoxDecoration(color: Colors.white, boxShadow: [BoxShadow(color: Colors.black12, blurRadius: 4)]),
                child: Row(children: [
                  Expanded(
                    child: InkWell(
                      key: const ValueKey('product-chat'),
                      onTap: _busy ? null : _chat,
                      child: const Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                        Icon(Icons.chat_outlined, color: Brand.safe),
                        Text('Chat ngay', style: TextStyle(fontSize: 12, color: Brand.safe)),
                      ]),
                    ),
                  ),
                  Expanded(
                    flex: 2,
                    child: Material(
                      color: p.type == 'exchange' ? Brand.safe : Brand.price,
                      child: InkWell(
                        key: const ValueKey('product-buy'),
                        // Exchanges have no order flow yet (the API answers 422): they are agreed in chat.
                        onTap: _busy ? null : (p.type == 'exchange' ? _chat : _buy),
                        child: Center(
                          child: Text(
                            p.type == 'exchange' ? 'Đề nghị trao đổi' : (p.type == 'auction' ? 'Mua ngay giá này' : 'Mua ngay'),
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 16),
                          ),
                        ),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: Brand.background, borderRadius: BorderRadius.circular(4)),
        child: Text(text, style: const TextStyle(fontSize: 12, color: Colors.black87)),
      );
}

class _AuctionInfo extends StatelessWidget {
  const _AuctionInfo(this.product);

  final Product product;

  @override
  Widget build(BuildContext context) {
    final next = product.nextDropInSeconds;
    final parts = <String>[
      if (product.price != null) 'Giá khởi điểm ${vnd(product.price)}',
      if (product.floorPrice != null) 'giá sàn ${vnd(product.floorPrice)}',
      if (next != null && next > 0) 'giảm tiếp sau ${(next / 60).ceil()} phút',
    ];
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Text('Đấu giá giảm dần: ${parts.join(', ')}', style: const TextStyle(fontSize: 12, color: Brand.buy)),
    );
  }
}

/// "Mua ngay": payment method + meeting address (fixed price) or confirm (auction).
class _CheckoutSheet extends StatefulWidget {
  const _CheckoutSheet({required this.product});

  final Product product;

  @override
  State<_CheckoutSheet> createState() => _CheckoutSheetState();
}

class _CheckoutSheetState extends State<_CheckoutSheet> {
  final _address = TextEditingController();
  String _method = 'cod';
  bool _busy = false;
  String? _error;

  bool get _auction => widget.product.type == 'auction';

  @override
  void initState() {
    super.initState();
    Api.profile().then((p) {
      if (mounted && _address.text.isEmpty && p.dormitoryAddress.isNotEmpty) _address.text = p.dormitoryAddress;
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _address.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_auction && _address.text.trim().length < 8) {
      setState(() => _error = 'Nhập nơi hẹn nhận hàng (ít nhất 8 ký tự), ví dụ "Sảnh tòa A, KTX khu B".');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final id = await Api.checkout(widget.product.id, auction: _auction, paymentMethod: _method, address: _address.text.trim());
      if (mounted) Navigator.of(context).pop(id);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.product;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, MediaQuery.of(context).viewInsets.bottom + 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          ClipRRect(borderRadius: BorderRadius.circular(6), child: SizedBox(width: 64, height: 64, child: NetImage(p.imageUrl))),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(p.title, maxLines: 2, overflow: TextOverflow.ellipsis),
              const SizedBox(height: 4),
              PriceText(p, size: 17),
            ]),
          ),
        ]),
        const SizedBox(height: 16),
        if (_auction)
          const Text('Bạn chốt mua ở giá hiện tại của phiên đấu giá. Người bán sẽ liên hệ hẹn giao hàng.')
        else ...[
          const Text('Phương thức thanh toán', style: TextStyle(fontWeight: FontWeight.w700)),
          RadioGroup<String>(
            groupValue: _method,
            onChanged: (v) => setState(() => _method = v ?? 'cod'),
            child: const Column(children: [
              RadioListTile(value: 'cod', title: Text('Tiền mặt khi gặp'), subtitle: Text('Kiểm tra hàng rồi trả tiền'), dense: true),
              RadioListTile(
                value: 'banking',
                title: Text('Chuyển khoản'),
                subtitle: Text('Quét VietQR và gửi ảnh biên lai ở mục Đơn mua trên web'),
                dense: true,
              ),
            ]),
          ),
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('checkout-address'),
            controller: _address,
            decoration: const InputDecoration(labelText: 'Nơi hẹn nhận hàng', hintText: 'VD: Sảnh tòa A, KTX khu B'),
          ),
        ],
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: const TextStyle(color: Colors.red)),
        ],
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('checkout-submit'),
          style: FilledButton.styleFrom(backgroundColor: Brand.price, minimumSize: const Size.fromHeight(48)),
          onPressed: _busy ? null : _submit,
          child: _busy
              ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
              : const Text('Đặt mua'),
        ),
      ]),
    );
  }
}
