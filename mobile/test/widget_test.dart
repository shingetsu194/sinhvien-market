import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sinhvien_market/api/models.dart';
import 'package:sinhvien_market/config.dart';
import 'package:sinhvien_market/main.dart';
import 'package:sinhvien_market/screens/login_screen.dart';
import 'package:sinhvien_market/screens/product_screen.dart';
import 'package:sinhvien_market/ui/format.dart';
import 'package:sinhvien_market/ui/residence_badge.dart';
import 'package:sinhvien_market/ui/theme.dart';
import 'package:sinhvien_market/ui/widgets.dart';

/// JSON shapes copied from the real API (`/api/marketplace/products`, `/api/marketplace/nearby`).
final _product = <String, dynamic>{
  'id': 46,
  'title': 'Nồi cơm điện 1.2L còn tốt',
  'categoryId': 5,
  'categoryName': 'Đồ dùng phòng KTX',
  'sellerId': 9,
  'sellerName': 'Minh Khoa',
  'sellerVerified': true,
  'type': 'sale',
  'price': 150000,
  'condition': 'used',
  'status': 'active',
  'imageUrl': '/products/image?id=46',
  'createdAt': '2026-12-12 09:30:00',
  'currentPrice': null,
  'isAtFloor': false,
  'auction': null,
};

