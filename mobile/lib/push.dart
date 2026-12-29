// shortcut: uses the device-token API, which Firebase has deprecated but still supports; move to register()/onRegistered
// together with the "token" field in the server's lib/fcm.ts.
// ignore_for_file: deprecated_member_use
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'api.dart';

/// Notifications through Firebase. A build without android/app/google-services.json simply has none.
class Push {
  Push(this._api);

  final Api _api;
  bool _ready = false;
  Future<void>? _starting;
  String? _token;

  Future<void> start(void Function(String conversationId) onOpen) => _starting = _start(onOpen);

  Future<void> _start(void Function(String conversationId) onOpen) async {
    try {
      await Firebase.initializeApp();
      _ready = true;
      void open(RemoteMessage? message) {
        final id = conversationIdFromTag(message?.data['tag'] as String? ?? '');
        if (id != null) onOpen(id);
      }

      FirebaseMessaging.onMessageOpenedApp.listen(open);
      FirebaseMessaging.instance.onTokenRefresh.listen(_save);
      open(await FirebaseMessaging.instance.getInitialMessage());
    } catch (error) {
      debugPrint('Notifications are off: $error');
    }
  }

  /// Called on every start while signed in, so the device always follows the current account and workspace.
  Future<void> register() async {
    await _starting;
    if (!_ready) return;
    try {
      await FirebaseMessaging.instance.requestPermission();
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null) await _save(token);
    } catch (error) {
      debugPrint('Device registration failed: $error');
    }
  }

  Future<void> _save(String token) async {
    _token = token;
    if (_api.session == null) return;
    try {
      await _api.registerDevice(token);
    } on ApiException catch (error) {
      debugPrint('Device registration failed: $error');
    }
  }

  /// Before signing out. Deleting the token also stops notifications when the server cannot be reached.
  Future<void> unregister() async {
    if (!_ready) return;
    try {
      if (_token != null && _api.session != null) await _api.unregisterDevice(_token!);
    } on ApiException {
      // The deleted token below makes the server drop the device on its next send.
    }
    try {
      await FirebaseMessaging.instance.deleteToken();
    } catch (error) {
      debugPrint('Token removal failed: $error');
    }
    _token = null;
  }
}

/// The server tags a customer's message "conversation-ID"; other notices (orders, summaries) open the inbox.
String? conversationIdFromTag(String tag) {
  const prefix = 'conversation-';
  return tag.startsWith(prefix) && tag.length > prefix.length ? tag.substring(prefix.length) : null;
}
