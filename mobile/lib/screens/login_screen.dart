import 'package:material_ui/material_ui.dart';

import '../api/google_auth.dart';
import '../api/services.dart';
import '../state/session.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Đăng nhập bằng tài khoản sinh viên của website (email + mật khẩu, hoặc Google).
/// Đăng ký, OTP và quên mật khẩu làm trên web (same rules: lockout after failed
/// attempts, single session).
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _hide = true;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final email = _email.text.trim();
    if (email.isEmpty || _password.text.isEmpty) {
      setState(() => _error = 'Nhập email và mật khẩu.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final (status, user) = await Api.login(email, _password.text);
      if (!mounted) return;
      if (status == 'verify_otp') {
        setState(() => _error = 'Tài khoản chưa xác thực email. Mở website để nhập mã OTP rồi đăng nhập lại.');
        return;
      }
      Session.instance.signedInAs(user ?? await Api.me());
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _google() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final user = await GoogleAuth.signIn();
      if (!mounted || user == null) return; // picker closed: stay on this screen
      Session.instance.signedInAs(user);
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Đăng nhập')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        const SizedBox(height: 12),
        const Icon(Icons.storefront, size: 64, color: Brand.primary),
        const SizedBox(height: 8),
        const Text('SinhVienMarket',
            textAlign: TextAlign.center, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Brand.primary)),
        const Text('Chợ đồ cũ của sinh viên KTX', textAlign: TextAlign.center, style: TextStyle(color: Colors.black54)),
        const SizedBox(height: 28),
        TextField(
          key: const ValueKey('login-email'),
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          decoration: const InputDecoration(labelText: 'Email sinh viên', prefixIcon: Icon(Icons.mail_outline)),
        ),
        const SizedBox(height: 12),
        TextField(
          key: const ValueKey('login-password'),
          controller: _password,
          obscureText: _hide,
          autofillHints: const [AutofillHints.password],
          onSubmitted: (_) => _submit(),
          decoration: InputDecoration(
            labelText: 'Mật khẩu',
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
              onPressed: () => setState(() => _hide = !_hide),
            ),
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, key: const ValueKey('login-error'), style: const TextStyle(color: Colors.red)),
        ],
        const SizedBox(height: 20),
        FilledButton(
          key: const ValueKey('login-submit'),
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
          onPressed: _busy ? null : _submit,
          child: _busy
              ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
              : const Text('Đăng nhập'),
        ),
        const SizedBox(height: 16),
        const Row(children: [
          Expanded(child: Divider()),
          Padding(padding: EdgeInsets.symmetric(horizontal: 12), child: Text('hoặc', style: TextStyle(color: Colors.black45))),
          Expanded(child: Divider()),
        ]),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          key: const ValueKey('login-google'),
          style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
          onPressed: _busy ? null : _google,
          icon: const Text('G', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Color(0xFF4285F4))),
          label: const Text('Tiếp tục với Google'),
        ),
        const SizedBox(height: 12),
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          TextButton(onPressed: () => openWeb(context, '/forgot-password'), child: const Text('Quên mật khẩu?')),
          TextButton(onPressed: () => openWeb(context, '/register'), child: const Text('Đăng ký trên web')),
        ]),
        const SizedBox(height: 8),
        const Text(
          'Dùng chung tài khoản với website. Đăng nhập trên điện thoại sẽ đăng xuất phiên trên máy khác (mỗi tài khoản một phiên).',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12, color: Colors.black45),
        ),
      ]),
    );
  }
}
