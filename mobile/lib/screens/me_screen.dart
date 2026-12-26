import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../api/services.dart';
import '../config.dart';
import '../state/session.dart';
import '../ui/theme.dart';
import '../ui/residence_badge.dart';
import '../ui/widgets.dart';

/// Tab "Tôi": profile header + menu, like Shopee's "Tôi".
class MeScreen extends StatefulWidget {
  const MeScreen({super.key});

  @override
  State<MeScreen> createState() => _MeScreenState();
}

class _MeScreenState extends State<MeScreen> {
  Profile? _profile;

  @override
  void initState() {
    super.initState();
    Session.instance.addListener(_load);
    _load();
  }

  @override
  void dispose() {
    Session.instance.removeListener(_load);
    super.dispose();
  }

  Future<void> _load() async {
    if (!Session.instance.signedIn) {
      if (mounted) setState(() => _profile = null);
      return;
    }
    try {
      final p = await Api.profile();
      if (mounted) setState(() => _profile = p);
    } catch (_) {
      // The header falls back to the session name.
    }
  }

  Widget _item(IconData icon, String label, VoidCallback onTap, {String? key}) => Material(
        color: Colors.white,
        child: ListTile(
          key: key == null ? null : ValueKey(key),
          leading: Icon(icon, color: Brand.primary),
          title: Text(label),
          trailing: const Icon(Icons.chevron_right),
          onTap: onTap,
        ),
      );

  @override
  Widget build(BuildContext context) {
    final user = Session.instance.user;
    final nav = Navigator.of(context);
    return Scaffold(
      body: ListView(padding: EdgeInsets.zero, children: [
        Container(
          color: Brand.primary,
          padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + 20, 16, 20),
          child: user == null
              ? Row(children: [
                  const CircleAvatar(radius: 28, backgroundColor: Colors.white24, child: Icon(Icons.person, color: Colors.white, size: 32)),
                  const SizedBox(width: 12),
                  const Expanded(child: Text('Chào bạn!', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700))),
                  FilledButton.tonal(onPressed: () => nav.pushNamed('/login'), child: const Text('Đăng nhập')),
                ])
              : Row(children: [
                  CircleAvatar(
                    radius: 28,
                    backgroundColor: Colors.white,
                    child: Text(user.name.isEmpty ? '?' : user.name.characters.first.toUpperCase(),
                        style: const TextStyle(color: Brand.primary, fontSize: 24, fontWeight: FontWeight.w800)),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Flexible(
                          child: Text(_profile?.name ?? user.name,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700)),
                        ),
                        if (_profile?.studentVerified == true) ...[
                          const SizedBox(width: 4),
                          const Icon(Icons.verified, color: Colors.white, size: 18),
                        ],
                      ]),
                      const SizedBox(height: 2),
                      Text(
                        [
                          if (_profile != null && _profile!.rankName.isNotEmpty) _profile!.rankName,
                          if (_profile != null) '${_profile!.coins} xu',
                          if (_profile != null && _profile!.university.isNotEmpty) _profile!.university,
                        ].join(' · '),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Colors.white70, fontSize: 12),
                      ),
                      if (residenceLook(user) != null) ...[
                        const SizedBox(height: 6),
                        Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                          MyResidenceChip(user),
                          if (residenceLook(user)!.detail.isNotEmpty)
                            Text(residenceLook(user)!.detail, style: const TextStyle(color: Colors.white, fontSize: 11.5)),
                        ]),
                      ],
                    ]),
                  ),
                ]),
        ),
        if (user != null)
          Container(
            color: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
              _Shortcut(Icons.receipt_long_outlined, 'Đơn mua', () => nav.pushNamed('/orders')),
              _Shortcut(Icons.local_shipping_outlined, 'Đơn bán', () => nav.pushNamed('/orders', arguments: true)),
              _Shortcut(Icons.inventory_2_outlined, 'Tin đăng', () => nav.pushNamed('/my-listings')),
              _Shortcut(Icons.chat_bubble_outline, 'Tin nhắn', () => nav.pushNamed('/chats')),
            ]),
          ),
        const SizedBox(height: 8),
        _item(Icons.campaign_outlined, 'Bảng tin & sự kiện KTX', () => nav.pushNamed('/notices'), key: 'me-notices'),
        _item(Icons.favorite_border, 'Sản phẩm yêu thích (web)', () => openWeb(context, '/wishlist')),
        _item(Icons.apartment_outlined, 'Dịch vụ KTX: phòng, hóa đơn, sửa chữa (web)', () => openWeb(context, '/residence')),
        _item(Icons.auto_awesome_outlined, 'Tìm kiếm AI & đăng nhu cầu (web)', () => openWeb(context, '/requests')),
        const SizedBox(height: 8),
        _item(Icons.dns_outlined, 'Cài đặt máy chủ', () => nav.pushNamed('/settings'), key: 'me-settings'),
        _item(Icons.public, 'Mở website SinhVienMarket', () => openWeb(context, '/')),
        if (user != null)
          Material(
            color: Colors.white,
            child: ListTile(
              key: const ValueKey('me-logout'),
              leading: const Icon(Icons.logout, color: Colors.red),
              title: const Text('Đăng xuất', style: TextStyle(color: Colors.red)),
              onTap: () async {
                await Session.instance.logout();
                if (context.mounted) showSnack(context, 'Đã đăng xuất');
              },
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Text('Máy chủ: ${AppConfig.baseUrl}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 11, color: Colors.black38)),
        ),
      ]),
    );
  }
}

