// Data returned by the SinhVienMarket API (same JSON as the website uses).

int? _int(dynamic v) => v == null ? null : (v is int ? v : int.tryParse('$v'));
double _double(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
String _str(dynamic v) => v == null ? '' : '$v';
bool _bool(dynamic v) => v == true || v == 1 || v == '1';
String? _strOrNull(dynamic v) => v == null || '$v'.isEmpty ? null : '$v';
/// null when the API did not send the field (older server), so the UI shows no badge at all.
bool? _boolOrNull(Map<String, dynamic> j, String key) => j.containsKey(key) ? _bool(j[key]) : null;
List<T> _list<T>(dynamic v, T Function(Map<String, dynamic>) f) =>
    v is List ? v.whereType<Map>().map((e) => f(Map<String, dynamic>.from(e))).toList() : <T>[];

class AppUser {
  AppUser({required this.id, required this.name, required this.email, required this.role, required this.roles, this.residence});

  factory AppUser.fromJson(Map<String, dynamic> j) => AppUser(
        id: _int(j['id']) ?? 0,
        name: _str(j['name']),
        email: _str(j['email']),
        role: _str(j['role']),
        roles: (j['roles'] is List) ? List<String>.from((j['roles'] as List).map((e) => '$e')) : const [],
        residence: j['residence'] is Map ? Residence.fromJson(Map<String, dynamic>.from(j['residence'] as Map)) : null,
      );

  final int id;
  final String name;
  final String email;
  final String role;
  final List<String> roles;
  /// Students only: from the bed the dormitory office assigned, not from the address typed in the profile.
  final Residence? residence;
}

/// "Cư dân KTX" / "Chờ xếp phòng" / "Ngoài KTX" of the signed-in student.
class Residence {
  Residence({required this.status, this.buildingName, this.buildingCode, this.roomNumber, this.until});

  factory Residence.fromJson(Map<String, dynamic> j) => Residence(
        status: _str(j['status']).isEmpty ? 'outside' : _str(j['status']),
        buildingName: _strOrNull(j['buildingName']),
        buildingCode: _strOrNull(j['buildingCode']),
        roomNumber: _strOrNull(j['roomNumber']),
        until: _strOrNull(j['until']),
      );

  final String status; // resident | pending | outside
  final String? buildingName;
  final String? buildingCode;
  final String? roomNumber;
  final String? until; // yyyy-mm-dd
}

class Category {
  Category({required this.id, required this.name, required this.icon});

  factory Category.fromJson(Map<String, dynamic> j) =>
      Category(id: _int(j['id']) ?? 0, name: _str(j['name']), icon: _str(j['icon']));

  final int id;
  final String name;
  final String icon;
}

class Product {
  Product({
    required this.id,
    required this.title,
    required this.categoryId,
    required this.categoryName,
    required this.sellerId,
    required this.sellerName,
    required this.sellerVerified,
    required this.type,
    required this.price,
    required this.currentPrice,
    required this.condition,
    required this.status,
    required this.imageUrl,
    required this.createdAt,
    required this.description,
    this.nextDropInSeconds,
    this.floorPrice,
    this.sellerResident,
    this.sellerBuilding,
  });

  factory Product.fromJson(Map<String, dynamic> j) {
    final auction = j['auction'] is Map ? Map<String, dynamic>.from(j['auction'] as Map) : null;
    return Product(
      id: _int(j['id']) ?? 0,
      title: _str(j['title']),
      categoryId: _int(j['categoryId']) ?? 0,
      categoryName: _str(j['categoryName']),
      sellerId: _int(j['sellerId']) ?? 0,
      sellerName: _str(j['sellerName']),
      sellerVerified: _bool(j['sellerVerified']),
      type: _str(j['type']),
      price: _int(j['price']),
      currentPrice: _int(j['currentPrice']),
      condition: _str(j['condition']),
      status: _str(j['status']),
      imageUrl: j['imageUrl'] as String?,
      createdAt: _str(j['createdAt']),
      description: _str(j['description']),
      nextDropInSeconds: _int(auction?['nextDropInSeconds']),
      floorPrice: _int(auction?['floorPrice']),
      sellerResident: _boolOrNull(j, 'sellerResident'),
      sellerBuilding: _strOrNull(j['sellerBuilding']),
    );
  }

  final int id;
  final String title;
  final int categoryId;
  final String categoryName;
  final int sellerId;
  final String sellerName;
  final bool sellerVerified;
  final String type; // sale | exchange | auction
  final int? price;
  final int? currentPrice;
  final String condition;
  final String status;
  final String? imageUrl;
  final String createdAt;
  final String description;
  final int? nextDropInSeconds;
  final int? floorPrice;
  /// Seller lives in the dormitory now (active bed); null when unknown.
  final bool? sellerResident;
  final String? sellerBuilding;

  /// Price to show: the live Dutch-auction price for auctions, nothing for exchanges.
  int? get shownPrice => type == 'auction' ? (currentPrice ?? price) : (type == 'exchange' ? null : price);
}

class ProductPage {
  ProductPage(this.items, this.total, this.hasMore);

  final List<Product> items;
  final int total;
  final bool hasMore;
}

class HomeBanner {
  HomeBanner({required this.id, required this.title, required this.imageUrl, required this.link});

  factory HomeBanner.fromJson(Map<String, dynamic> j) =>
      HomeBanner(id: _int(j['id']) ?? 0, title: _str(j['title']), imageUrl: j['imageUrl'] as String?, link: _str(j['link']));

  final int id;
  final String title;
  final String? imageUrl;
  final String link;
}

class FeaturedEvent {
  FeaturedEvent({
    required this.id,
    required this.title,
    required this.body,
    required this.eventAt,
    required this.location,
    required this.bannerUrl,
  });

  factory FeaturedEvent.fromJson(Map<String, dynamic> j) => FeaturedEvent(
        id: _int(j['id']) ?? 0,
        title: _str(j['title']),
        body: _str(j['body']),
        eventAt: DateTime.tryParse(_str(j['eventAt']).replaceFirst(' ', 'T')),
        location: _str(j['location']),
        bannerUrl: j['bannerUrl'] as String?,
      );

  final int id;
  final String title;
  final String body;
  final DateTime? eventAt;
  final String location;
  final String? bannerUrl;
}

class HomeData {
  HomeData({required this.banners, required this.categories, required this.featured, required this.auctions});

  factory HomeData.fromJson(Map<String, dynamic> j) => HomeData(
        banners: _list(j['banners'], HomeBanner.fromJson),
        categories: _list(j['categories'], Category.fromJson),
        featured: _list(j['featuredProducts'], Product.fromJson),
        auctions: _list(j['auctionProducts'], Product.fromJson),
      );

  final List<HomeBanner> banners;
  final List<Category> categories;
  final List<Product> featured;
  final List<Product> auctions;
}

class Conversation {
  Conversation({
    required this.id,
    required this.myRole,
    required this.productId,
    required this.productTitle,
    required this.otherUserName,
    required this.lastMessage,
    required this.updatedAt,
    required this.unreadCount,
    this.otherUserResident,
    this.otherUserBuilding,
  });

  factory Conversation.fromJson(Map<String, dynamic> j) => Conversation(
        id: _int(j['id']) ?? 0,
        myRole: _str(j['myRole']),
        productId: _int(j['productId']) ?? 0,
        productTitle: _str(j['productTitle']),
        otherUserName: _str(j['otherUserName']),
        lastMessage: _str(j['lastMessage']),
        updatedAt: _str(j['updatedAt']),
        unreadCount: _int(j['unreadCount']) ?? 0,
        otherUserResident: _boolOrNull(j, 'otherUserResident'),
        otherUserBuilding: _strOrNull(j['otherUserBuilding']),
      );

  final int id;
  final String myRole;
  final int productId;
  final String productTitle;
  final String otherUserName;
  final String lastMessage;
  final String updatedAt;
  final int unreadCount;
  final bool? otherUserResident;
  final String? otherUserBuilding;
}

class ChatMessage {
  ChatMessage({
    required this.id,
    required this.body,
    required this.type,
    required this.offerPrice,
    required this.offerStatus,
    required this.senderName,
    required this.time,
    required this.isMe,
  });

  factory ChatMessage.fromJson(Map<String, dynamic> j) => ChatMessage(
        id: _int(j['id']) ?? 0,
        body: _str(j['body']),
        type: _str(j['type'] ?? j['msg_type']),
        offerPrice: _int(j['offer_price']),
        offerStatus: j['offer_status'] as String?,
        senderName: _str(j['sender_name'] ?? j['sender']),
        time: _str(j['time']),
        isMe: _bool(j['is_me']),
      );

  final int id;
  final String body;
  final String type; // text | offer | bot …
  final int? offerPrice;
  final String? offerStatus;
  final String senderName;
  final String time;
  final bool isMe;
}

class Order {
  Order({
    required this.id,
    required this.productId,
    required this.productTitle,
    required this.buyerName,
    required this.sellerName,
    required this.amount,
    required this.paymentMethod,
    required this.paymentStatus,
    required this.orderStatus,
    required this.role,
    required this.createdAt,
    required this.hasPaymentProof,
  });

  factory Order.fromJson(Map<String, dynamic> j) => Order(
        id: _int(j['id']) ?? 0,
        productId: _int(j['productId']) ?? 0,
        productTitle: _str(j['productTitle']),
        buyerName: _str(j['buyerName']),
        sellerName: _str(j['sellerName']),
        amount: _int(j['amount']) ?? 0,
        paymentMethod: _str(j['paymentMethod']),
        paymentStatus: _str(j['paymentStatus']),
        orderStatus: _str(j['orderStatus']),
        role: _str(j['role']),
        createdAt: _str(j['createdAt']),
        hasPaymentProof: _bool(j['hasPaymentProof']),
      );

  final int id;
  final int productId;
  final String productTitle;
  final String buyerName;
  final String sellerName;
  final int amount;
  final String paymentMethod; // cod | banking | momo | zalopay
  final String paymentStatus; // pending | paid
  final String orderStatus; // pending | shipping | delivered | completed | cancelled
  final String role; // buyer | seller
  final String createdAt;
  final bool hasPaymentProof;
}

class AppNotification {
  AppNotification({
    required this.id,
    required this.title,
    required this.body,
    required this.href,
    required this.isRead,
    required this.createdAt,
  });

  factory AppNotification.fromJson(Map<String, dynamic> j) => AppNotification(
        id: _int(j['id']) ?? 0,
        title: _str(j['title']),
        body: _str(j['body']),
        href: _str(j['href']),
        isRead: _bool(j['isRead']),
        createdAt: _str(j['createdAt']),
      );

  final int id;
  final String title;
  final String body;
  final String href;
  final bool isRead;
  final String createdAt;
}

class Notice {
  Notice({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.createdAt,
    required this.isFeatured,
    required this.eventAt,
    required this.location,
    required this.bannerUrl,
  });

  factory Notice.fromJson(Map<String, dynamic> j) => Notice(
        id: _int(j['id']) ?? 0,
        type: _str(j['type']),
        title: _str(j['title']),
        body: _str(j['body']),
        createdAt: _str(j['createdAt']),
        isFeatured: _bool(j['isFeatured']),
        eventAt: j['eventAt'] == null ? null : DateTime.tryParse(_str(j['eventAt']).replaceFirst(' ', 'T')),
        location: _str(j['location']),
        bannerUrl: j['bannerUrl'] as String?,
      );

  final int id;
  final String type; // general | maintenance | event | …
  final String title;
  final String body;
  final String createdAt;
  final bool isFeatured;
  final DateTime? eventAt;
  final String location;
  final String? bannerUrl;
}

class Profile {
  Profile({
    required this.name,
    required this.email,
    required this.coins,
    required this.rankName,
    required this.studentVerified,
    required this.university,
    required this.dormitoryAddress,
    required this.avatarDataUrl,
  });

  factory Profile.fromJson(Map<String, dynamic> j) => Profile(
        name: _str(j['name']),
        email: _str(j['email']),
        coins: _int(j['coins']) ?? 0,
        rankName: _str(j['rankName']),
        studentVerified: _bool(j['studentVerified']),
        university: _str(j['university']),
        dormitoryAddress: _str(j['dormitoryAddress']),
        avatarDataUrl: j['avatarDataUrl'] as String?,
      );

  final String name;
  final String email;
  final int coins;
  final String rankName;
  final bool studentVerified;
  final String university;
  final String dormitoryAddress;
  final String? avatarDataUrl;
}

// ---- "Gần tôi" ----------------------------------------------------------------

class NearbyBuilding {
  NearbyBuilding({
    required this.id,
    required this.name,
    required this.lat,
    required this.lng,
    required this.itemCount,
    required this.distanceKm,
    required this.walkMinutes,
  });

  factory NearbyBuilding.fromJson(Map<String, dynamic> j) => NearbyBuilding(
        id: _int(j['id']) ?? 0,
        name: _str(j['name']),
        lat: _double(j['lat']),
        lng: _double(j['lng']),
        itemCount: _int(j['itemCount']) ?? 0,
        distanceKm: _double(j['distanceKm']),
        walkMinutes: _int(j['walkMinutes']) ?? 0,
      );

  final int id;
  final String name;
  final double lat;
  final double lng;
  final int itemCount;
  final double distanceKm;
  final int walkMinutes;
}

class NearbyItem {
  NearbyItem({
    required this.id,
    required this.title,
    required this.type,
    required this.price,
    required this.imageUrl,
    required this.sellerName,
    required this.buildingId,
    required this.buildingName,
    required this.distanceKm,
    required this.walkMinutes,
  });

  factory NearbyItem.fromJson(Map<String, dynamic> j) => NearbyItem(
        id: _int(j['id']) ?? 0,
        title: _str(j['title']),
        type: _str(j['type']),
        price: _int(j['price']),
        imageUrl: j['imageUrl'] as String?,
        sellerName: _str(j['sellerName']),
        buildingId: _int(j['buildingId']) ?? 0,
        buildingName: _str(j['buildingName']),
        distanceKm: _double(j['distanceKm']),
        walkMinutes: _int(j['walkMinutes']) ?? 0,
      );

  final int id;
  final String title;
  final String type;
  final int? price;
  final String? imageUrl;
  final String sellerName;
  final int buildingId;
  final String buildingName;
  final double distanceKm;
  final int walkMinutes;
}

class MeetingPoint {
  MeetingPoint({
    required this.id,
    required this.name,
    required this.kind,
    required this.lat,
    required this.lng,
    required this.openNow,
    required this.openHours,
    required this.hasCamera,
    required this.hasGuard,
    required this.buyerKm,
    required this.note,
  });

  factory MeetingPoint.fromJson(Map<String, dynamic> j) => MeetingPoint(
        id: _int(j['id']) ?? 0,
        name: _str(j['name']),
        kind: _str(j['kind']),
        lat: _double(j['lat']),
        lng: _double(j['lng']),
        openNow: _bool(j['openNow']),
        openHours: _str(j['openHours']),
        hasCamera: _bool(j['hasCamera']),
        hasGuard: _bool(j['hasGuard']),
        buyerKm: j['buyerKm'] == null ? null : _double(j['buyerKm']),
        note: j['note'] as String?,
      );

  final int id;
  final String name;
  final String kind;
  final double lat;
  final double lng;
  final bool openNow;
  final String openHours;
  final bool hasCamera;
  final bool hasGuard;
  final double? buyerKm;
  final String? note;
}

class NearbyResult {
  NearbyResult({
    required this.originLat,
    required this.originLng,
    required this.originLabel,
    required this.radiusKm,
    required this.buildings,
    required this.items,
    required this.mapPoints,
  });

  factory NearbyResult.fromJson(Map<String, dynamic> j) {
    final origin = Map<String, dynamic>.from((j['origin'] as Map?) ?? const {});
    return NearbyResult(
      originLat: _double(origin['lat']),
      originLng: _double(origin['lng']),
      originLabel: _str(origin['label']),
      radiusKm: _int(j['radiusKm']) ?? 2,
      buildings: _list(j['buildings'], NearbyBuilding.fromJson),
      items: _list(j['items'], NearbyItem.fromJson),
      mapPoints: _list(j['mapPoints'], MeetingPoint.fromJson),
    );
  }

  final double originLat;
  final double originLng;
  final String originLabel;
  final int radiusKm;
  final List<NearbyBuilding> buildings;
  final List<NearbyItem> items;
  final List<MeetingPoint> mapPoints;
}
