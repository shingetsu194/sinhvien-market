import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_client.dart';
import '../api/google_auth.dart';
import '../api/models.dart';
import '../config.dart';
import '../state/session.dart';
import 'format.dart';
import 'residence_badge.dart';
import 'theme.dart';

/// Photo from the API (`/products/image?id=N`), with a grey placeholder while loading/failing.
class NetImage extends StatelessWidget {
  const NetImage(this.path, {super.key, this.fit = BoxFit.cover, this.icon = Icons.image_outlined});

  final String? path;
  final BoxFit fit;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final placeholder = Container(
      color: const Color(0xFFE9ECF1),
      alignment: Alignment.center,
      child: Icon(icon, color: Colors.black26, size: 32),
    );
    if (path == null || path!.isEmpty) return placeholder;
    return Image.network(
      AppConfig.absolute(path),
      fit: fit,
      errorBuilder: (_, _, _) => placeholder,
      loadingBuilder: (context, child, progress) => progress == null ? child : placeholder,
    );
  }
}

class PriceText extends StatelessWidget {
  const PriceText(this.product, {super.key, this.size = 15});

  final Product product;
  final double size;

  @override
  Widget build(BuildContext context) {
    final price = product.shownPrice;
    if (product.type == 'exchange' || price == null) {
      return Text('Trao đổi', style: TextStyle(color: Brand.safe, fontWeight: FontWeight.w700, fontSize: size));
    }
    return Text(vnd(price), style: TextStyle(color: Brand.price, fontWeight: FontWeight.w700, fontSize: size));
  }
}

/// Shopee-style grid tile: square photo, two-line title, price, badges.
class ProductCard extends StatelessWidget {
  const ProductCard(this.product, {super.key, this.onTap});

  final Product product;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(8),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('product-card-${product.id}'),
        onTap: onTap ?? () => Navigator.of(context).pushNamed('/product/${product.id}'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AspectRatio(
              aspectRatio: 1,
              child: Stack(fit: StackFit.expand, children: [
                NetImage(product.imageUrl),
                if (product.type != 'sale')
                  Positioned(
                    left: 6,
                    top: 6,
                    child: _Badge(
                      product.type == 'auction' ? 'Đấu giá' : 'Trao đổi',
                      product.type == 'auction' ? Brand.buy : Brand.safe,
                    ),
                  ),
                // Seller lives in the dormitory or not: visible before opening the listing.
                if (product.sellerResident != null)
                  Positioned(
                    left: 6,
                    right: 6,
                    bottom: 6,
                    child: Align(
                      alignment: Alignment.bottomLeft,
                      child: ResidentBadge(resident: product.sellerResident, building: product.sellerBuilding, dense: true),
                    ),
                  ),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 6, 8, 8),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(product.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, height: 1.25)),
                const SizedBox(height: 4),
                PriceText(product),
                const SizedBox(height: 2),
                Row(children: [
                  if (product.sellerVerified) const Icon(Icons.verified, size: 12, color: Brand.primary),
                  if (product.sellerVerified) const SizedBox(width: 2),
                  Expanded(
                    child: Text(conditionLabel(product.condition),
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: Colors.black54)),
                  ),
                ]),
              ]),
            ),
          ],
        ),
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text, this.color);

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4)),
        child: Text(text, style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700)),
      );
}

const SliverGridDelegate productGridDelegate = SliverGridDelegateWithFixedCrossAxisCount(
  crossAxisCount: 2,
  mainAxisSpacing: 8,
  crossAxisSpacing: 8,
  childAspectRatio: 0.64,
);

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.text, this.action});

  final IconData icon;
  final String text;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 56, color: Colors.black26),
            const SizedBox(height: 12),
            Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Colors.black54)),
            if (action != null) ...[const SizedBox(height: 12), action!],
          ]),
        ),
      );
}

class ErrorState extends StatelessWidget {
  const ErrorState(this.error, {super.key, required this.onRetry});

  final Object error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    if (error is ApiException && (error as ApiException).status == 401) {
      return const LoginRequired();
    }
    return EmptyState(
      icon: Icons.cloud_off_outlined,
      text: errorText(error),
      action: OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: const Text('Thử lại')),
    );
  }
}

/// Shown instead of a screen that needs an account.
class LoginRequired extends StatelessWidget {
  const LoginRequired({super.key, this.text = 'Đăng nhập để xem mục này.'});

  final String text;

  @override
  Widget build(BuildContext context) => EmptyState(
        icon: Icons.lock_outline,
        text: text,
        action: FilledButton(
          onPressed: () => Navigator.of(context).pushNamed('/login'),
          child: const Text('Đăng nhập'),
        ),
      );
}

String errorText(Object error) {
  if (error is ApiException) {
    if (error.status == 401) Session.instance.expired();
    return error.message;
  }
  if (error is GoogleAuthError) return error.message;
  return 'Có lỗi xảy ra. Vui lòng thử lại.';
}

void showSnack(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text), behavior: SnackBarBehavior.floating));
}

/// Opens a page of the website (same server) in the browser, e.g. `/register`.
Future<void> openWeb(BuildContext context, String path) async {
  final ok = await launchUrl(Uri.parse(AppConfig.absolute(path)), mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) showSnack(context, 'Không mở được trình duyệt.');
}

Future<void> openExternal(BuildContext context, Uri uri) async {
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) showSnack(context, 'Không mở được liên kết.');
}

/// Google Maps walking directions to a public meeting point / building. Only the
/// destination is sent; the user's own position never leaves the phone.
Uri walkingDirections(double lat, double lng) => Uri.https('www.google.com', '/maps/dir/', {
      'api': '1',
      'destination': '${lat.toStringAsFixed(6)},${lng.toStringAsFixed(6)}',
      'travelmode': 'walking',
    });
