@Tags(['local-server'])
library;

// Runs the app's real API client against a local copy of Linkly (see README.md). Skipped by a plain `flutter test`.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:linkly/api.dart';

void main() {
  test('sign in, read, answer, attach, assign, close, reopen, sign out', () async {
    final api = Api();
    await expectLater(api.login('owner@browser.test', 'wrong'), throwsA(isA<ApiException>().having((error) => error.status, 'status', 401)));
    final signedIn = await api.login('owner@browser.test', 'Browser-only-Password-927!');
    expect((signedIn as LoggedIn).user.isOwner, isTrue);
    expect((await api.me()).email, 'owner@browser.test');

    final list = (await api.conversations())!;
    final first = list.firstWhere((item) => item.id == 'a1');
    expect(await api.conversations(), isNull, reason: 'unchanged');

    final picture = first.messages.firstWhere((message) => message.attachment != null).attachment!;
    expect((await api.download(picture.url)).sublist(1, 4), utf8.encode('PNG'));

    final version = await api.inboxVersion();
    await api.sendText('a1', 'ملاحظة من التطبيق', note: true, replyToMessageId: 'a1-m0');
    expect(await api.inboxVersion(), isNot(version));
    await api.updateConversation('a1', {'unread': 0});
    expect(await api.employeeNames(), contains('سارة'));
    await api.updateConversation('a1', {'assignee': 'سارة', 'status': 'assigned'});
    final changed = (await api.conversations())!.firstWhere((item) => item.id == 'a1');
    expect((changed.unread, changed.assignee, changed.status), (0, 'سارة', 'assigned'));
    expect(changed.messages.where((message) => message.isNote && message.replyText.isNotEmpty), isNotEmpty);

    await api.updateConversation('a1', {'status': 'closed'});
    expect((await api.conversations())!.firstWhere((item) => item.id == 'a1').isClosed, isTrue);
    await api.updateConversation('a1', {'status': 'assigned'});

    // This workspace's WhatsApp has no access token: the server's own explanation must reach the person, still signed in.
    var expired = false;
    api.onExpired = () => expired = true;
    final bytes = await File('assets/icon.png').readAsBytes();
    await expectLater(api.sendFile('a1', type: 'image', name: 'icon.png', mimeType: 'image/png', bytes: bytes), throwsA(isA<ApiException>().having((error) => error.message, 'message', contains('Access Token'))));
    expect(expired, isFalse);
    expect(await api.approvedTemplates(), isA<List<Object>>());

    const token = 'local-test-device-token-0123456789';
    await api.registerDevice(token);
    await api.unregisterDevice(token);

    final old = api.session;
    await api.logout();
    expect(api.session, isNull);
    await expectLater(Api(session: old).me(), throwsA(isA<ApiException>().having((error) => error.status, 'status', 401)));
  });
}