class _Shortcut extends StatelessWidget {
  const _Shortcut(this.icon, this.label, this.onTap);

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: Padding(
          padding: const EdgeInsets.all(6),
          child: Column(children: [
            Icon(icon, color: Brand.price),
            const SizedBox(height: 4),
            Text(label, style: const TextStyle(fontSize: 12)),
          ]),
        ),
      );
}

/// Where the website/API lives (emulator, LAN IP of the dev PC, or the deployed https site).
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final _url = TextEditingController(text: AppConfig.baseUrl);
  String? _status;
  bool _busy = false;

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final value = AppConfig.normalize(_url.text);
    if (!AppConfig.isValid(value)) {
      setState(() => _status = 'Địa chỉ phải dạng http(s)://máy-chủ[:cổng], không có đường dẫn phía sau.');
      return;
    }
    setState(() {
      _busy = true;
      _status = null;
    });
    final previous = AppConfig.baseUrl;
    final changed = value != previous;
    await AppConfig.save(value);
    try {
      // The session cookie belongs to the old server.
      if (changed) {
        await ApiClient.instance.clearSession();
        Session.instance.signedInAs(null);
      }
      await Api.categories();
      await Session.instance.restore();
      if (mounted) setState(() => _status = 'Kết nối được tới $value.');
    } catch (e) {
      if (mounted) setState(() => _status = 'Đã lưu nhưng chưa kết nối được: ${errorText(e)}');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Cài đặt máy chủ')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          TextField(
            key: const ValueKey('settings-url'),
            controller: _url,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(labelText: 'Địa chỉ website SinhVienMarket'),
          ),
          const SizedBox(height: 8),
          const Text(
            '• Máy ảo Android, web chạy trên máy tính này: http://10.0.2.2:3000\n'
            '• Điện thoại thật cùng Wi-Fi: http://<IP LAN của máy tính>:3000\n'
            '• Bản đã triển khai: địa chỉ https:// của website',
            style: TextStyle(fontSize: 12, color: Colors.black54, height: 1.5),
          ),
          const SizedBox(height: 16),
          FilledButton(onPressed: _busy ? null : _save, child: const Text('Lưu & kiểm tra kết nối')),
          TextButton(
            onPressed: () => setState(() => _url.text = AppConfig.defaultBaseUrl),
            child: Text('Dùng mặc định (${AppConfig.defaultBaseUrl})'),
          ),
          if (_status != null) ...[const SizedBox(height: 8), Text(_status!)],
        ]),
      );
}
