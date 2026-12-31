import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import 'models.dart';

const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'https://linklysa.io');
const sessionCookie = 'audiencew_session';

class ApiException implements Exception {
  ApiException(this.message, [this.status = 0]);
  final String message;
  final int status;
  @override
  String toString() => message;
}

/// What the sign-in screen has to do next.
sealed class LoginResult {}

class LoggedIn extends LoginResult {
  LoggedIn(this.user);
  final User user;
}

class NeedsCode extends LoginResult {
  NeedsCode(this.pendingToken);
  final String pendingToken;
}

/// Talks to the same API as the dashboard, with the same session cookie.
class Api {
  Api({http.Client? client, this.session, this.onSession}) : _client = client ?? http.Client();

  final http.Client _client;

  /// The signed session value; null when signed out.
  String? session;

  /// Called when the session changes, to keep it on the device (or forget it).
  final Future<void> Function(String? session)? onSession;

  /// The server no longer accepts the session.
  VoidCallback? onExpired;

  /// The person moved to another of their companies: everything on screen is the old one's.
  VoidCallback? onWorkspaceChanged;

  /// While the password changes the server already refuses the old session, and the new one is not here yet.
  bool _changingSession = false;

  String? _inboxEtag;

  Uri _uri(String path) => Uri.parse('$apiBase$path');

  Map<String, String> get authHeaders => {if (session != null) 'Cookie': '$sessionCookie=$session'};

  Future<http.Response> _send(http.BaseRequest request, {Duration timeout = const Duration(seconds: 30)}) async {
    final sentWith = session;
    request.headers.addAll(authHeaders);
    final http.Response response;
    try {
      response = await http.Response.fromStream(await _client.send(request).timeout(timeout)).timeout(timeout);
    } on TimeoutException {
      throw ApiException('انتهت مهلة الاتصال. تأكد من وصول الرسالة قبل إعادة المحاولة.');
    } catch (_) {
      throw ApiException('تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مجددًا.');
    }
    if (response.statusCode < 400) return response;
    // A send can also answer 401 when a linked channel's own access expired, so the session is asked about before signing out.
    if (response.statusCode == 401 && !_changingSession && sentWith != null && sentWith == session && !await _sessionAlive() && !_changingSession && sentWith == session) onExpired?.call();
    throw ApiException(_errorText(response), response.statusCode);
  }

  Future<bool> _sessionAlive() async {
    try {
      final response = await _client.get(_uri('/api/auth/me'), headers: authHeaders).timeout(const Duration(seconds: 15));
      return response.statusCode != 401;
    } catch (_) {
      return true;
    }
  }

  static String _errorText(http.Response response) {
    try {
      final body = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final text = body['error'] ?? body['message'];
      if (text is String && text.isNotEmpty) return text;
    } catch (_) {
      // Not the API's own answer (a proxy page, for example).
    }
    return response.statusCode == 413 ? 'حجم المرفق أكبر من الحد المسموح.' : 'تعذر تنفيذ العملية (${response.statusCode}).';
  }

  Future<Map<String, dynamic>> _json(String method, String path, [Object? body, Duration timeout = const Duration(seconds: 30)]) async {
    final request = http.Request(method, _uri(path));
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    return _decode(await _send(request, timeout: timeout));
  }

  static Map<String, dynamic> _decode(http.Response response) => jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;

  Future<LoginResult> login(String email, String password) async {
    final request = http.Request('POST', _uri('/api/auth/login'))
      ..headers['Content-Type'] = 'application/json'
      ..body = jsonEncode({'email': email, 'password': password, 'remember': true});
    final response = await _send(request);
    final body = _decode(response);
    if (body['twoFactorRequired'] == true) return NeedsCode(body['pendingToken'] as String);
    return _finishLogin(response, body);
  }

  Future<LoginResult> verifyCode(String pendingToken, String code) async {
    final request = http.Request('POST', _uri('/api/auth/2fa/verify'))
      ..headers['Content-Type'] = 'application/json'
      ..body = jsonEncode({'pendingToken': pendingToken, 'code': code});
    final response = await _send(request);
    return _finishLogin(response, _decode(response));
  }

  /// Answers the same whether or not the address has an account.
  Future<String> forgotPassword(String email) async => (await _json('POST', '/api/auth/forgot-password', {'email': email}))['message'] as String;

  Future<void> resendCode(String pendingToken) => _json('POST', '/api/auth/2fa/resend', {'pendingToken': pendingToken});

  Future<void> _keepSession(http.Response response) async {
    final value = RegExp('$sessionCookie=([^;,]+)').firstMatch(response.headers['set-cookie'] ?? '')?.group(1);
    if (value == null) throw ApiException('تعذر تسجيل الدخول. حاول مجددًا.');
    session = value;
    _inboxEtag = null;
    await onSession?.call(value);
  }

