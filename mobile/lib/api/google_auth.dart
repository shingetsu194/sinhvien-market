import 'package:google_sign_in/google_sign_in.dart';

import 'models.dart';
import 'services.dart';

/// Google sign-in on Android. The Google account picker returns an ID token issued for
/// the website's OAuth client (the server tells the app which one); the PHP API checks
/// that token with Google and opens the same session as a password login.
class GoogleAuth {
  GoogleAuth._();

  static Future<void>? _init;

  static Future<void> _ensureInitialized() {
    return _init ??= () async {
      final clientId = await Api.googleServerClientId();
      if (clientId == null) {
        throw GoogleAuthError('Máy chủ chưa bật đăng nhập bằng Google.');
      }
      await GoogleSignIn.instance.initialize(serverClientId: clientId);
    }()
        .catchError((Object e) {
      _init = null; // let the next tap try again (server may be reachable later)
      throw e;
    });
  }

  /// Signed-in user, or `null` when the user closed the Google account picker.
  static Future<AppUser?> signIn() async {
    await _ensureInitialized();
    final GoogleSignInAccount account;
    try {
      account = await GoogleSignIn.instance.authenticate();
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled || e.code == GoogleSignInExceptionCode.interrupted) {
        return null;
      }
      if (e.code == GoogleSignInExceptionCode.clientConfigurationError ||
          e.code == GoogleSignInExceptionCode.providerConfigurationError) {
        throw GoogleAuthError('Ứng dụng chưa được đăng ký với Google. Hãy dùng email và mật khẩu.');
      }
      throw GoogleAuthError('Đăng nhập Google không thành công. Vui lòng thử lại.');
    }
    final idToken = account.authentication.idToken;
    if (idToken == null || idToken.isEmpty) {
      throw GoogleAuthError('Google không trả về mã đăng nhập. Vui lòng thử lại.');
    }
    return Api.googleLogin(idToken);
  }

  /// Forget the chosen Google account so the next sign-in shows the picker again.
  static Future<void> signOut() async {
    if (_init == null) return;
    try {
      await _init;
      await GoogleSignIn.instance.signOut();
    } catch (_) {
      // Nothing to clear when Google sign-in was never set up.
    }
  }
}

class GoogleAuthError implements Exception {
  GoogleAuthError(this.message);

  final String message;

  @override
  String toString() => message;
}
