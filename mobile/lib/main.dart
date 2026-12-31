import 'package:material_ui/material_ui.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'login_screen.dart';
import 'menu.dart';
import 'models.dart';
import 'push.dart';
import 'theme.dart';

const _storage = FlutterSecureStorage();
const _sessionKey = 'session';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  String? session;
  try {
    session = await _storage.read(key: _sessionKey);
  } catch (_) {
    // A device restored from a backup cannot read the old value: sign in again.
    await _storage.deleteAll();
  }
  final api = Api(
    session: session,
    onSession: (value) => value == null ? _storage.delete(key: _sessionKey) : _storage.write(key: _sessionKey, value: value),
  );
  runApp(LinklyApp(api: api, push: Push(api)));
}

class LinklyApp extends StatefulWidget {
  const LinklyApp({super.key, required this.api, required this.push});

  final Api api;
  final Push push;

  @override
  State<LinklyApp> createState() => _LinklyAppState();
}

class _LinklyAppState extends State<LinklyApp> {
  final _navigator = GlobalKey<NavigatorState>();
  InboxStore? _inbox;
  User? _expiredSubscription;
  bool _starting = true;
  String? _startError;
  String? _pendingOpen;

  @override
  void initState() {
    super.initState();
    widget.api.onExpired = _signedOut;
    widget.api.onWorkspaceChanged = _reopen;
    widget.push.start(_openConversation);
    _resume();
  }

  @override
  void dispose() {
    _inbox?.dispose();
    super.dispose();
  }

  Future<void> _resume() async {
    setState(() {
      _starting = true;
      _startError = null;
    });
    if (widget.api.session != null) {
      try {
        _signedIn(await widget.api.me());
      } on ApiException catch (error) {
        // 401 has already led to _signedOut; anything else is a connection problem and keeps the session.
        if (error.status != 401) _startError = error.message;
      }
    }
    if (mounted) setState(() => _starting = false);
  }

  void _reopen() {
    _clear();
    _resume();
  }

  void _openConversation(String id) {
    final inbox = _inbox;
    if (inbox == null) {
      _pendingOpen = id;
    } else {
      inbox.openRequest.value = id;
    }
  }

  void _signedIn(User user) {
    if (!mounted) return;
    setState(() {
      _expiredSubscription = user.subscriptionExpired ? user : null;
      if (!user.subscriptionExpired) {
        _inbox = InboxStore(widget.api, user)..openRequest.value = _pendingOpen;
        _pendingOpen = null;
      }
    });
    if (!user.subscriptionExpired) widget.push.register();
  }

  Future<void> _logout() async {
    await widget.push.unregister();
    await widget.api.logout();
    _clear();
  }

  Future<void> _signedOut() async {
    await widget.api.forgetSession();
    await widget.push.unregister();
    _clear();
  }

  void _clear() {
    if (!mounted) return;
    _navigator.currentState?.popUntil((route) => route.isFirst);
    final old = _inbox;
    setState(() {
      _inbox = null;
      _expiredSubscription = null;
    });
    // The screens that listen to it are gone after this frame.
    WidgetsBinding.instance.addPostFrameCallback((_) => old?.dispose());
  }

  @override
  Widget build(BuildContext context) {
    final inbox = _inbox;
    return MaterialApp(
      title: 'Linkly',
      navigatorKey: _navigator,
      debugShowCheckedModeBanner: false,
      theme: linklyTheme,
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      builder: (_, child) => LogoutScope(onLogout: _logout, child: child!),
      home: _starting
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : _startError != null
              ? _Notice(text: _startError!, action: 'إعادة المحاولة', onAction: _resume)
              : _expiredSubscription != null
                  ? _Notice(text: 'اشتراك مساحة العمل منتهٍ، لذلك المحادثات متوقفة.\nتواصل مع مالك الحساب.', action: 'تسجيل الخروج', onAction: _logout)
                  : inbox == null
                      ? LoginScreen(api: widget.api, onSignedIn: _signedIn)
                      : HomeScreen(key: ObjectKey(inbox), inbox: inbox),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text, required this.action, required this.onAction});

  final String text;
  final String action;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(mainAxisSize: MainAxisSize.min, spacing: 20, children: [
              Text(text, textAlign: TextAlign.center),
              FilledButton(onPressed: onAction, child: Text(action)),
            ]),
          ),
        ),
      );
}