void main() {
  group('models', () {
    test('a sale listing shows its fixed price; exchange shows none; auction shows the live price', () {
      final sale = Product.fromJson(_product);
      expect(sale.shownPrice, 150000);
      expect(sale.sellerVerified, isTrue);

      final exchange = Product.fromJson({..._product, 'type': 'exchange', 'price': null});
      expect(exchange.shownPrice, isNull);

      final auction = Product.fromJson({
        ..._product,
        'type': 'auction',
        'price': 300000,
        'currentPrice': 240000,
        'auction': {'floorPrice': 150000, 'nextDropInSeconds': 420},
      });
      expect(auction.shownPrice, 240000);
      expect(auction.floorPrice, 150000);
      expect(auction.nextDropInSeconds, 420);
    });

    test('nearby result: buildings and public meeting points have coordinates, items do not', () {
      final r = NearbyResult.fromJson({
        'origin': {'source': 'building', 'label': 'Tòa A', 'lat': 10.851, 'lng': 106.779},
        'radiusKm': 1,
        'buildings': [
          {'id': 1, 'name': 'Tòa A', 'lat': 10.851, 'lng': 106.779, 'itemCount': 30, 'distanceKm': 0.1, 'walkMinutes': 2},
        ],
        'items': [
          {'id': 46, 'title': 'Nồi cơm', 'type': 'sale', 'price': 150000, 'buildingId': 1, 'buildingName': 'Tòa A', 'distanceKm': 0.1, 'walkMinutes': 2},
        ],
        'mapPoints': [
          {'id': 3, 'name': 'Thư viện', 'kind': 'library', 'lat': 10.8705, 'lng': 106.8021, 'openNow': true, 'openHours': '07:00–21:00', 'hasCamera': true, 'hasGuard': true, 'buyerKm': 0.4},
        ],
      });
      expect(r.originLabel, 'Tòa A');
      expect(r.buildings.single.itemCount, 30);
      expect(r.items.single.buildingId, r.buildings.single.id);
      expect(r.mapPoints.single.hasCamera, isTrue);
      expect(r.mapPoints.single.buyerKm, 0.4);
    });

    test('chat messages from /api/chat/poll', () {
      final m = ChatMessage.fromJson({
        'id': 7,
        'body': '<b>còn hàng?</b>',
        'msg_type': 'offer',
        'offer_price': 120000,
        'offer_status': 'pending',
        'sender_name': 'Thu Trang',
        'time': '09:41',
        'is_me': true,
      });
      expect(m.type, 'offer');
      expect(m.offerPrice, 120000);
      expect(m.isMe, isTrue);
      expect(m.body, '<b>còn hàng?</b>'); // kept as plain text, shown with Text()
    });
  });

  group('format & links', () {
    test('Vietnamese money format', () {
      expect(vnd(150000), '150.000đ');
      expect(vnd(null), '');
    });

    test('server address must be a bare http(s) origin', () {
      expect(AppConfig.isValid('http://10.0.2.2:3000'), isTrue);
      expect(AppConfig.isValid('https://market.example.edu/'), isTrue);
      expect(AppConfig.isValid('ftp://x'), isFalse);
      expect(AppConfig.isValid('http://host/api'), isFalse);
      expect(AppConfig.normalize('http://a:3000///'), 'http://a:3000');
    });

    test('walking directions only carry the destination', () {
      final uri = walkingDirections(10.8705, 106.8021);
      expect(uri.host, 'www.google.com');
      expect(uri.queryParameters['destination'], '10.870500,106.802100');
      expect(uri.queryParameters['travelmode'], 'walking');
      expect(uri.queryParameters.keys, isNot(contains('origin')));
    });
  });

  group('routes (deep links)', () {
    Widget pageFor(String name, [Object? arguments]) {
      final route = onGenerateRoute(RouteSettings(name: name, arguments: arguments)) as MaterialPageRoute;
      return route.builder(_FakeContext());
    }

    test('svmarket://app/product/12 and the web path /products/12 open the product', () {
      expect((pageFor('/product/12') as ProductScreen).productId, 12);
      expect((pageFor('/products/7') as ProductScreen).productId, 7);
    });

    test('unknown paths fall back to the home shell', () {
      expect(pageFor('/does-not-exist'), isA<AppShell>());
      expect(pageFor('/product/abc'), isA<AppShell>());
      expect((pageFor('/nearby') as AppShell).initialTab, 1);
    });
  });

  group('widgets', () {
    testWidgets('product card shows title, price and badge', (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: buildTheme(),
        home: Scaffold(
          body: SizedBox(
            width: 180,
            height: 300,
            child: ProductCard(Product.fromJson({..._product, 'type': 'auction', 'currentPrice': 99000})),
          ),
        ),
      ));
      expect(find.text('Nồi cơm điện 1.2L còn tốt'), findsOneWidget);
      expect(find.text('99.000đ'), findsOneWidget);
      expect(find.text('Đấu giá'), findsOneWidget);
    });

    testWidgets('login asks for email and password before calling the server', (tester) async {
      await tester.pumpWidget(MaterialApp(theme: buildTheme(), home: const LoginScreen()));
      await tester.tap(find.byKey(const ValueKey('login-submit')));
      await tester.pump();
      expect(find.text('Nhập email và mật khẩu.'), findsOneWidget);
      expect(find.text('Đăng ký trên web'), findsOneWidget);
    });
  });

  group('residence badge (Cư dân KTX / Ngoài KTX)', () {
    AppUser student(Map<String, dynamic>? residence, {List<String> roles = const ['student']}) => AppUser.fromJson({
          'id': 7,
          'name': 'Lê Hoàng Nam',
          'email': 'nam@example.test',
          'role': 'student',
          'roles': roles,
          'residence': residence,
        });

    test('own status follows the assigned bed, with room and end date', () {
      final look = residenceLook(student({
        'status': 'resident',
        'buildingName': 'Tòa A',
        'buildingCode': 'KTX-A',
        'roomNumber': 'A203',
        'until': '2027-06-30',
      }))!;
      expect(look.label, 'Cư dân KTX · Tòa A');
      expect(look.short, 'KTX · Tòa A');
      expect(look.detail, 'Phòng A203 · ở đến 30/6/2027');
    });

    test('pending, outside, dormitory staff and admins', () {
      expect(residenceLook(student({'status': 'pending'}))!.label, 'Chờ xếp phòng KTX');
      expect(residenceLook(student({'status': 'outside'}))!.label, 'Ngoài KTX');
      expect(residenceLook(student(null))!.label, 'Ngoài KTX');
      expect(residenceLook(student({'status': 'outside'}, roles: ['student', 'dorm_manager']))!.label, 'Ban quản lý KTX');
      expect(residenceLook(AppUser.fromJson({'id': 1, 'name': 'Admin', 'email': 'a@x', 'role': 'admin'})), isNull);
      expect(residenceLook(null), isNull);
    });

    testWidgets('product card shows the seller badge only when the server sent it', (tester) async {
      Future<void> pump(Map<String, dynamic> json) => tester.pumpWidget(MaterialApp(
            theme: buildTheme(),
            home: Scaffold(body: SizedBox(width: 180, height: 300, child: ProductCard(Product.fromJson(json)))),
          ));
      await pump({..._product, 'sellerResident': true, 'sellerBuilding': 'Tòa A'});
      expect(find.text('Cư dân KTX · Tòa A'), findsOneWidget);
      expect(find.byKey(const ValueKey('resident-badge-yes')), findsOneWidget);

      await pump({..._product, 'sellerResident': false, 'sellerBuilding': null});
      expect(find.text('Ngoài KTX'), findsOneWidget);

      await pump(_product); // older server without the field: no badge at all
      expect(find.byKey(const ValueKey('resident-badge-yes')), findsNothing);
      expect(find.byKey(const ValueKey('resident-badge-no')), findsNothing);
    });
  });
}

class _FakeContext extends Fake implements BuildContext {}
