import 'dart:async';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../api/services.dart';
import '../ui/theme.dart';
import '../state/session.dart';
import '../ui/residence_badge.dart';
import '../ui/widgets.dart';

/// Trang chủ kiểu Shopee: ô tìm kiếm, banner sự kiện KTX, danh mục, "Gợi ý hôm nay" cuộn vô hạn.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  HomeData? _home;
  List<FeaturedEvent> _events = const [];
  final List<Product> _items = [];
  int _page = 1;
  bool _hasMore = true;
  bool _loadingMore = false;
  Object? _error;
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 600) _loadMore();
    });
    _refresh();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    try {
      final results = await Future.wait([
        Api.home(),
        Api.featuredEvents().catchError((_) => <FeaturedEvent>[]),
        Api.products(page: 1),
      ]);
      if (!mounted) return;
      final page = results[2] as ProductPage;
      setState(() {
        _home = results[0] as HomeData;
        _events = results[1] as List<FeaturedEvent>;
        _items
          ..clear()
          ..addAll(page.items);
        _page = 1;
        _hasMore = page.hasMore;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _loadMore() async {
    if (_loadingMore || !_hasMore || _home == null) return;
    _loadingMore = true;
    try {
      final page = await Api.products(page: _page + 1);
      if (!mounted) return;
      setState(() {
        _page++;
        final seen = _items.map((p) => p.id).toSet();
        _items.addAll(page.items.where((p) => !seen.contains(p.id)));
        _hasMore = page.hasMore;
      });
    } catch (_) {
      // Keep what is shown; scrolling again retries.
    } finally {
      _loadingMore = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 12,
        title: _SearchBox(onTap: () => Navigator.of(context).pushNamed('/search')),
        actions: [
          IconButton(
            tooltip: 'Tin nhắn',
            icon: const Icon(Icons.chat_bubble_outline),
            onPressed: () => Navigator.of(context).pushNamed('/chats'),
          ),
        ],
      ),
      body: _home == null
          ? (_error != null ? ErrorState(_error!, onRetry: _refresh) : const Center(child: CircularProgressIndicator()))
          : RefreshIndicator(
              onRefresh: _refresh,
              child: CustomScrollView(
                controller: _scroll,
                slivers: [
                  // Signed-in students see at once whether they live in the dormitory.
                  SliverToBoxAdapter(
                    child: ListenableBuilder(
                      listenable: Session.instance,
                      builder: (context, _) => _ResidenceStrip(Session.instance.user),
                    ),
                  ),
                  SliverToBoxAdapter(child: _BannerCarousel(events: _events, banners: _home!.banners)),
                  SliverToBoxAdapter(child: _Categories(_home!.categories)),
                  if (_home!.auctions.isNotEmpty) SliverToBoxAdapter(child: _AuctionStrip(_home!.auctions)),
                  const SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(12, 14, 12, 8),
                      child: Text('GỢI Ý HÔM NAY',
                          style: TextStyle(color: Brand.price, fontWeight: FontWeight.w800, letterSpacing: .5)),
                    ),
                  ),
                  SliverPadding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    sliver: SliverGrid(
                      gridDelegate: productGridDelegate,
                      delegate: SliverChildBuilderDelegate((context, i) => ProductCard(_items[i]), childCount: _items.length),
                    ),
                  ),
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Center(
                        child: _hasMore
                            ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
                            : Text('Đã xem hết ${_items.length} sản phẩm', style: const TextStyle(color: Colors.black45)),
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}

class _SearchBox extends StatelessWidget {
  const _SearchBox({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          height: 38,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(6)),
          child: const Row(children: [
            Icon(Icons.search, color: Colors.black45, size: 20),
            SizedBox(width: 8),
            Expanded(
              child: Text('Tìm đồ cũ trong KTX…', style: TextStyle(color: Colors.black45, fontSize: 14)),
            ),
          ]),
        ),
      );
}

/// Featured KTX events first (from the admin "banner sự kiện"), then the marketplace banners.
class _BannerCarousel extends StatefulWidget {
  const _BannerCarousel({required this.events, required this.banners});

  final List<FeaturedEvent> events;
  final List<HomeBanner> banners;

  @override
  State<_BannerCarousel> createState() => _BannerCarouselState();
}

class _BannerCarouselState extends State<_BannerCarousel> {
  final _controller = PageController();
  Timer? _timer;
  int _index = 0;

  int get _count => widget.events.length + widget.banners.length;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (_count > 1 && _controller.hasClients) {
        _controller.animateToPage((_index + 1) % _count, duration: const Duration(milliseconds: 400), curve: Curves.easeOut);
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_count == 0) return const SizedBox(height: 8);
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
      child: AspectRatio(
        aspectRatio: 2.4,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: Stack(children: [
            PageView.builder(
              controller: _controller,
              itemCount: _count,
              onPageChanged: (i) => setState(() => _index = i),
              itemBuilder: (context, i) => i < widget.events.length
                  ? _EventSlide(widget.events[i])
                  : _BannerSlide(widget.banners[i - widget.events.length]),
            ),
            Positioned(
              bottom: 6,
              left: 0,
              right: 0,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(
                  _count,
                  (i) => AnimatedContainer(
                    duration: const Duration(milliseconds: 200),
                    margin: const EdgeInsets.symmetric(horizontal: 2),
                    width: i == _index ? 14 : 6,
                    height: 6,
                    decoration: BoxDecoration(
                      color: i == _index ? Colors.white : Colors.white54,
                      borderRadius: BorderRadius.circular(3),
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

class _EventSlide extends StatelessWidget {
  const _EventSlide(this.event);

  final FeaturedEvent event;

  @override
  Widget build(BuildContext context) {
    final when = event.eventAt == null ? '' : DateFormat("HH:mm 'ngày' dd/MM").format(event.eventAt!);
    return GestureDetector(
      onTap: () => Navigator.of(context).pushNamed('/notices'),
      child: Stack(fit: StackFit.expand, children: [
        if (event.bannerUrl != null)
          NetImage(event.bannerUrl)
        else
          const DecoratedBox(
            decoration: BoxDecoration(gradient: LinearGradient(colors: [Brand.primary, Brand.building])),
          ),
        const DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.transparent, Colors.black54]),
          ),
        ),
        Positioned(
          left: 12,
          right: 12,
          bottom: 16,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(color: Brand.buy, borderRadius: BorderRadius.circular(4)),
              child: const Text('SỰ KIỆN KTX', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800)),
            ),
            const SizedBox(height: 4),
            Text(event.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16)),
            if (when.isNotEmpty || event.location.isNotEmpty)
              Text([when, event.location].where((s) => s.isNotEmpty).join(' · '),
                  maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 12)),
          ]),
        ),
      ]),
    );
  }
}

class _BannerSlide extends StatelessWidget {
  const _BannerSlide(this.banner);

  final HomeBanner banner;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () {
        final match = RegExp(r'^/products/(\d+)$').firstMatch(banner.link);
        if (match != null) {
          Navigator.of(context).pushNamed('/product/${match.group(1)}');
        } else if (banner.link.startsWith('/')) {
          openWeb(context, banner.link);
        }
      },
      child: Stack(fit: StackFit.expand, children: [
        NetImage(banner.imageUrl),
        Positioned(
          left: 12,
          bottom: 16,
          right: 12,
          child: Text(banner.title,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16, shadows: [
                Shadow(blurRadius: 6, color: Colors.black54),
              ])),
        ),
      ]),
    );
  }
}

