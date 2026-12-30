import 'package:material_ui/material_ui.dart';

/// The dashboard's colours (app/dashboard/dashboard.css).
abstract final class Brand {
  static const main = Color(0xFF178A82);
  static const dark = Color(0xFF062725);

  /// Teal for small text, dark enough to read on white.
  static const link = Color(0xFF0B7A72);

  /// The logo's blue: the focused field on the dark sign-in screen.
  static const focusOnDark = Color(0xFF01AAFB);
  static const soft = Color(0xFFEEFBF9);

  // The conversations screens, measured on the dashboard at phone width.
  static const action = Color(0xFF11766F);
  static const actionText = Color(0xFF0F5F5B);
  static const send = Color(0xFF008069);
  static const card = Color(0xFFE4EBE9);
  static const row = Color(0xFFE9EDEF);
  static const control = Color(0xFFF8FAF9);
  static const controlText = Color(0xFF34443F);
  static const chatBar = Color(0xFFF0F2F5);
  static const chatPaper = Color(0xFFEFEAE2);
  static const chatInk = Color(0xFF111B21);
  static const chatMeta = Color(0xFF54656F);
  static const outBubble = Color(0xFFD9FDD3);
  static const privateNote = Color(0xFFFFF3C4);
  static const warnBack = Color(0xFFFFEDD5);
  static const dangerBack = Color(0xFFFEE2E2);
  static const dangerText = Color(0xFF991B1B);
  static const noteBubble = Color(0xFFFFF7ED);
  static const noteText = Color(0xFF9A3412);
  static const background = Color(0xFFF0F4F3);
  static const ink = Color(0xFF121D1A);
  static const muted = Color(0xFF4A5C57);
  static const line = Color(0xFFDDE5E3);
  static const danger = Color(0xFFB91C1C);
}

const _font = 'Thmanyah Sans';

/// Android's own page change and back gesture, shorter: conversations are opened and left all day.
class _PageChange extends PredictiveBackPageTransitionsBuilder {
  const _PageChange();

  @override
  Duration get transitionDuration => const Duration(milliseconds: 280);

  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 200);
}

final linklyTheme = ThemeData(
  fontFamily: _font,
  pageTransitionsTheme: const PageTransitionsTheme(builders: {TargetPlatform.android: _PageChange()}),
  scaffoldBackgroundColor: Brand.background,
  colorScheme: ColorScheme.fromSeed(seedColor: Brand.main, primary: Brand.main, onPrimary: Colors.white, surface: Colors.white, onSurface: Brand.ink, error: Brand.danger),
  appBarTheme: const AppBarTheme(
    backgroundColor: Colors.white, foregroundColor: Brand.ink, surfaceTintColor: Colors.transparent,
    titleTextStyle: TextStyle(fontFamily: _font, fontSize: 18, fontWeight: FontWeight.bold, color: Brand.ink),
    shape: Border(bottom: BorderSide(color: Brand.line)),
  ),
  inputDecorationTheme: InputDecorationTheme(
    filled: true,
    fillColor: Colors.white,
    labelStyle: const TextStyle(color: Brand.muted),
    hintStyle: const TextStyle(color: Brand.muted),
    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Color(0xFF748681))),
  ),
  filledButtonTheme: FilledButtonThemeData(
    style: FilledButton.styleFrom(
      backgroundColor: Brand.action,
      minimumSize: const Size(64, 48),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      textStyle: const TextStyle(fontFamily: _font, fontSize: 16, fontWeight: FontWeight.bold),
    ),
  ),
  dialogTheme: DialogThemeData(backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)), titleTextStyle: const TextStyle(fontFamily: _font, fontSize: 20, fontWeight: FontWeight.bold, color: Brand.ink)),
  textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: Brand.link, minimumSize: const Size(48, 48), textStyle: const TextStyle(fontFamily: _font, fontSize: 15, fontWeight: FontWeight.bold))),
  bottomSheetTheme: const BottomSheetThemeData(backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20)))),
  popupMenuTheme: PopupMenuThemeData(color: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
  floatingActionButtonTheme: const FloatingActionButtonThemeData(
    backgroundColor: Brand.action, foregroundColor: Colors.white, elevation: 0,
    extendedTextStyle: TextStyle(fontFamily: _font, fontSize: 15, fontWeight: FontWeight.bold),
  ),
  // The same pill as the conversations' filters.
  chipTheme: ChipThemeData(
    backgroundColor: Colors.white,
    selectedColor: Brand.soft,
    checkmarkColor: Brand.actionText,
    shape: const StadiumBorder(),
    side: WidgetStateBorderSide.resolveWith((states) => BorderSide(color: states.contains(WidgetState.selected) ? Brand.main : Brand.card)),
    labelStyle: const TextStyle(fontFamily: _font, fontSize: 13, fontWeight: FontWeight.bold, color: Brand.ink),
  ),
  snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: Brand.dark),
);

void showMessage(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}