  /// Signs the account out everywhere else; this device gets a new session.
  Future<void> changePassword(String current, String next) async {
    final request = http.Request('POST', _uri('/api/account/password'))
      ..headers['Content-Type'] = 'application/json'
      ..body = jsonEncode({'currentPassword': current, 'newPassword': next});
    _changingSession = true;
    try {
      await _keepSession(await _send(request));
    } finally {
      _changingSession = false;
    }
  }

  Future<LoginResult> _finishLogin(http.Response response, Map<String, dynamic> body) async {
    await _keepSession(response);
    try {
      // Only this one says which sections the person may open.
      return LoggedIn(await me());
    } on ApiException {
      return LoggedIn(User.fromJson(body['user'] as Map<String, dynamic>));
    }
  }

  Future<User> me() async {
    _inboxEtag = null; // It may be another company's inbox now.
    final body = await _json('GET', '/api/auth/me');
    return User.fromJson({...body['user'] as Map<String, dynamic>, 'access': body['access']});
  }

  /// The answer's data, for the sections that show it as it comes.
  Future<dynamic> data(String method, String path, [Object? body]) async => (await _json(method, path, body))['data'];

  /// The whole answer, for the few addresses that do not wrap it in `data`.
  Future<Map<String, dynamic>> raw(String method, String path, [Object? body]) => _json(method, path, body);

  /// A form with an optional picture (a data address) or file, for the addresses that take files.
  Future<dynamic> form(String path, Map<String, String> fields, {String picture = '', (String, Uint8List)? file}) async {
    final request = http.MultipartRequest('POST', _uri(path))..fields.addAll(fields);
    if (file != null) request.files.add(http.MultipartFile.fromBytes('file', file.$2, filename: file.$1));
    if (picture.isNotEmpty) {
      final data = UriData.parse(picture);
      request.files.add(http.MultipartFile.fromBytes('headerMedia', data.contentAsBytes(), filename: 'picture.${data.mimeType.split('/').last}', contentType: MediaType.parse(data.mimeType)));
    }
    return _decode(await _send(request, timeout: const Duration(minutes: 2)))['data'];
  }

  /// Ends the session on the server too. The device forgets it even when the server cannot be reached.
  Future<void> logout() async {
    try {
      await _json('POST', '/api/auth/logout');
    } on ApiException {
      // Signing out on the device must always work.
    }
    await forgetSession();
  }

  Future<void> forgetSession() async {
    session = null;
    _inboxEtag = null;
    await onSession?.call(null);
  }

  /// Changes whenever anything in the inbox does; far lighter than the inbox itself.
  Future<String> inboxVersion() async => (await _json('GET', '/api/conversations/version'))['version'] as String? ?? '';

  /// Null when nothing changed since the last call. Each conversation brings only its latest messages ([recentMessages]).
  Future<List<Conversation>?> conversations() async {
    final request = http.Request('GET', _uri('/api/conversations?recent=1'));
    if (_inboxEtag != null) request.headers['If-None-Match'] = _inboxEtag!;
    final response = await _send(request, timeout: const Duration(seconds: 60));
    if (response.statusCode == 304) return null;
    final list = await compute(parseConversations, response.bodyBytes);
    _inboxEtag = response.headers['etag'];
    return list;
  }

  /// Every message of one conversation.
  Future<List<Message>> thread(String id) async => messagesFrom(await data('GET', _messages(id)));

  /// Who wrote and when since [since], for the conversations whose period is longer than what the inbox brings.
  Future<Map<String, List<Message>>> activity(DateTime since) async => {
        for (final MapEntry(:key, :value) in (await data('GET', '/api/conversations/activity?since=${since.toUtc().toIso8601String()}') as Map<String, dynamic>).entries)
          key: [for (final row in value as List) Message.fromJson({'id': '', 'direction': row[0], 'createdAt': row[1]})],
      };

  /// Opens the customer's WhatsApp conversation, creating it when there is none, and answers with its id.
  Future<String> openByPhone(String phone, String name) async =>
      ((await _json('POST', '/api/conversations', {'phone': phone, 'name': name}))['data'] as Map<String, dynamic>)['id'] as String;

  Future<void> updateConversation(String id, Map<String, Object?> changes) => _json('PATCH', '/api/conversations/${Uri.encodeComponent(id)}', changes);

  /// The customer's stage, changed from the conversation: unlike a move on the leads page it never closes the conversation.
  Future<void> setStage(String id, String stage) => _json('PUT', '/api/conversations/${Uri.encodeComponent(id)}/lead-status', {'status': stage});

  /// A private note on the customer: on their timeline and in the conversation, for the team only.
  Future<void> addNote(String id, String text) => _json('POST', '/api/crm/leads/${Uri.encodeComponent(id)}/note', {'text': text});

