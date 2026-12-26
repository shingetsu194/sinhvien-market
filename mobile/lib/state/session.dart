import 'package:material_ui/material_ui.dart';

import '../api/google_auth.dart';
import '../api/models.dart';
import '../api/services.dart';

/// Who is signed in. The PHP session cookie is the source of truth: on start the app asks
/// `/api/auth/me` whether the saved cookie is still valid.
class Session extends ChangeNotifier {
  Session._();

  static final Session instance = Session._();

  AppUser? user;
  bool restoring = true;

  bool get signedIn => user != null;

  Future<void> restore() async {
    try {
      user = await Api.me();
    } catch (_) {
      user = null;
    }
    restoring = false;
    notifyListeners();
  }

  void signedInAs(AppUser? value) {
    user = value;
    notifyListeners();
  }

  Future<void> logout() async {
    try {
      await Api.logout();
    } catch (_) {
      // Signing out locally is enough when the server is unreachable.
    }
    await GoogleAuth.signOut();
    user = null;
    notifyListeners();
  }

  /// Called when the API answers 401 (session expired or signed in elsewhere).
  void expired() {
    if (user == null) return;
    user = null;
    notifyListeners();
  }
}
