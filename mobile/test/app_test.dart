import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:linkly/api.dart';
import 'package:linkly/channels_screen.dart';
import 'package:linkly/chat_screen.dart';
import 'package:linkly/inbox_screen.dart';
import 'package:linkly/inbox_store.dart';
import 'package:linkly/leads_screen.dart' show money;
import 'package:linkly/menu.dart';
import 'package:linkly/models.dart';
import 'package:linkly/records.dart' show colorOf, phoneOf, textOf;
import 'package:linkly/reports.dart';
import 'package:linkly/sections.dart';
import 'package:linkly/push.dart';

http.Response json(Object body, {int status = 200, Map<String, String> headers = const {}}) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json', ...headers});

const user = {'name': 'سارة', 'email': 's@example.com', 'role': 'موظف دعم'};

Conversation conversation([Map<String, Object?> changes = const {}]) => Conversation.fromJson({'id': 'c1', 'customer': 'أحمد', 'phone': '966500000000', 'messages': <Object>[], ...changes});

void main() {
  group('signing in', () {
    test('keeps the session cookie and sends it with the next request', () async {
      final seen = <http.Request>[];
      String? stored;
      final api = Api(
        client: MockClient((request) async {
          seen.add(request);
          return json({'user': user}, headers: {'set-cookie': 'audiencew_session=u1.1.2.0.abc; Path=/; HttpOnly; Expires=Wed, 27 Jan 2027 10:00:00 GMT'});
        }),
        onSession: (value) async => stored = value,
      );
      expect(await api.login('s@example.com', 'secret'), isA<LoggedIn>());
      expect(jsonDecode(seen.first.body), {'email': 's@example.com', 'password': 'secret', 'remember': true});
      expect(stored, 'u1.1.2.0.abc');
      await api.me();
      expect(seen.last.headers['Cookie'], 'audiencew_session=u1.1.2.0.abc');
    });

    test('asks for the code when the account uses one', () async {
      final api = Api(client: MockClient((_) async => json({'twoFactorRequired': true, 'pendingToken': 'p'})));
      expect(await api.login('a', 'b'), isA<NeedsCode>().having((result) => result.pendingToken, 'token', 'p'));
      expect(api.session, isNull);
    });

    test('a wrong password shows the server\'s words and is not an ended session', () async {
      var expired = false;
      final api = Api(client: MockClient((_) async => json({'message': 'بيانات الدخول غير صحيحة'}, status: 401)))..onExpired = () => expired = true;
      await expectLater(api.login('a', 'b'), throwsA(isA<ApiException>().having((error) => error.message, 'message', 'بيانات الدخول غير صحيحة')));
      expect(expired, isFalse);
    });
  });

  group('401 while signed in', () {
    Future<bool> expiredAfterSend({required int meStatus}) async {
      var expired = false;
      final api = Api(session: 's', client: MockClient((request) async => request.url.path == '/api/auth/me' ? json({'user': null}, status: meStatus) : json({'error': 'x'}, status: 401)))
        ..onExpired = () => expired = true;
      await expectLater(api.sendText('c1', 'hi'), throwsA(isA<ApiException>()));
      return expired;
    }

    test('signs out when the session really ended', () async => expect(await expiredAfterSend(meStatus: 401), isTrue));
    test('stays signed in when only the linked channel lost its access', () async => expect(await expiredAfterSend(meStatus: 200), isFalse));
  });

  test('an unchanged inbox is not downloaded again', () async {
    final api = Api(
      session: 's',
      client: MockClient((request) async => request.headers['If-None-Match'] == '"v1"'
          ? http.Response('', 304)
          : json({'ok': true, 'data': [{'id': 'c1', 'customer': 'أحمد', 'messages': <Object>[]}]}, headers: {'etag': '"v1"'})),
    );
    expect((await api.conversations())!.single.customer, 'أحمد');
    expect(await api.conversations(), isNull);
  });

  testWidgets('a conversation stays unread when the server could not be told, even if the inbox is unchanged', (tester) async {
    await tester.runAsync(() async {
      final api = Api(session: 's', client: MockClient((request) async {
        if (request.method == 'PATCH') throw http.ClientException('offline');
        if (request.headers['If-None-Match'] == '"1"') return http.Response('', 304);
        return http.Response(jsonEncode({'data': [{'id': 'c', 'unread': 2}]}), 200, headers: {'etag': '"1"'});
      }));
      final inbox = InboxStore(api, User.fromJson({}));
      await inbox.refresh();
      await inbox.markRead(inbox.byId('c')!);
      await inbox.refresh();
      expect(inbox.byId('c')!.unread, 2);
      inbox.dispose();
    });
  });

  test('the session never goes to another site\'s files', () {
    final api = Api(session: 's', client: MockClient((_) async => json({})));
    expect(api.fileHeaders('/api/conversations/c1/messages/m1/attachment'), isNotEmpty);
    expect(api.fileHeaders('https://cdn.example.com/a.jpg'), isEmpty);
    expect(api.fileHeaders('//evil.example/a.jpg'), isEmpty);
  });

  test('a comment is answered as a comment only on the channels that have them', () {
    final comment = Message.fromJson({'id': 'm', 'direction': 'in', 'text': 'تعليق: كم السعر؟'});
    expect(conversation({'channel': 'instagram'}).isComment(comment), isTrue);
    expect(conversation({'channel': 'whatsapp'}).isComment(comment), isFalse);
  });

  test('filters and search', () {
    final me = User.fromJson(user);
    expect(InboxFilter.mine.matches(conversation({'assignee': 'سارة', 'status': 'assigned'}), me), isTrue);
    expect(InboxFilter.mine.matches(conversation({'assignee': 'سارة', 'status': 'closed'}), me), isFalse);
    expect(InboxFilter.unassigned.matches(conversation({'assignee': 'بدون موظف'}), me), isTrue);
    expect(matchesSearch(conversation(), 'احمد'), isTrue);
    expect(matchesSearch(conversation(), '5000'), isTrue);
    expect(matchesSearch(conversation(), 'خالد'), isFalse);
  });

  group('who is waiting', () {
    final now = DateTime.now();
    Map<String, Object> message(String direction, Duration ago, [String author = '', String delivery = 'sent']) =>
        {'id': '$direction$ago', 'direction': direction, 'text': '', 'author': author, 'deliveryStatus': delivery, 'createdAt': now.subtract(ago).toUtc().toIso8601String()};
    Conversation item(String id, List<Map<String, Object>> messages, [String status = 'assigned']) => Conversation.fromJson({'id': id, 'status': status, 'messages': messages});
    const hour = Duration(hours: 1);

    test('only an answer from the team ends the wait, as in the dashboard', () {
      final asked = message('in', hour * 3);
      expect(item('a', [message('in', hour * 5), asked]).waitedFor(now)!.inHours, 3);
      expect(item('a', [asked, message('note', hour)]).waitedFor(now), isNotNull);
      expect(item('a', [asked, message('out', hour, 'الرد الآلي')]).waitedFor(now), isNotNull);
      expect(item('a', [asked, message('out', hour, 'سارة', 'failed')]).waitedFor(now), isNotNull);
      expect(item('a', [asked, message('out', hour, 'سارة')]).waitedFor(now), isNull);
      expect(item('a', [asked], 'closed').waitedFor(now), isNull);
      expect(item('a', []).waitedFor(now), isNull);
    });

    test('urgent after two hours, high after fifteen minutes', () {
      Priority of(Duration ago) => item('a', [message('in', ago)]).priority(now);
      expect(of(const Duration(minutes: 14)), Priority.normal);
      expect(of(const Duration(minutes: 15)), Priority.high);
      expect(of(hour * 2), Priority.urgent);
      expect(Conversation.fromJson({'id': 'a', 'unread': 3}).priority(now), Priority.high);
    });

    test('each order of the list', () {
      Conversation at(String id, Duration ago, {bool answered = false}) =>
          Conversation.fromJson({'id': id, 'lastMessageAt': now.subtract(ago).toUtc().toIso8601String(), 'messages': [answered ? message('out', ago, 'سارة') : message('in', ago)]});
      final items = [at('b', hour * 5), at('a', hour), at('c', hour * 2, answered: true)];
      String order(InboxSort sort) => sort.apply(items, now).map((item) => item.id).join();
      expect(order(InboxSort.newest), 'acb');
      expect(order(InboxSort.oldest), 'bca');
      expect(order(InboxSort.waiting), 'bac');
      expect(order(InboxSort.priority), 'bac');
    });

    test('the badge', () {
      expect([const Duration(minutes: 42), hour, hour * 24, hour * 48, hour * 72, hour * 24 * 12].map(waitText), ['42 د', '1 س', 'يوم', 'يومان', '3 أيام', '12 يومًا']);
    });
  });

  group('a conversation longer than what the inbox brings', () {
    final now = DateTime.now();
    Map<String, Object> message(int number) => {'id': 'm$number', 'direction': number.isEven ? 'in' : 'out', 'createdAt': now.subtract(Duration(minutes: 200 - number)).toUtc().toIso8601String()};
    List<Map<String, Object>> messages(int from, int to) => [for (var number = from; number < to; number++) message(number)];
    final item = Conversation.fromJson({'id': 'a', 'messages': messages(70, 120)});

    test('the thread comes before the latest messages, with nothing twice', () {
      final whole = [for (var number = 0; number < 120; number++) 'm$number'];
      expect(item.withThread(messagesFrom(messages(0, 120))).map((message) => message.id), whole);
      expect(item.withThread(messagesFrom(messages(0, 100))).map((message) => message.id), whole);
      expect(item.withThread(const []).length, 50);
    });

    test('the reports count its older messages once', () {
      expect(activeIn([item], 7, now).single.messages.length, 50);
      expect(activeIn([item], 7, now, {'a': messagesFrom(messages(0, 120))}).single.messages.length, 120);
    });
  });

  test('messages sent together are drawn together', () {
    Message at(int minute, [String author = 'سارة', String type = '']) =>
        Message.fromJson({'id': '$minute', 'direction': 'out', 'author': author, 'createdAt': DateTime(2026, 7, 27, 15, minute).toIso8601String(), 'source': {'type': type}});
    expect(at(4).continues(at(0)), isTrue);
    expect(at(6).continues(at(0)), isFalse);
    expect(at(1, 'خالد').continues(at(0)), isFalse);
    expect(at(1, 'سارة', 'system_assignment').continues(at(0)), isFalse);
    expect(at(1).continues(null), isFalse);
  });

  test('the list masks private details in the last message', () {
    String preview(String text, [String direction = 'in']) => Conversation.fromJson({'id': 'a', 'lastMessage': text, 'lastMessageDirection': direction}).preview;
    expect(preview('هذا الرابط https://x.sa/a?b=1 تفضل', 'out'), 'أنت: هذا الرابط [رابط] تفضل');
    expect(preview('راسلني sara@example.com'), 'راسلني •••@example.com');
    expect(preview('رقمي 0501234567'), 'رقمي 05••••67');
    expect(preview('طلب 1234'), 'طلب 1234');
  });

  test('quick replies', () {
    final replies = [
      QuickReply.fromJson({'id': '1', 'shortcut': '/شحن', 'text': 'الشحن خلال يومين'}),
      QuickReply.fromJson({'id': '2', 'shortcut': '/hi', 'text': 'أهلًا بك'}),
    ];
    String found(String message) => matchingReplies(replies, message).map((reply) => reply.id).join();
    expect(found('/'), '12');
    expect(found('أهلًا /شح'), '1');
    expect(found('/بك'), '2');
    expect(found('https://x'), '');
    expect(found('/شحن '), '');
    expect(withReply('أهلًا /شح', replies[0]), 'أهلًا الشحن خلال يومين');
    expect(withReply('/h', replies[1]), 'أهلًا بك');
  });

  test('permissions and working days are written the way the dashboard writes them', () {
    expect(formatPermissions(parsePermissions('الكل')), 'الكل');
    expect(formatPermissions(parsePermissions('المحادثات + الوسوم')), 'المحادثات + الوسوم');
    expect(formatPermissions(parsePermissions('محادثات فقط')), 'المحادثات فقط');
    expect(formatPermissions(parsePermissions('المحادثات + شيء قديم')), 'المحادثات + شيء قديم');
    expect(formatDays(parseDays('الأحد - الخميس')), 'الأحد - الخميس');
    expect(formatDays(['السبت', 'الأحد']), 'الأحد، السبت');
    expect(parseDays(''), isEmpty);
  });

  test('every section in the menu has a page', () {
    const own = {'inbox', 'pipeline', 'reports', 'operations', 'analytics', 'bot', 'catalog', 'ai', 'settings', 'integrations', 'developers', 'branding'};
    for (final (_, sections) in sectionGroups) {
      for (final section in sections) {
        expect(own.contains(section.view) || recordSpecs.containsKey(section.view), isTrue, reason: section.view);
      }
    }
  });

  test('a channel shows as the package and its readiness say', () {
    User user(Object? channels, [List<String> preview = const []]) => User.fromJson({'access': {'views': <String>[], 'channels': channels, 'previewChannels': preview}});
    final all = user('*');
    expect(channelState('whatsapp', true, all), ChannelState.connected);
    expect(channelState('x', false, user(['whatsapp'])), ChannelState.locked);
    expect(channelState('website', false, user(['whatsapp'])), ChannelState.ready);
    expect(channelState('youtube', false, all), ChannelState.hidden);
    expect(channelState('sms', false, all), ChannelState.soon);
    expect(channelState('sms', true, all), ChannelState.connected);
    expect(channelState('linkedin', false, all), ChannelState.soon);
    expect(channelState('linkedin', false, user('*', ['linkedin'])), ChannelState.ready);
  });

  test('a phone number keeps its order; other values are left alone', () {
    expect(phoneOf('+966 50 000 0000'), '\u2066+966 50 000 0000\u2069');
    expect(phoneOf('متجر 24'), 'متجر 24');
    expect(phoneOf('7'), '7');
  });

  test('small texts of the sections', () {
    expect(money(1250000), '1,250,000');
    expect(money(999), '999');
    expect(money(1234.5), '1,234.5');
    expect(textOf(null), '');
    expect(colorOf('#178a82'), isNotNull);
    expect(colorOf('red'), isNull);
    expect(durationText(null), 'غير متاح');
    expect(durationText(0.4), 'أقل من دقيقة');
    expect(durationText(60), '1 س');
    expect(durationText(95), '1 س 35 د');
  });

  test('report figures count only the messages of the period', () {
    final now = DateTime(2026, 12, 28, 12);
    Map<String, Object?> said(String direction, DateTime at) => {'id': '$at', 'direction': direction, 'text': 'x', 'author': 'سارة', 'createdAt': at.toUtc().toIso8601String()};
    Conversation talk(String id, String status, List<Map<String, Object?>> messages, [Map<String, Object?> more = const {}]) =>
        Conversation.fromJson({'id': id, 'status': status, 'assignee': 'سارة', 'messages': messages, ...more});
    final items = [
      talk('fast', 'closed', [said('in', DateTime(2026, 12, 28, 9)), said('out', DateTime(2026, 12, 28, 9, 10)), said('in', DateTime(2026, 12, 28, 10))], {'rating': 4, 'ratingEmployee': 'سارة'}),
      talk('late', 'assigned', [said('in', DateTime(2026, 12, 22, 0, 0)), said('out', DateTime(2026, 12, 22, 0, 30))]),
      talk('old', 'assigned', [said('in', DateTime(2026, 12, 21, 23, 59))]),
      talk('waits', 'assigned', [said('in', DateTime(2026, 12, 28, 11))]),
      talk('left', 'assigned', [said('in', DateTime(2026, 11, 1))]),
    ];
    final report = Report(activeIn(items, 7, now));
    expect((report.total, report.closed, report.open, report.late, report.withinSla), (3, 1, 2, 1, 50));
    expect(report.firstReply, 20);
    expect(report.resolution, 60);
    expect(report.rating('سارة'), (4.0, 1));
    expect(Report(activeIn(items, 1, now)).total, 2);
    expect(Report(const []).withinSla, isNull);
    expect(waitingNow(items, now).map((row) => row.$1.id), ['old', 'waits']);
    expect(messagesToday(items, now), 4);
  });

  test('list times', () {
    final now = DateTime(2026, 12, 27, 0, 30);
    expect(listTime(DateTime(2026, 12, 27, 0, 5), now), '12:05 ص');
    expect(listTime(DateTime(2026, 12, 26, 23, 59), now), 'أمس');
    expect(listTime(DateTime(2026, 12, 21), now), 'قبل 6 أيام');
    expect(listTime(DateTime(2026, 12, 1), now), 'قبل 3 أسابيع');
    expect(listTime(DateTime(2026, 10, 20), now), 'قبل شهرين');
    expect(listTime(DateTime(2025, 4, 5), now), '5 أبريل');
    expect(dayTitle(DateTime(2026, 12, 26, 23, 59), now), 'أمس – 26 ديسمبر 2026');
    expect(listTime(null, now), '');
  });

  test('a customer\'s file name cannot leave its folder', () {
    expect(safeFileName('../../data/x.pdf'), isNot(contains('/')));
    expect(safeFileName('..'), 'attachment');
    expect(safeFileName('فاتورة 12.pdf'), 'فاتورة 12.pdf');
  });

  test('a notification opens its conversation', () {
    expect(conversationIdFromTag('conversation-t1-wa-9665'), 't1-wa-9665');
    expect(conversationIdFromTag('arrived-1'), isNull);
  });
}