/// Bootstrap-icon names from the API (`bi-laptop`) mapped to Material icons.
IconData categoryIcon(String bi) {
  const map = {
    'bi-book': Icons.menu_book_outlined,
    'bi-journal': Icons.menu_book_outlined,
    'bi-laptop': Icons.laptop_mac,
    'bi-phone': Icons.smartphone,
    'bi-pencil': Icons.edit_outlined,
    'bi-bag': Icons.checkroom,
    'bi-house': Icons.chair_outlined,
    'bi-bicycle': Icons.pedal_bike,
    'bi-controller': Icons.sports_esports_outlined,
    'bi-trophy': Icons.sports_soccer,
    'bi-box': Icons.inventory_2_outlined,
    'bi-grid': Icons.apps,
  };
  for (final entry in map.entries) {
    if (bi.startsWith(entry.key)) return entry.value;
  }
  return Icons.category_outlined;
}

class _Categories extends StatelessWidget {
  const _Categories(this.categories);

  final List<Category> categories;

  @override
  Widget build(BuildContext context) {
    if (categories.isEmpty) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.fromLTRB(8, 8, 8, 0),
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
      child: SizedBox(
        height: 84,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          itemCount: categories.length,
          separatorBuilder: (_, _) => const SizedBox(width: 4),
          itemBuilder: (context, i) {
            final c = categories[i];
            return InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () => Navigator.of(context).pushNamed('/search', arguments: c),
              child: SizedBox(
                width: 72,
                child: Column(children: [
                  CircleAvatar(
                    radius: 22,
                    backgroundColor: Brand.primary.withValues(alpha: .08),
                    child: Icon(categoryIcon(c.icon), color: Brand.primary),
                  ),
                  const SizedBox(height: 6),
                  Text(c.name, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11)),
                ]),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _AuctionStrip extends StatelessWidget {
  const _AuctionStrip(this.products);

  final List<Product> products;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.fromLTRB(8, 8, 8, 0),
        padding: const EdgeInsets.fromLTRB(10, 10, 10, 12),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Row(children: [
            Icon(Icons.trending_down, color: Brand.buy, size: 18),
            SizedBox(width: 4),
            Text('ĐẤU GIÁ GIẢM DẦN', style: TextStyle(color: Brand.buy, fontWeight: FontWeight.w800)),
          ]),
          const SizedBox(height: 8),
          SizedBox(
            height: 150,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: products.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, i) {
                final p = products[i];
                return GestureDetector(
                  onTap: () => Navigator.of(context).pushNamed('/product/${p.id}'),
                  child: SizedBox(
                    width: 104,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      ClipRRect(
                          borderRadius: BorderRadius.circular(6),
                          child: SizedBox(width: 104, height: 104, child: NetImage(p.imageUrl))),
                      const SizedBox(height: 4),
                      PriceText(p, size: 13),
                      Text(p.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11)),
                    ]),
                  ),
                );
              },
            ),
          ),
        ]),
      );
}

/// "Chào Nam! [KTX · Tòa A]" under the search bar; nothing for guests and admins.
class _ResidenceStrip extends StatelessWidget {
  const _ResidenceStrip(this.user);

  final AppUser? user;

  @override
  Widget build(BuildContext context) {
    final look = residenceLook(user);
    if (look == null) return const SizedBox.shrink();
    final first = user!.name.trim().split(RegExp(r'\s+')).last;
    final hint = switch (user!.residence?.status) {
      'resident' => 'Tin của cư dân cùng tòa được ưu tiên ở mục "Gần tôi".',
      'pending' => 'Đơn ở KTX của bạn đang chờ xếp phòng.',
      _ => 'Bạn vẫn mua bán bình thường; dịch vụ KTX cần có chỗ ở.',
    };
    return Container(
      key: const ValueKey('home-residence-strip'),
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text('Chào $first!', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          MyResidenceChip(user),
        ]),
        const SizedBox(height: 4),
        Text(
          look.detail.isNotEmpty && user!.residence?.status == 'resident' ? '${look.detail} · $hint' : hint,
          style: const TextStyle(fontSize: 11.5, color: Colors.black54),
        ),
      ]),
    );
  }
}