  Future<void> sendText(String id, String text, {bool note = false, String? replyToMessageId, String? replyToCommentId}) => _json('POST', _messages(id), {
        'direction': note ? 'note' : 'out',
        'text': text,
        'replyToMessageId': ?replyToMessageId,
        'replyToCommentId': ?replyToCommentId,
      });

  static String _summary(String id) => '/api/conversations/${Uri.encodeComponent(id)}/summary';

  Future<Map<String, dynamic>> summary(String id) async => (await _json('GET', _summary(id)))['data'] as Map<String, dynamic>;

  /// Longer than the server itself waits for the AI.
  Future<Map<String, dynamic>> summarize(String id) async => (await _json('POST', _summary(id), null, const Duration(seconds: 70)))['data'] as Map<String, dynamic>;

  Future<Map<String, dynamic>> suggest(String id, String operation, String draft) async =>
      (await _json('POST', '/api/conversations/${Uri.encodeComponent(id)}/suggest-reply', {'operation': operation, 'language': operation == 'translate' ? 'en' : 'ar', 'draft': draft}, const Duration(seconds: 70)))['data'] as Map<String, dynamic>;

  Future<void> transcribe(String id, String messageId) => _json('POST', '${_messages(id)}/${Uri.encodeComponent(messageId)}/transcribe', {'language': 'ar'}, const Duration(seconds: 70));

  Future<void> deleteMessage(String id, String messageId) => _json('DELETE', '${_messages(id)}/${Uri.encodeComponent(messageId)}');

  Future<void> deleteConversation(String id) => _json('DELETE', '/api/conversations/${Uri.encodeComponent(id)}');

  Future<void> sendTemplate(String id, Template template) => _json('POST', _messages(id), {
        'direction': 'out',
        'text': template.message,
        'messageType': 'template',
        'templateName': template.name,
        'templateLanguage': template.language,
        'forceWindowExpired': true,
      });

  Future<void> sendFile(String id, {required String type, required String name, required String mimeType, required Uint8List bytes}) async {
    final request = http.MultipartRequest('POST', _uri(_messages(id)))
      ..fields['payload'] = jsonEncode({
        'direction': 'out',
        'text': '',
        'attachment': {'type': type, 'name': name, 'mimeType': mimeType},
      })
      ..files.add(http.MultipartFile.fromBytes('file', bytes, filename: name));
    await _send(request, timeout: const Duration(minutes: 3));
  }

  String _messages(String id) => '/api/conversations/${Uri.encodeComponent(id)}/messages';

  Future<List<String>> employeeNames() async {
    final rows = (await _json('GET', '/api/employees'))['data'] as List;
    return [for (final row in rows.cast<Map<String, dynamic>>()) if (row['status'] != 'مُزال') row['name'] as String];
  }

  Future<List<QuickReply>> quickReplies() async => [for (final row in (await _json('GET', '/api/quick-replies'))['data'] as List) QuickReply.fromJson(row as Map<String, dynamic>)];

  /// Counts the use, which is what orders the list.
  Future<void> usedQuickReply(String id) => _json('POST', '/api/quick-replies/${Uri.encodeComponent(id)}/use');

  Future<List<Template>> approvedTemplates() async {
    final rows = (await _json('GET', '/api/templates'))['data'] as List;
    return [for (final row in rows.cast<Map<String, dynamic>>()) if (row['status'] == 'معتمد') Template.fromJson(row)];
  }

  Future<void> registerDevice(String token) => _json('POST', '/api/push/subscribe', {'fcmToken': token});

  Future<void> unregisterDevice(String token) => _json('POST', '/api/push/unsubscribe', {'endpoint': 'fcm:$token'});

  /// Attachments are either on our own server (needs the session) or on another site, which must never receive it.
  static bool isOwnFile(String url) => url.startsWith('/') && !url.startsWith('//');

  static String fileUrl(String url) => isOwnFile(url) ? '$apiBase$url' : url;

  Map<String, String> fileHeaders(String url) => isOwnFile(url) ? authHeaders : const {};

  Future<Uint8List> download(String url) async {
    try {
      final response = await _client.get(Uri.parse(fileUrl(url)), headers: fileHeaders(url)).timeout(const Duration(minutes: 2));
      if (response.statusCode == 200) return response.bodyBytes;
    } catch (_) {
      // Reported below, the same as a refused download.
    }
    throw ApiException('تعذر تحميل المرفق. حاول مجددًا.');
  }
}

List<Conversation> parseConversations(Uint8List bytes) {
  final rows = (jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>)['data'] as List;
  return [for (final row in rows) Conversation.fromJson(row as Map<String, dynamic>)];
}
