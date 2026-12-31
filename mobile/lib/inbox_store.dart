import 'dart:async';

import 'package:flutter/widgets.dart';

import 'api.dart';
import 'models.dart';

/// The inbox on the device: asks the server every few seconds whether anything changed, and downloads it only then.
class InboxStore extends ChangeNotifier with WidgetsBindingObserver {
  InboxStore(this.api, this.user) {
    WidgetsBinding.instance.addObserver(this);
    _timer = Timer.periodic(_checkEvery, (_) => _check());
    refresh();
  }

  static const _checkEvery = Duration(seconds: 5);

  /// Also covers what changes with time alone, such as the 24-hour reply window.
  static const _reloadEvery = Duration(seconds: 30);

  final Api api;
  final User user;
  late final Timer _timer;
  List<Conversation> conversations = [];
  bool loaded = false;
  String? error;

  /// The conversation on screen, or one a tapped notification asked for.
  final openRequest = ValueNotifier<String?>(null);

  /// Loaded with the first conversation opened; empty until then.
  final quickReplies = ValueNotifier<List<QuickReply>>(const []);

  /// What was typed and not sent, and whether it was a private note, which must never come back as a reply to the customer.
  /// shortcut: kept until the app is closed; keep them on the device when people ask for it.
  final drafts = <String, ({String text, bool note})>{};

  Future<void> loadQuickReplies() async {
    try {
      final replies = await api.quickReplies();
      if (!_disposed) quickReplies.value = replies;
    } on ApiException {
      // The next conversation opened asks again.
    }
  }

  String _version = '';
  DateTime _loadedAt = DateTime(2000);
  Future<void>? _loading;
  bool _checking = false;
  bool _visible = true;
  bool _disposed = false;

  Conversation? byId(String id) {
    for (final item in conversations) {
      if (item.id == id) return item;
    }
    return null;
  }

  Future<void> _check() async {
    if (!_visible || _checking || _loading != null) return;
    _checking = true;
    try {
      if (!loaded || DateTime.now().difference(_loadedAt) >= _reloadEvery) return await refresh();
      final version = await api.inboxVersion();
      if (version == _version) return;
      _version = version;
      await refresh();
    } on ApiException {
      // The next check tries again.
    } finally {
      _checking = false;
    }
  }

  /// Never throws: a failure is kept in [error] while the last list stays on screen.
  Future<void> refresh() => _loading ??= _load().whenComplete(() => _loading = null);

  /// After a change made here: a download already under way may be older than the change.
  Future<void> refreshAfterChange() async {
    await _loading;
    await refresh();
  }

  Future<void> _load() async {
    try {
      final fresh = await api.conversations();
      if (fresh != null) conversations = fresh;
      loaded = true;
      error = null;
      _loadedAt = DateTime.now();
    } on ApiException catch (failure) {
      error = failure.message;
    } catch (_) {
      error = 'تعذر قراءة المحادثات. حاول مجددًا.';
    }
    if (!_disposed) notifyListeners();
  }

  Future<void> markRead(Conversation item) async {
    if (item.unread == 0) return;
    final before = item.unread;
    item.unread = 0;
    notifyListeners();
    try {
      await api.updateConversation(item.id, {'unread': 0});
    } on ApiException {
      // Put back without telling the screens: the next check shows it, and the open conversation tries again then,
      // not at once in a loop.
      item.unread = before;
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _visible = state == AppLifecycleState.resumed;
    if (_visible) refresh();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer.cancel();
    openRequest.dispose();
    quickReplies.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}
