import 'api_client.dart';
import 'models.dart';

/// One method per API endpoint used by the app (paths as in the PHP router `index.php`).
class Api {
  Api._();

  static final ApiClient _c = ApiClient.instance;

  static dynamic _data(Map<String, dynamic> env) => env['data'];
  static List<Map<String, dynamic>> _rows(dynamic v) =>
      v is List ? v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() : const [];

  // ---- Auth ----
  static Future<AppUser?> me() async {
    final data = _data(await _c.get('/auth/me'));
    return data is Map ? AppUser.fromJson(Map<String, dynamic>.from(data)) : null;
  }

  /// Returns the status: `ok`, `verify_otp` (account not verified yet) or `locked`.
  static Future<(String, AppUser?)> login(String email, String password) async {
    final data = Map<String, dynamic>.from(
      _data(await _c.post('/auth/login', {'email': email, 'password': password, 'role': 'student'})) as Map,
    );
    _c.useCsrf(data['csrfToken'] as String?);
    final status = '${data['status']}';
    final user = data['user'] is Map ? AppUser.fromJson(Map<String, dynamic>.from(data['user'] as Map)) : null;
    return (status, user);
  }

  /// OAuth client ID that Google ID tokens must be issued for; `null` when the server
  /// has no Google sign-in configured.
  static Future<String?> googleServerClientId() async {
    final data = _data(await _c.get('/auth/google/config'));
    final id = data is Map ? data['serverClientId'] : null;
    return id is String && id.isNotEmpty ? id : null;
  }

  /// Exchanges a Google ID token for the usual PHP session.
  static Future<AppUser?> googleLogin(String idToken) async {
    final data = Map<String, dynamic>.from(_data(await _c.post('/auth/google/token', {'idToken': idToken})) as Map);
    _c.useCsrf(data['csrfToken'] as String?);
    return data['user'] is Map ? AppUser.fromJson(Map<String, dynamic>.from(data['user'] as Map)) : null;
  }

  static Future<void> logout() async {
    try {
      await _c.post('/auth/logout');
    } finally {
      await _c.clearSession();
    }
  }

  // ---- Marketplace ----
  static Future<HomeData> home() async => HomeData.fromJson(Map<String, dynamic>.from(_data(await _c.get('/marketplace/home')) as Map));

  static Future<List<Category>> categories() async =>
      _rows(_data(await _c.get('/marketplace/categories'))).map(Category.fromJson).toList();

  static Future<ProductPage> products({String q = '', int? categoryId, String? type, int page = 1, int limit = 20}) async {
    final env = await _c.get('/marketplace/products', query: {
      'page': '$page',
      'limit': '$limit',
      if (q.trim().isNotEmpty) 'q': q.trim(),
      if (categoryId != null && categoryId > 0) 'category': '$categoryId',
      if (type != null && type.isNotEmpty) 'type': type,
    });
    final meta = env['meta'] is Map ? Map<String, dynamic>.from(env['meta'] as Map) : const <String, dynamic>{};
    final items = _rows(env['data']).map(Product.fromJson).toList();
    return ProductPage(items, (meta['total'] as num?)?.toInt() ?? items.length, meta['hasMore'] == true);
  }

  static Future<Product> product(int id) async =>
      Product.fromJson(Map<String, dynamic>.from(_data(await _c.get('/marketplace/product', query: {'id': '$id'})) as Map));

  static Future<List<FeaturedEvent>> featuredEvents() async =>
      _rows(_data(await _c.get('/residence/featured-events'))).map(FeaturedEvent.fromJson).toList();

  static Future<NearbyResult> nearby(int radiusKm, {double? lat, double? lng}) async {
    final data = _data(await _c.get('/marketplace/nearby', query: {
      'radiusKm': '$radiusKm',
      if (lat != null && lng != null) 'lat': lat.toStringAsFixed(6),
      if (lat != null && lng != null) 'lng': lng.toStringAsFixed(6),
    }));
    return NearbyResult.fromJson(Map<String, dynamic>.from(data as Map));
  }

  // ---- Wishlist ----
  static Future<bool> toggleWishlist(int productId) async {
    final data = _data(await _c.post('/user/wishlist/toggle', {'productId': productId}));
    return data is Map && data['action'] == 'added';
  }

  // ---- Chat ----
  static Future<List<Conversation>> conversations() async =>
      _rows(_data(await _c.get('/user/conversations'))).map(Conversation.fromJson).toList();

  static Future<Conversation> startConversation(int productId) async =>
      Conversation.fromJson(Map<String, dynamic>.from(_data(await _c.post('/user/conversations', {'productId': productId})) as Map));

  static Future<List<ChatMessage>> messages(int conversationId, {int afterId = 0}) async {
    final data = _data(await _c.get('/chat/poll', query: {'conv_id': '$conversationId', 'after_id': '$afterId'}));
    return _rows(data is Map ? data['messages'] : null).map(ChatMessage.fromJson).toList();
  }

  static Future<void> sendMessage(int conversationId, String body) async {
    await _c.post('/chat/send', {'conversation_id': conversationId, 'body': body});
  }

  // ---- Orders ----
  static Future<List<Order>> orders() async => _rows(_data(await _c.get('/user/transactions'))).map(Order.fromJson).toList();

  /// Buy now. Fixed-price listings need a payment method and a meeting/delivery address;
  /// a Dutch auction is bought at its current price (the server locks the auction row).
  static Future<int> checkout(int productId, {required bool auction, String paymentMethod = 'cod', String address = ''}) async {
    final data = _data(await _c.post('/user/transactions/checkout', {
      'type': auction ? 'auction' : 'sale',
      'productId': productId,
      if (!auction) 'paymentMethod': paymentMethod,
      if (!auction) 'shippingAddress': address,
    }));
    return data is Map ? ((data['id'] as num?)?.toInt() ?? 0) : 0;
  }

  static Future<String> updateOrder(int id, String status) async {
    final env = await _c.post('/user/transactions/status', {'id': id, 'status': status});
    final data = env['data'];
    return data is Map ? '${data['message'] ?? 'Đã cập nhật.'}' : 'Đã cập nhật.';
  }

  // ---- Selling ----
  static Future<String> createListing({
    required String title,
    required String description,
    required int categoryId,
    required String type,
    required String condition,
    int? price,
    String? imagePath,
  }) async {
    final env = await _c.multipart(
      '/user/products',
      {
        'title': title,
        'description': description,
        'categoryId': '$categoryId',
        'type': type,
        'condition': condition,
        if (price != null) 'price': '$price',
      },
      fileField: imagePath == null ? null : 'image',
      filePath: imagePath,
    );
    return '${env['message'] ?? 'Đã tiếp nhận bài đăng.'}';
  }

  static Future<List<Product>> myListings() async => _rows(_data(await _c.get('/user/products'))).map(Product.fromJson).toList();

  // ---- Notifications, profile, KTX ----
  static Future<List<AppNotification>> notifications() async =>
      _rows(_data(await _c.get('/user/notifications'))).map(AppNotification.fromJson).toList();

  static Future<void> markNotificationRead(int id) async {
    await _c.post('/user/notifications/mark-read', {'id': id});
  }

  static Future<Profile> profile() async => Profile.fromJson(Map<String, dynamic>.from(_data(await _c.get('/profile/me')) as Map));

  static Future<List<Notice>> notices() async => _rows(_data(await _c.get('/residence/notices'))).map(Notice.fromJson).toList();
}
