import 'package:material_ui/material_ui.dart';

/// Brand colours of the website ("hoa phượng" red-orange, cream background) with orange for prices and "Mua ngay".
class Brand {
  Brand._();

  static const Color primary = Color(0xFFCC3B18);
  static const Color price = Color(0xFFEE4D2D);
  static const Color buy = Color(0xFFF97316);
  static const Color safe = Color(0xFF059669);
  static const Color building = Color(0xFF7C3AED);
  static const Color background = Color(0xFFFBF8F5);
}

ThemeData buildTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: Brand.primary, primary: Brand.primary, surface: Colors.white);
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: Brand.background,
    appBarTheme: const AppBarTheme(
      backgroundColor: Brand.primary,
      foregroundColor: Colors.white,
      elevation: 0,
      centerTitle: false,
    ),
    cardTheme: const CardThemeData(color: Colors.white, elevation: 0, margin: EdgeInsets.zero),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.white,
      indicatorColor: Brand.primary.withValues(alpha: 0.12),
      labelTextStyle: WidgetStateProperty.all(const TextStyle(fontSize: 11, fontWeight: FontWeight.w600)),
    ),
  );
}
