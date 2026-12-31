import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:linkly/api.dart';
import 'package:linkly/customers.dart';
import 'package:linkly/inbox_screen.dart';
import 'package:linkly/main.dart';
import 'package:linkly/push.dart';
import 'package:linkly/records.dart' show SectionFrame;
import 'package:linkly/voice_recorder.dart';
import 'package:material_ui/material_ui.dart';
import 'package:record/record.dart';

/// `flutter test --dart-define=SHOTS=folder` also saves a picture of every screen there.
const shots = String.fromEnvironment('SHOTS');

/// Writes a small file in place of a recording.
class FakeRecorder implements AudioRecorder {
  String? _path;
  @override
  Future<bool> hasPermission({bool request = true}) async => true;
  @override
  Future<void> start(RecordConfig config, {required String path}) async => File(_path = path).writeAsStringSync('SOUND');
  @override
  Future<String?> stop() async => _path;
  @override
  Future<void> dispose() async {}
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class NoPush extends Push {
  NoPush(super.api);
  void Function(String id)? open;
  @override
  Future<void> start(void Function(String conversationId) onOpen) async => open = onOpen;
  @override
  Future<void> register() async {}
  @override
  Future<void> unregister() async {}
}

String ago(int minutes) => DateTime.now().subtract(Duration(minutes: minutes)).toUtc().toIso8601String();

Map<String, Object?> message(String id, String direction, String text, int minutes, [Map<String, Object?> more = const {}]) =>
    {'id': id, 'direction': direction, 'text': text, 'createdAt': ago(minutes), ...more};

class FakeServer {
  final sent = <http.Request>[];
  String role = 'مالك الحساب';
  bool expiredSubscription = false;
  int sendStatus = 200;
  List<dynamic> stages = ['جديد', 'مهتم', 'فاز', 'خسر'];
  bool orderFails = false;

  /// The sections the server allows; null for an older server that does not say.
  List<String>? views;
  bool basicReports = false;
  bool clinic = false;
  bool offlineChanges = false;

  Map<String, Object?> summary = {'summary': null, 'available': false};
  bool aiFails = false;

  /// What the assistant answers.
  Map<String, Object?> suggestion = {'suggestion': 'رد مقترح'};

  /// The whole conversation, for one longer than what the inbox brings.
  List<Map<String, Object?>> thread = const [];
  Duration sendTime = Duration.zero;
  Duration listTime = Duration.zero;

  final aiSettings = <String, Object?>{
    'provider': 'openai', 'model': 'gpt-x', 'enabled': true, 'hasKey': true, 'prompt': 'كن لطيفًا', 'dailyLimit': 100, 'monthlyLimit': 1000, 'inputRate': 1.5, 'outputRate': null, 'tone': 'formal',
    'managedAvailable': true, 'managedReady': true, 'managedReplies': true, 'managedDailyLimit': 50, 'managedMonthlyLimit': 900,
  };
  final storeSettings = <String, Object?>{
    'orderNotifications': {for (final event in ['created', 'processing', 'shipped', 'delivered', 'cancelled']) event: {'enabled': event == 'shipped', 'template': ''}},
    'orderLookup': {'enabled': false, 'requirePhoneMatch': true, 'verifyWithLastDigits': true, 'askDigitsText': 'x', 'texts': <String, String>{}, 'notFoundText': 'x', 'askNumberText': 'x', 'intentTexts': <String, String>{}},
    'abandonedCart': {'enabled': true, 'delayMinutes': 60, 'maxReminders': 1, 'intervalHours': 24, 'minCartValue': 0, 'quietHours': {'enabled': true, 'start': '22:00', 'end': '08:00'}, 'discountCode': '', 'uniqueCoupon': {'enabled': false, 'percent': 10, 'validHours': 48}, 'templates': ['first', '', ''], 'skipIfOrderedDays': 7},
    'sallaMessages': {'enabled': true, 'template': '', 'statusNow': false}, 'dailyCap': 0, 'checkout': {'enabled': false, 'shippingMethodId': 0, 'paymentMethodId': 0, 'linkValidHours': 24},
  };

  late final List<Map<String, Object?>> rows = [
    {
      'id': 'c1', 'channel': 'whatsapp', 'customer': 'أحمد القحطاني', 'phone': '966500000001', 'initial': 'أ', 'lastMessage': 'وين وصل طلبي؟', 'lastMessageDirection': 'in',
      'lastMessageAt': ago(3), 'status': 'unassigned', 'assignee': 'بدون موظف', 'unread': 2, 'tags': ['عميل مميز'], 'pipelineStage': 'جديد',
      'messages': [
        message('m1', 'in', 'السلام عليكم، طلبت أمس وما وصلني رقم التتبع', 40),
        message('m2', 'out', 'وعليكم السلام أحمد، هذا رابط التتبع: https://linklysa.io/track', 35, {'deliveryStatus': 'read', 'author': 'سارة'}),
        message('m3', 'note', 'العميل يفضّل التواصل مساءً', 30, {'author': 'سارة'}),
        message('m3b', 'note', 'أعاد النظام فتح المحادثة بعد رسالة العميل', 28, {'source': {'type': 'system_assignment'}}),
        message('m4', 'in', 'تسجيل صوتي', 10, {'attachment': {'type': 'audio', 'url': '/a', 'name': 'v.ogg'}}),
        message('m5', 'in', 'وين وصل طلبي؟', 3, {'replyTo': {'text': 'هذا رابط التتبع'}}),
      ],
    },
    {
      'id': 'c5', 'channel': 'instagram', 'customer': 'ريم الشهري', 'initial': 'ر', 'lastMessage': 'عندكم توصيل اليوم؟', 'lastMessageDirection': 'in',
      'lastMessageAt': ago(47), 'status': 'assigned', 'assignee': 'سارة', 'isEscalated': true, 'messages': [message('r1', 'in', 'عندكم توصيل اليوم؟', 47)],
    },
    {
      'id': 'c2', 'channel': 'whatsapp', 'customer': 'نورة السبيعي', 'phone': '966500000002', 'initial': 'ن', 'lastMessage': 'من يومين إلى ثلاثة أيام عمل', 'lastMessageDirection': 'out',
      'lastMessageAt': ago(60 * 30), 'status': 'assigned', 'assignee': 'سارة', 'windowExpired': true, 'messages': [message('n1', 'in', 'كم مدة التوصيل؟', 60 * 31), message('n2', 'out', 'من يومين إلى ثلاثة أيام عمل', 60 * 30)],
    },
    {
      'id': 'c3', 'channel': 'instagram', 'customer': 'reem.style', 'initial': 'r', 'lastMessage': 'تعليق: كم السعر؟', 'lastMessageDirection': 'in',
      'lastMessageAt': ago(60 * 24 * 4), 'status': 'unassigned', 'assignee': '', 'messages': [message('i1', 'in', 'تعليق: كم السعر؟', 60 * 24 * 4)],
    },
    {
      'id': 'c4', 'channel': 'whatsapp', 'customer': 'خالد العتيبي', 'initial': 'خ', 'lastMessage': 'العفو', 'lastMessageDirection': 'out',
      'lastMessageAt': ago(60 * 24 * 9), 'status': 'closed', 'assignee': 'سارة', 'windowExpired': true, 'messages': [message('k1', 'out', 'العفو، بخدمتك', 60 * 24 * 9, {'deliveryStatus': 'failed'})],
    },
  ];

  Future<http.Response> handle(http.Request request) async {
    sent.add(request);
    if (request.url.path == '/api/conversations') await Future<void>.delayed(listTime);
    if (request.url.path.endsWith('/messages')) await Future<void>.delayed(sendTime);
    if (offlineChanges && request.method == 'PATCH') throw http.ClientException('offline');
    http.Response json(Object body, [int status = 200, Map<String, String> headers = const {}]) => http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: headers);
    final user = {'name': 'سارة', 'email': 'sara@example.com', 'role': role, 'subscriptionExpired': expiredSubscription};
    return switch ((request.method, request.url.path)) {
      ('POST', '/api/auth/login') => json({'user': user}, 200, {'set-cookie': 'audiencew_session=tok; Path=/'}),
      ('POST', '/api/auth/forgot-password') => json({'ok': true, 'message': 'إذا كان البريد مسجّلًا لدينا، أرسلنا الرابط.'}),
      ('GET', final path) when path.endsWith('/summary') => json({'ok': true, 'data': summary}),
      ('POST', final path) when path.endsWith('/summary') => aiFails ? json({'error': 'انتهى رصيد طلبات الذكاء لهذه الفترة.'}, 409) : json({'ok': true, 'data': {'summary': {'summary': 'العميل يسأل عن رقم تتبع طلبه.', 'topic': 'تتبع الطلب', 'sentiment': 'negative', 'stale': false}}}),
      ('POST', final path) when path.endsWith('/suggest-reply') => json({'ok': true, 'data': suggestion}),
      ('GET', '/api/auth/me') => json({'user': user, if (views != null) 'access': {'views': views, 'basicReports': basicReports, 'clinic': clinic}}),
      ('GET', '/api/tags') => json({'ok': true, 'data': [{'id': 't1', 'name': 'عميل مميز', 'color': '#178a82', 'description': 'يشتري كل شهر'}]}),
      ('GET', '/api/customers') => json({'ok': true, 'data': [{'id': 'c1', 'name': 'أحمد القحطاني', 'phone': '0500000001', 'channels': ['whatsapp'], 'tags': ['عميل مميز']}, {'id': 'ig-1', 'name': 'reem.style', 'phone': '178', 'channels': ['instagram'], 'tags': <String>[]}]}),
      ('GET', '/api/settings/branding') || ('PATCH', '/api/settings/branding') => json({'ok': true, 'data': {'name': 'متجر النخيل', 'logoDataUrl': '/assets/linkly-logo.png', 'color': '#178a82'}}),
      ('GET', '/api/ai/settings') => json({'ok': true, 'data': {'settings': aiSettings, 'dailyUsed': 4, 'monthlyUsed': 90, 'events': <Object>[], 'summary': {'total': 90, 'successRate': 97, 'handoff': 3, 'autoReply': 60, 'employee': 30, 'costUsd': 0.12}}}),
      ('GET', '/api/developer/keys') => json({'ok': true, 'data': [{'id': 'k1', 'name': 'نظام المخزون', 'keyPrefix': 'lk_12ab', 'createdAt': ago(9000), 'lastUsedAt': ''}]}),
      ('POST', '/api/developer/keys') => json({'ok': true, 'data': {'id': 'k2', 'rawKey': 'lk_shown_once'}}),
      ('GET', '/api/developer/webhooks') => json({'ok': true, 'data': [{'id': 'w1', 'url': 'https://example.com/hook', 'events': ['lead.created'], 'active': true}]}),
      ('GET', '/api/developer/crm-ai') => json({'ok': true, 'data': {'enabled': false, 'aiReady': true, 'platformLeads': false, 'inquiries': false}}),
      ('GET', '/api/developer/crm-employees') => json({'ok': true, 'data': {'mappings': [{'externalId': '77', 'employeeId': 'e1'}], 'employees': [{'id': 'e1', 'name': 'سارة', 'email': 's@example.com'}]}}),
      ('GET', '/api/settings/integration') when request.url.queryParameters.containsKey('channels') => json({'channels': {'whatsapp': {'status': 'connected', 'phoneNumber': '+966 50 000 0000'}, 'website': {'status': 'connected'}, 'telegram': {'status': 'pending'}}}),
      ('GET', '/api/settings/integration') => json({'status': const {'whatsapp', 'meta_leads'}.contains(request.url.queryParameters['channel']) ? 'connected' : 'pending', 'phoneNumber': '+966 50 000 0000', 'wabaName': 'متجر النخيل', 'accessToken': '********', 'leadAdsEnabled': 0, 'leadWelcomeTemplateName': ''}),
      ('PATCH', '/api/settings/integration') => json({'status': 'pending', 'connectionMessage': 'رمز البوت غير صحيح'}),
      ('GET', '/api/email/integration') => json({'status': 'not_connected'}),
      ('GET', '/api/whatsapp/display-name') => json({'ok': true, 'data': {'verifiedName': 'متجر النخيل', 'status': 'approved', 'requestedName': '', 'requestedStatus': 'none'}}),
      ('GET', '/api/meta/whatsapp-registration') => json({'ok': true, 'data': {'status': 'registered', 'message': ''}}),
      ('GET', '/api/whatsapp/business-verification') => json({'ok': true, 'data': {'state': 'not_verified', 'url': 'https://business.facebook.com/x'}}),
      ('GET', '/api/whatsapp/payment-status') => json({'hasIssue': false}),
      ('GET', '/api/tiktok-ads/connection') => json({'ok': true, 'data': {'configured': true, 'authorized': false, 'connected': false, 'advertisers': <Object>[], 'selectedId': ''}}),
      ('GET', '/api/meta-ads/settings') || ('PUT', '/api/meta-ads/settings') => json({'ok': true, 'data': {'settings': {'datasetId': '123', 'datasetName': '', 'adAccountId': '', 'hasToken': true, 'tokenKind': 'manual', 'tokenExpired': false, 'testEventCode': '', 'enabled': true, 'mapping': {'جديد': 'Lead', 'فاز': 'MyOwnEvent'}}, 'statuses': ['جديد', 'فاز'], 'events': <Object>[]}}),
      ('GET', '/api/tiktok-ads/settings') || ('GET', '/api/snap-ads/settings') => json({'error': 'لا تملك صلاحية الوصول'}, 403),
      ('GET', '/api/salla/claim') => json({'pending': null}),
      ('GET', final path) when path.startsWith('/api/store-integrations/') && path.endsWith('/connection') => json({'ok': true, 'data': {'available': true, 'connection': {'status': path.contains('salla') ? 'connected' : 'disconnected', 'merchantName': 'متجر النخيل'}}}),
      ('GET', '/api/store-integrations/salla/settings') || ('PUT', '/api/store-integrations/salla/settings') => json({'ok': true, 'data': {'warnings': ['order:shipped'], 'settings': storeSettings}}),
      ('POST', '/api/customers') => json({'error': 'أدخل رقم جوال سعودي صحيح'}, 400),
      ('GET', '/api/pipeline/stages') => json({'ok': true, 'data': {'stages': stages}}),
      ('PUT', '/api/pipeline/stages') => orderFails ? json({'error': 'تغيّرت المراحل. حدّث الصفحة وأعد الترتيب'}, 409) : json({'ok': true, 'data': {'stages': stages = (jsonDecode(request.body) as Map)['order'] as List}}),
      ('POST', '/api/pipeline/stages') => json({'ok': true, 'data': {'stages': stages = [...stages, (jsonDecode(request.body) as Map)['name']]}}),
      ('DELETE', '/api/pipeline/stages') => json({'ok': true, 'data': {'moved': 2, 'stages': stages = [for (final stage in stages) if (stage != (jsonDecode(request.body) as Map)['name']) stage]}}),
      ('POST', '/api/customers/import') => json({'ok': true, 'data': utf8.decode(request.bodyBytes).contains('preview')
          ? {'total': 5, 'valid': 3, 'duplicates': 1, 'invalidCount': 1, 'statuses': [{'value': 'عميل جاد', 'count': 2, 'stage': 'مهتم'}, {'value': '', 'count': 1, 'stage': 'جديد'}], 'stages': stages}
          : {'created': 2, 'existing': 1, 'failed': 0}}),
      ('GET', '/api/catalog/products') => json({'ok': true, 'data': [
        {'id': 'p1', 'name': 'قهوة', 'nameEn': 'Coffee', 'price': 30, 'currency': 'SAR', 'category': 'مشروبات', 'sku': 'C-1', 'stock': -1, 'imageUrl': 'https://example.com/c.jpg', 'productUrl': '', 'description': 'حبوب مختصة', 'active': true, 'source': 'feed'},
      ]}),
      ('PATCH', '/api/catalog/products/p1') => json({'ok': true, 'data': {'id': 'p1'}}),
      ('POST', '/api/catalog/products') => json({'ok': true, 'data': {'id': 'p2'}}),
      ('GET', '/api/catalog/branches') => json({'ok': true, 'data': [{'id': 'b1', 'name': 'فرع العليا'}, {'id': 'b2', 'name': 'فرع النرجس'}]}),
      ('GET', '/api/catalog/products/p1/branches') => json({'ok': true, 'data': [{'id': 'b1', 'name': 'فرع العليا', 'available': true, 'stock': 4}, {'id': 'b2', 'name': 'فرع النرجس', 'available': false, 'stock': -1}]}),
      ('PUT', '/api/catalog/products/p2/branches') => json({'error': 'تعذر الحفظ'}, 500),
      ('GET', '/api/catalog/categories') => json({'ok': true, 'data': ['حلويات', 'مشروبات']}),
      ('GET', '/api/catalog/options') => json({'ok': true, 'data': [{'id': 'g1', 'name': 'الحجم', 'nameEn': '', 'required': true, 'multiple': false, 'maxChoices': 1, 'options': [{'id': 'o1', 'name': 'صغير', 'nameEn': '', 'priceDelta': 0}, {'id': 'o2', 'name': 'كبير', 'nameEn': '', 'priceDelta': 5}]}]}),
      ('GET', '/api/catalog/menu-image') => json({'ok': true, 'data': {'imageUrl': 'https://example.com/m.jpg', 'business': 'cafe'}}),
      ('GET', '/api/employees') => json({'ok': true, 'data': [
        {'id': 'e0', 'name': 'المالك', 'email': 'o@example.com', 'role': 'مالك الحساب', 'status': 'متصل', 'permissions': 'الكل', 'hasAccount': true},
        {'id': 'e1', 'name': 'سارة', 'email': 'sara@example.com', 'role': 'موظف دعم', 'status': 'مشغول', 'permissions': 'المحادثات + الوسوم', 'hasAccount': true},
      ]}),
      ('GET', '/api/crm/leads/c1') => json({'ok': true, 'data': {'customer': {'name': 'أحمد القحطاني', 'phone': '0500000001', 'email': ''}, 'assignee': 'بدون موظف', 'project': 'مشروع النخيل', 'source': 'سناب شات', 'answers': [{'question': 'الميزانية', 'answer': 'نصف مليون'}], 'tags': ['عميل مميز'], 'timeline': [{'id': 'x', 'kind': 'stage', 'from': 'مهتم', 'to': 'جديد', 'at': ago(50), 'actor': 'سارة', 'text': ''}]}}),
      ('GET', '/api/conversations/version') => json({'version': 'v'}),
      ('GET', '/api/conversations') => json({'ok': true, 'data': rows}),
      ('GET', final path) when path.endsWith('/messages') => json({'ok': true, 'data': thread}),
      ('GET', '/api/conversations/activity') => json({'ok': true, 'data': <String, Object>{}}),
      ('GET', '/api/quick-replies') => json({'ok': true, 'data': [{'id': 'q1', 'shortcut': '/شحن', 'text': 'يوصلك الطلب خلال يومين'}, {'id': 'q2', 'shortcut': '/شكرا', 'text': 'شكرًا لتواصلك معنا'}]}),
      ('POST', '/api/conversations') => json({'ok': true, 'data': {'id': 'c2'}}),
      ('POST', final path) when path.endsWith('/messages') => sendStatus == 200 ? json({'ok': true, 'data': <String, Object>{}}) : json({'error': 'تعذر الإرسال الآن'}, sendStatus),
      ('DELETE', '/api/employees/e1') => json({'ok': true, 'data': {'removed': true, 'reassigned': 3}}),
      ('GET', '/api/account/two-factor') => json({'ok': true, 'enabled': false}),
      ('PATCH', '/api/account/two-factor') => json({'ok': true, 'enabled': true}),
      ('POST', '/api/account/password') => (jsonDecode(request.body) as Map)['currentPassword'] == 'old-Password1' ? json({'ok': true}, 200, {'set-cookie': 'audiencew_session=fresh; Path=/'}) : json({'error': 'كلمة السر الحالية غير صحيحة'}, 400),
      ('GET', '/api/auth/my-workspaces') => json({'ok': true, 'data': [{'tenantId': 't1', 'companyName': 'متجر النخيل', 'active': true}, {'tenantId': 't2', 'companyName': 'مطعم الواحة', 'active': false}]}),
      ('GET', '/api/support/tickets') => json({'ok': true, 'data': [{'id': 's1', 'ticketNumber': 'SUP-1', 'subject': 'القالب مرفوض', 'category': 'whatsapp', 'priority': 'high', 'status': 'waiting_customer', 'updatedAt': ago(60)}]}),
      ('GET', '/api/support/tickets/s1') => json({'ok': true, 'data': {'id': 's1', 'ticketNumber': 'SUP-1', 'subject': 'القالب مرفوض', 'category': 'whatsapp', 'priority': 'high', 'status': 'resolved', 'messages': [{'senderType': 'agent', 'senderName': 'فهد', 'text': 'غيّر أول كلمة في القالب', 'createdAt': ago(50)}]}}),
      ('GET', '/api/campaigns') => json({'ok': true, 'data': [
        {'id': 'k1', 'name': 'عرض الشتاء', 'status': 'الحملة أنجزت', 'sent': 90, 'total': 100, 'stats': {'delivered': 80, 'read': 60, 'replied': 5, 'failed': 10}},
        {'id': 'k2', 'name': 'تذكير الجمعة', 'status': 'مجدولة', 'sent': 0, 'total': 40},
      ]}),
      ('GET', '/api/campaigns/k1/report') => json({'ok': true, 'data': {'recipients': [{'phone': '966500000001', 'name': 'أحمد', 'status': 'تم الإرسال', 'readAt': ago(5)}, {'phone': '966500000002', 'name': '', 'status': 'فشل الإرسال', 'error': 'مشكلة في الدفع'}]}}),
      ('GET', '/api/campaigns/k1/resend') => json({'ok': true, 'data': {'reasons': [{'key': 'payment_issue', 'count': 8}, {'key': 'unregistered', 'count': 2}], 'balance': 5000}}),
      ('POST', '/api/campaigns/k1/resend') => json({'ok': true, 'data': {'queued': 8}}),
      ('POST', '/api/campaigns/preview-recipients') => json({'ok': true, 'data': {'count': 3, 'unreachableCount': 1}}),
      ('POST', '/api/campaigns') => json({'ok': true, 'data': {'id': 'k3'}}),
      ('GET', '/api/templates') => json({'ok': true, 'data': [{'name': 'welcome', 'message': 'أهلًا', 'status': 'معتمد', 'category': 'MARKETING'}, {'name': 'waiting', 'message': 'x', 'status': 'قيد المراجعة'}]}),
      ('GET', '/api/catalog/orders') => json({'ok': true, 'data': [{'id': 'o1', 'customerName': 'أحمد القحطاني', 'productName': 'قهوة', 'quantity': 2, 'total': 60, 'currency': 'SAR', 'status': 'paid', 'createdAt': ago(20)}]}),
      ('PUT', '/api/catalog/orders/o1/tracking') => json({'ok': true, 'data': {'tracking': <String, Object>{}, 'notified': true}}),
      ('GET', '/api/catalog/daily-report') => json({'ok': true, 'data': {'currency': 'SAR', 'orderCount': 4, 'sales': 1250, 'paid': 900, 'followUp': {'count': 1, 'total': 350}, 'average': 312.5, 'products': [{'name': 'قهوة', 'quantity': 6, 'total': 180}]}}),
      ('GET', '/api/catalog/shifts') => json({'ok': true, 'data': {'open': null, 'live': null, 'recent': <Object>[]}}),
      ('GET', '/api/car-orders') => json({'error': 'لا تملك صلاحية الوصول'}, 403),
      ('GET', '/api/crm/visits') => json({'ok': true, 'data': {'visits': [{'id': 'v1', 'customerName': 'نورة', 'customerPhone': '0500000002', 'date': '2027-01-05', 'time': '16:00', 'status': 'محجوز'}]}}),
      ('GET', '/api/clinic/appointments') => json({'ok': true, 'data': {'date': 'x', 'doctors': [{'id': 'd|1', 'name': 'د. هند', 'specialty': 'أسنان', 'branchName': '', 'away': false, 'slots': ['10:00', '10:30'], 'free': ['10:30']}], 'appointments': [{'id': 'p1', 'doctorId': 'd|1', 'time': '10:00', 'customerName': 'نورة', 'customerPhone': '0500000002', 'status': 'محجوز'}]}}),
      _ => json({'ok': true, 'data': <Object>[]}),
    };
  }

  Map<String, dynamic> lastBody(String method, String path) => jsonDecode(sent.lastWhere((request) => request.method == method && request.url.path == path).body) as Map<String, dynamic>;
}

void main() {
  setUpAll(() async {
    final loader = FontLoader('Thmanyah Sans');
    for (final name in ['Regular', 'Medium', 'Bold', 'Black']) {
      loader.addFont(rootBundle.load('assets/fonts/thmanyahsans-$name.otf'));
    }
    await loader.load();
    await (FontLoader('MaterialIcons')..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
  });

  Future<NoPush> start(WidgetTester tester, FakeServer server, {String? session = 'tok', double textScale = 1}) async {
    tester.view.physicalSize = const Size(1080, 1920);
    tester.view.devicePixelRatio = 3;
    tester.platformDispatcher.textScaleFactorTestValue = textScale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final api = Api(client: MockClient(server.handle), session: session);
    final push = NoPush(api);
    await tester.runAsync(() async {
      await tester.pumpWidget(LinklyApp(api: api, push: push));
      await Future<void>.delayed(const Duration(milliseconds: 400));
    });
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    return push;
  }

  /// Lets the fake server answer (the inbox is read on another isolate), then draws the result.
  Future<void> settle(WidgetTester tester) async {
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 400)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
  }

  Future<void> shot(WidgetTester tester, String name) async {
    if (shots.isEmpty) return;
    await tester.runAsync(() async {
      for (final element in find.byType(Image).evaluate()) {
        await precacheImage((element.widget as Image).image, element, onError: (_, _) {});
      }
      await precacheImage(const ExactAssetImage('assets/chat-background.png', scale: 3), tester.element(find.byType(LinklyApp)));
    });
    await tester.pump();
    await expectLater(find.byType(LinklyApp), matchesGoldenFile(Uri.file('${Directory(shots).absolute.path}/$name.png')));
  }

  /// Ends the inbox's timer before the test does.
  Future<void> stop(WidgetTester tester) => tester.pumpWidget(const SizedBox());

  testWidgets('signs in and shows the inbox', (tester) async {
    final server = FakeServer();
    await start(tester, server, session: null);
    await shot(tester, '1-login');
    await tester.tap(find.text('دخول'));
    await tester.pump();
    expect(find.text('اكتب البريد الإلكتروني وكلمة السر.'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, 'sara@example.com');
    await tester.enterText(find.byType(TextField).last, 'secret');
    await tester.pumpAndSettle();
    // On the dark screen a label that sits on the field's edge is unreadable.
    expect(tester.getTopLeft(find.text('البريد الإلكتروني')).dy, greaterThan(tester.getTopLeft(find.byType(TextField).first).dy));
    await shot(tester, '1-typed');
    await tester.tap(find.text('دخول'));
    await settle(tester);
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    await shot(tester, '2-inbox');
    // Newest first, as on the dashboard; the order can be changed.
    double top(String name) => tester.getTopLeft(find.text(name)).dy;
    expect(top('أحمد القحطاني'), lessThan(top('ريم الشهري')));
    await tester.tap(find.byTooltip('ترتيب المحادثات'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('الأطول انتظارًا'));
    await tester.pumpAndSettle();
    expect(top('ريم الشهري'), lessThan(top('أحمد القحطاني')));
    await tester.enterText(find.byType(TextField), 'لا أحد بهذا الاسم');
    await tester.pump();
    await tester.pump();
    await shot(tester, '7-no-results');
    await tester.tap(find.text('إعادة تعيين الفلاتر'));
    await tester.pump();
    expect(find.text('ريم الشهري'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'احمد');
    await tester.pump();
    await tester.pump();
    expect(find.text('ريم الشهري'), findsNothing);
    await tester.tap(find.byTooltip('مسح البحث'));
    await tester.pump();
    await tester.tap(find.text('تصعيد'));
    await tester.pump();
    expect(find.text('ريم الشهري'), findsOneWidget);
    expect(find.text('أحمد القحطاني'), findsNothing);
    await tester.drag(find.text('غير مقروء'), const Offset(400, 0));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('عرض بقية الحالات'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('مغلقة'));
    await tester.pumpAndSettle();
    expect(find.text('أحمد القحطاني'), findsNothing);
    expect(find.text('خالد العتيبي'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a new conversation is opened by phone number', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('محادثة جديدة'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('فتح المحادثة'));
    await tester.pump();
    expect(find.text('اكتب رقم الجوال.'), findsOneWidget);
    await shot(tester, '11-new');
    await tester.enterText(find.widgetWithText(TextField, 'رقم الجوال'), '966500000002');
    await tester.tap(find.text('فتح المحادثة'));
    await settle(tester);
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations'), {'phone': '966500000002', 'name': ''});
    expect(find.text('كم مدة التوصيل؟'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('the customer file shows who the customer is', (tester) async {
    await start(tester, FakeServer());
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.text('ملف العميل'));
    await tester.pumpAndSettle();
    expect(find.text('966500000001'), findsOneWidget);
    expect(find.text('عميل مميز'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    await shot(tester, '10-customer');
    await stop(tester);
  });

  testWidgets('an employee changes the stage in the customer file and writes a note about it', (tester) async {
    // Conversations only: the leads section is not theirs.
    final server = FakeServer()
      ..role = 'موظف مبيعات'
      ..views = ['inbox'];
    server.rows.first.addAll({'assignee': 'سارة', 'status': 'assigned'});
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.text('ملف العميل'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تغيير'));
    await settle(tester);
    await shot(tester, '19-stages');
    await tester.tap(find.widgetWithText(ListTile, 'مهتم'));
    await settle(tester);
    expect(server.lastBody('PUT', '/api/conversations/c1/lead-status'), {'status': 'مهتم'});
    await tester.enterText(find.byType(TextField), 'يبي يتواصل بعد الراتب');
    await tester.pump();
    await tester.pump();
    // Going back does not throw the note away without asking.
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.text('إلغاء'));
    await tester.pumpAndSettle();
    expect(find.text('يبي يتواصل بعد الراتب'), findsOneWidget);
    await shot(tester, '20-stage-note');
    await tester.tap(find.text('حفظ الملاحظة'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/crm/leads/c1/note'), {'text': 'يبي يتواصل بعد الراتب'});
    expect(find.text('حفظ الملاحظة'), findsNothing);
    await stop(tester);
  });

  testWidgets('opens a conversation, marks it read, and sends a reply', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/conversations/c1'), {'unread': 0});
    await shot(tester, '3-chat');
    await tester.enterText(find.byType(TextField), 'طلبك في الطريق');
    await tester.pump();
    await tester.tap(find.byTooltip('إرسال'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c1/messages'), {'direction': 'out', 'text': 'طلبك في الطريق'});
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, isEmpty);
    await stop(tester);
  });

  testWidgets('a long conversation shows the messages older than the inbox brings', (tester) async {
    final server = FakeServer();
    server.thread = [for (var number = 0; number < 60; number++) message('t$number', 'in', number == 0 ? 'أول رسالة' : 'رسالة رقم $number', 600 - number)];
    server.rows[0]['messages'] = server.thread.sublist(10);
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(find.text('رسالة رقم 59'), findsOneWidget);
    expect(server.sent.where((request) => request.method == 'GET' && request.url.path == '/api/conversations/c1/messages'), hasLength(1));
    final list = find.byType(Scrollable).evaluate().map((element) => (element as StatefulElement).state as ScrollableState).firstWhere((state) => state.position.axisDirection == AxisDirection.up);
    for (var step = 0; step < 40 && find.text('أول رسالة').evaluate().isEmpty; step++) {
      list.position.jumpTo(list.position.maxScrollExtent);
      await tester.pump();
    }
    expect(find.text('أول رسالة'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a forgotten password: the link is asked for by email, and back returns to signing in', (tester) async {
    final server = FakeServer();
    await start(tester, server, session: null);
    await tester.tap(find.text('نسيت كلمة السر؟'));
    await tester.pump();
    expect(find.byType(TextField), findsOneWidget);
    await tester.tap(find.text('إرسال الرابط'));
    await tester.pump();
    expect(find.text('اكتب البريد الإلكتروني.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), ' sara@example.com ');
    await tester.pump();
    await shot(tester, '1-forgot');
    await tester.tap(find.text('إرسال الرابط'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/auth/forgot-password'), {'email': 'sara@example.com'});
    expect(find.text('إذا كان البريد مسجّلًا لدينا، أرسلنا الرابط.'), findsOneWidget);
    expect(find.text('إرسال الرابط'), findsNothing);
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.text('دخول'), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(2));
  });

  testWidgets('an emoji goes where the cursor is, and back closes the panel only', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.byTooltip('إيموجي'));
    await tester.pump();
    await tester.tap(find.text('😀'));
    final field = tester.widget<TextField>(find.byType(TextField)).controller!;
    expect(field.text, '😀');
    field.value = const TextEditingValue(text: 'أهلا بك', selection: TextSelection(baseOffset: 4, extentOffset: 5));
    await tester.tap(find.text('😃'));
    await tester.tap(find.text('😄'));
    expect(field.text, 'أهلا😃😄بك');
    await tester.pump();
    await shot(tester, '9-emoji');
    await tester.tap(find.byTooltip('المستخدمة مؤخرًا'));
    await tester.pump();
    expect(tester.getTopRight(find.text('😄')).dx, greaterThan(tester.getTopRight(find.text('😃')).dx));
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('😃'), findsNothing);
    expect(find.byTooltip('إرسال'), findsOneWidget);
    await tester.tap(find.byTooltip('إرسال'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c1/messages')['text'], 'أهلا😃😄بك');
    await stop(tester);
  });

  testWidgets('a conversation is summarized only when asked, and a refusal says why', (tester) async {
    final server = FakeServer()..summary = {'summary': null, 'available': true}..aiFails = true;
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    bool asked(http.Request request) => request.method == 'POST' && request.url.path == '/api/conversations/c1/summary';
    expect(server.sent.where(asked), isEmpty);
    await tester.tap(find.text('لخّص المحادثة'));
    await settle(tester);
    expect(find.text('انتهى رصيد طلبات الذكاء لهذه الفترة.'), findsOneWidget);
    server.aiFails = false;
    await tester.tap(find.text('لخّص المحادثة'));
    await settle(tester);
    expect(find.text('انتهى رصيد طلبات الذكاء لهذه الفترة.'), findsNothing);
    expect(find.text('العميل يسأل عن رقم تتبع طلبه.'), findsOneWidget);
    expect(find.text('منزعج'), findsOneWidget);
    await shot(tester, '9-summary');
    // Room for typing.
    tester.view.viewInsets = const FakeViewPadding(bottom: 900);
    await tester.pumpAndSettle();
    expect(find.text('ملخص المحادثة'), findsNothing);
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    await tester.tap(find.text('ملخص المحادثة'));
    await tester.pump();
    expect(find.text('العميل يسأل عن رقم تتبع طلبه.'), findsNothing);
    await stop(tester);
  });

  testWidgets('a saved summary opens folded, and is rewritten only after newer messages', (tester) async {
    final server = FakeServer()..summary = {'summary': {'summary': 'ملخص قديم', 'topic': 'توصيل', 'sentiment': 'neutral', 'stale': true}, 'available': true};
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(find.text('ملخص قديم'), findsNothing);
    await tester.tap(find.text('ملخص المحادثة'));
    await tester.pump();
    expect(find.text('ملخص قديم'), findsOneWidget);
    await tester.tap(find.text('تحديث: وصلت رسائل جديدة'));
    await settle(tester);
    expect(find.text('العميل يسأل عن رقم تتبع طلبه.'), findsOneWidget);
    expect(find.text('تحديث: وصلت رسائل جديدة'), findsNothing);
    await stop(tester);
  });

  testWidgets('the assistant writes in the field, never to the customer, and says why it cannot', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.text('مساعد الذكاء'));
    await tester.pumpAndSettle();
    expect(find.text('ترجمة المسودة للإنجليزية'), findsNothing);
    await tester.tap(find.text('اقتراح رد'));
    await settle(tester);
    final field = tester.widget<TextField>(find.byType(TextField)).controller!;
    expect(field.text, 'رد مقترح');
    expect(server.sent.where((request) => request.method == 'POST' && request.url.path.endsWith('/messages')), isEmpty);
    server.suggestion = {'suggestion': null, 'reason': 'disabled'};
    await tester.tap(find.text('مساعد الذكاء'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ترجمة المسودة للإنجليزية'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c1/suggest-reply'), {'operation': 'translate', 'language': 'en', 'draft': 'رد مقترح'});
    expect(find.text('المساعد معطّل. يفعّله مالك الحساب من إعدادات الذكاء.'), findsOneWidget);
    expect(field.text, 'رد مقترح');
    await stop(tester);
  });

  testWidgets('a voice message is written out, and a sent message is deleted after asking', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.longPress(find.text('تسجيل صوتي'));
    await tester.pumpAndSettle();
    expect(find.text('حذف من لنكلي'), findsNothing);
    await tester.tap(find.text('تفريغ الصوت إلى نص'));
    await settle(tester);
    expect(server.sent.where((request) => request.url.path == '/api/conversations/c1/messages/m4/transcribe'), hasLength(1));
    await tester.drag(find.text('وين وصل طلبي؟'), const Offset(0, 300));
    await tester.pumpAndSettle();
    await tester.longPress(find.text('قُرئت').evaluate().isEmpty ? find.byIcon(Icons.done_all) : find.text('قُرئت'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('حذف من لنكلي'));
    await tester.pumpAndSettle();
    expect(server.sent.where((request) => request.method == 'DELETE'), isEmpty);
    await tester.tap(find.text('حذف'));
    await settle(tester);
    expect(server.sent.lastWhere((request) => request.method == 'DELETE').url.path, '/api/conversations/c1/messages/m2');
    await stop(tester);
  });

  testWidgets('tags are changed and the conversation deleted from the customer file', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.text('ملف العميل'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تعديل الوسوم'));
    await settle(tester);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pump();
    await tester.tap(find.text('حفظ الوسوم'));
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'PATCH').map((request) => request.body), contains('{"tags":[]}'));
    await tester.tap(find.text('حذف المحادثة'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('حذف المحادثة').last);
    await settle(tester);
    expect(server.sent.lastWhere((request) => request.method == 'DELETE').url.path, '/api/conversations/c1');
    expect(find.text('المحادثات'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('what was typed is kept as a draft, and a private note comes back as a note', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.text('كتابة ملاحظة خاصة'));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'عميل صعب');
    await tester.pump();
    await tester.tap(find.byTooltip('رجوع'));
    await tester.pumpAndSettle();
    expect(find.text('مسودة: عميل صعب'), findsOneWidget);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(find.text('عميل صعب'), findsOneWidget);
    await tester.tap(find.byTooltip('حفظ الملاحظة'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c1/messages')['direction'], 'note');
    await tester.tap(find.byTooltip('رجوع'));
    await tester.pumpAndSettle();
    expect(find.textContaining('مسودة:'), findsNothing);
    await stop(tester);
  });

  testWidgets('a voice message is recorded and sent; a failed send keeps the recording', (tester) async {
    final server = FakeServer()..sendStatus = 500;
    newRecorder = FakeRecorder.new;
    addTearDown(() => newRecorder = AudioRecorder.new);
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('plugins.flutter.io/path_provider'), (_) async => Directory.systemTemp.path);
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.tap(find.byTooltip('تسجيل رسالة صوتية'));
    for (var i = 0; i < 5; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.textContaining('يسجّل الآن'), findsOneWidget);
    Future<void> send(String label) async {
      await tester.tap(find.text(label));
      for (var i = 0; i < 5; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    await send('إرسال');
    server.sendStatus = 200;
    await send('إعادة الإرسال');
    await tester.pumpAndSettle();
    expect(find.byType(VoiceSheet), findsNothing);
    final sent = server.sent.where((request) => request.method == 'POST' && request.url.path == '/api/conversations/c1/messages').toList();
    expect(sent, hasLength(2));
    expect(utf8.decode(sent.last.bodyBytes, allowMalformed: true), allOf(contains('"type":"audio"'), contains('audio/mp4'), contains('SOUND')));
    await stop(tester);
  });

  testWidgets('the list is narrowed by tag, and a long press marks a conversation unread', (tester) async {
    final server = FakeServer();
    server.rows.first['unread'] = 0;
    await start(tester, server);
    final before = find.byType(ConversationCard).evaluate().length;
    expect(before, greaterThan(1));
    await tester.tap(find.text('تصفية'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String?>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('عميل مميز').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('عرض المحادثات'));
    await tester.pumpAndSettle();
    expect(find.byType(ConversationCard), findsOneWidget);
    expect(find.text('تصفية (1)'), findsOneWidget);
    await tester.longPress(find.text('أحمد القحطاني'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تعليم كغير مقروءة'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/conversations/c1'), {'unread': 1});
    await stop(tester);
  });

  testWidgets('no summary is offered where the server says it is not available', (tester) async {
    await start(tester, FakeServer());
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(find.text('لخّص المحادثة'), findsNothing);
    await stop(tester);
  });

  testWidgets('a quick reply is chosen after "/"', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.enterText(find.byType(TextField), 'أهلًا /ش');
    await tester.pump();
    await tester.pump();
    await shot(tester, '12-quick');
    await tester.tap(find.text('/شحن'));
    await settle(tester);
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'أهلًا يوصلك الطلب خلال يومين');
    expect(find.text('/شكرا'), findsNothing);
    expect(server.sent.last.url.path, '/api/quick-replies/q1/use');
    await stop(tester);
  });

  const everything = ['inbox', 'operations', 'contacts', 'tags', 'pipeline', 'reports', 'analytics', 'employees', 'quickReplies', 'settings', 'integrations', 'developers', 'branding', 'ai'];
  Future<void> openSection(WidgetTester tester, String label) async {
    await tester.tap(find.byTooltip('فتح القائمة'));
    await settle(tester);
    await tester.scrollUntilVisible(find.widgetWithText(ListTile, label), 80, scrollable: find.descendant(of: find.byType(Drawer), matching: find.byType(Scrollable)));
    await tester.ensureVisible(find.widgetWithText(ListTile, label));
    await tester.pump();
    await tester.tap(find.widgetWithText(ListTile, label));
    await settle(tester);
  }

  testWidgets('the menu has only the sections the person may open', (tester) async {
    final server = FakeServer()
      ..role = 'موظف دعم'
      ..views = ['inbox', 'tags'];
    await start(tester, server);
    await tester.tap(find.byTooltip('فتح القائمة'));
    await settle(tester);
    await shot(tester, '12-drawer');
    final names = tester.widgetList<ListTile>(find.descendant(of: find.byType(Drawer), matching: find.byType(ListTile))).map((tile) => (tile.title! as Text).data);
    expect(names, ['المحادثات', 'الوسوم', 'حسابي والدعم']);
    await stop(tester);
  });

  testWidgets('an older server that names no sections leaves the conversations alone', (tester) async {
    await start(tester, FakeServer());
    expect(find.byTooltip('فتح القائمة'), findsNothing);
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('someone without the conversations starts at their own section and can sign out', (tester) async {
    await start(tester, FakeServer()..views = ['contacts']);
    expect(find.text('reem.style'), findsOneWidget);
    expect(find.byTooltip('فتح المحادثة'), findsNothing);
    await tester.tap(find.byTooltip('فتح القائمة'));
    await settle(tester);
    await tester.tap(find.text('حسابي والدعم'));
    await settle(tester);
    await tester.scrollUntilVisible(find.text('تسجيل الخروج'), 100, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('تسجيل الخروج'));
    await settle(tester);
    await tester.tap(find.widgetWithText(FilledButton, 'تسجيل الخروج'));
    await settle(tester);
    expect(find.text('reem.style'), findsNothing);
    expect(find.text('حسابي والدعم'), findsNothing);
    await stop(tester);
  });

  Future<void> choose(WidgetTester tester, String label, String option) async {
    final field = find.ancestor(of: find.text(label), matching: find.byType(DropdownButtonFormField<String>)).first;
    await tester.ensureVisible(field);
    await tester.pump();
    await tester.tap(field);
    await settle(tester);
    await tester.tap(find.text(option).last);
    await settle(tester);
  }

  Future<void> write(WidgetTester tester, String label, String text) async {
    final field = find.widgetWithText(TextFormField, label).first;
    await tester.ensureVisible(field);
    await tester.enterText(field, text);
    await tester.pump();
  }

  /// An action behind a card's own menu.
  Future<void> pressIn(WidgetTester tester, String label, {int card = 0}) async {
    await tester.tap(find.byTooltip('خيارات').at(card));
    await settle(tester);
    await tester.tap(find.text(label).last);
    await settle(tester);
  }

  Future<void> press(WidgetTester tester, Finder target) async {
    await tester.ensureVisible(target);
    await tester.pump();
    await tester.tap(target);
    await settle(tester);
  }

  testWidgets('my account: the new password keeps this device signed in, and a wrong one keeps the form', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await tester.tap(find.text('حسابي'));
    await settle(tester);
    await shot(tester, '60-account');
    await press(tester, find.text('تغيير كلمة السر'));
    await write(tester, 'كلمة السر الحالية', 'wrong');
    await write(tester, 'كلمة السر الجديدة', 'new-Password2');
    await write(tester, 'كلمة السر الجديدة مرة أخرى', 'new-Password3');
    await press(tester, find.text('حفظ'));
    expect(find.text('كلمتا السر الجديدتان غير متطابقتين.'), findsOneWidget);
    expect(server.sent.where((request) => request.url.path == '/api/account/password'), isEmpty);
    await write(tester, 'كلمة السر الجديدة مرة أخرى', 'new-Password2');
    await press(tester, find.text('حفظ'));
    expect(find.text('كلمة السر الحالية غير صحيحة'), findsOneWidget);
    await write(tester, 'كلمة السر الحالية', 'old-Password1');
    await press(tester, find.text('حفظ'));
    expect(find.text('التحقق بخطوتين'), findsOneWidget);
    await tester.tap(find.byType(Switch));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/account/two-factor'), {'enabled': true});
    expect(server.sent.last.headers['cookie'], contains('fresh'));
    await stop(tester);
  });

  testWidgets('my account: moving to another company opens it from the start', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await tester.tap(find.text('حسابي'));
    await settle(tester);
    await press(tester, find.text('تبديل الشركة'));
    final before = server.sent.where((request) => request.url.path == '/api/auth/me').length;
    await tester.tap(find.text('مطعم الواحة'));
    await settle(tester);
    await settle(tester);
    expect(server.lastBody('POST', '/api/auth/switch-workspace'), {'tenantId': 't2'});
    expect(server.sent.where((request) => request.url.path == '/api/auth/me').length, greaterThan(before));
    expect(find.text('تبديل الشركة'), findsNothing);
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('support: a ticket is read, reopened and a new one is sent', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await tester.tap(find.text('حسابي'));
    await settle(tester);
    await press(tester, find.text('الدعم الفني'));
    await shot(tester, '61-support');
    await press(tester, find.text('القالب مرفوض'));
    expect(find.text('غيّر أول كلمة في القالب'), findsOneWidget);
    await press(tester, find.text('إعادة فتح التذكرة'));
    expect(server.lastBody('PATCH', '/api/support/tickets/s1'), {'action': 'reopen'});
    await tester.tap(find.byType(BackButton).last);
    await settle(tester);
    await press(tester, find.text('تذكرة جديدة'));
    await write(tester, 'عنوان المشكلة', 'لا تصل الرسائل');
    await write(tester, 'الوصف', 'منذ الصباح');
    await press(tester, find.text('حفظ'));
    expect(server.lastBody('POST', '/api/support/tickets'), {'subject': 'لا تصل الرسائل', 'category': 'technical', 'priority': 'normal', 'description': 'منذ الصباح', 'attachments': <Object>[]});
    await stop(tester);
  });

  testWidgets('campaigns: report, resend, send now and a new one that asks first', (tester) async {
    final server = FakeServer()..views = [...everything, 'campaigns', 'templates', 'catalog'];
    await start(tester, server);
    await openSection(tester, 'الحملات');
    await shot(tester, '62-campaigns');
    await pressIn(tester, 'التقرير');
    await tester.tap(find.text('لم تصل (1)'));
    await settle(tester);
    expect(find.text('966500000002'), findsOneWidget);
    expect(find.text('أحمد'), findsNothing);
    await tester.tap(find.byType(BackButton).last);
    await settle(tester);
    await pressIn(tester, 'إعادة الإرسال لمن لم تصلهم');
    expect(find.textContaining('(8)'), findsOneWidget);
    await press(tester, find.text('حفظ'));
    expect(server.lastBody('POST', '/api/campaigns/k1/resend'), {'reasons': ['payment_issue'], 'limit': 0});
    await pressIn(tester, 'إرسال الآن', card: 1);
    expect(server.sent.where((request) => request.method == 'PATCH' && request.url.path == '/api/campaigns/k2'), isEmpty, reason: 'it asks first');
    await tester.tap(find.widgetWithText(FilledButton, 'إرسال الآن'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/campaigns/k2'), {'sendNow': true});

    await press(tester, find.text('حملة جديدة'));
    await tester.pump(const Duration(seconds: 5)); // The last message leaves the save button.
    await settle(tester);
    await write(tester, 'اسم الحملة', 'رمضان');
    await choose(tester, 'القالب المعتمد', 'welcome');
    expect(find.text('waiting'), findsNothing);
    await choose(tester, 'الجمهور', 'أرقام ألصقها');
    await write(tester, 'الأرقام', '0500000001');
    await press(tester, find.text('حفظ'));
    await shot(tester, '65-new-campaign');
    expect(find.textContaining('عدد الأرقام: 2'), findsOneWidget);
    await tester.tap(find.text('إلغاء'));
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'POST' && request.url.path == '/api/campaigns'), isEmpty);
    await press(tester, find.text('حفظ'));
    await tester.tap(find.widgetWithText(FilledButton, 'إرسال'));
    await settle(tester);
    final sent = server.sent.lastWhere((request) => request.method == 'POST' && request.url.path == '/api/campaigns');
    expect(sent.headers['content-type'], startsWith('multipart/form-data'));
    expect(utf8.decode(sent.bodyBytes), allOf(contains('name="pastedNumbers"'), contains('رمضان'), isNot(contains('segmentId'))));
    await stop(tester);
  });

  testWidgets('templates: a name in the middle needs an example, and one at the edge is refused', (tester) async {
    final server = FakeServer()..views = [...everything, 'campaigns', 'templates', 'catalog'];
    await start(tester, server);
    await openSection(tester, 'القوالب');
    await press(tester, find.text('قالب جديد'));
    await write(tester, 'اسم القالب', 'winter_offer');
    await write(tester, 'نص الرسالة', 'أهلًا {{1}}');
    await write(tester, 'مثال لما يظهر مكان {{1}}', 'أحمد');
    await press(tester, find.text('حفظ'));
    expect(find.textContaining('أضف كلمة قبله وبعده'), findsOneWidget);
    await write(tester, 'نص الرسالة', 'أهلًا {{1}} عندنا عرض');
    await press(tester, find.text('حفظ'));
    final body = server.lastBody('POST', '/api/templates');
    expect(body['bodyExamples'], {'1': 'أحمد'});
    expect((body['buttonText'], body['headerMediaDataUrl']), ('', ''));
    await stop(tester);
  });

  testWidgets('orders: the delivery stage is saved, and the day is added up', (tester) async {
    final server = FakeServer()..views = [...everything, 'campaigns', 'templates', 'catalog'];
    await start(tester, server);
    await openSection(tester, 'الكتالوج');
    await tester.tap(find.text('الطلبات'));
    await settle(tester);
    await shot(tester, '63-orders');
    await pressIn(tester, 'التجهيز والتوصيل');
    await choose(tester, 'المرحلة', 'تم الشحن');
    await write(tester, 'رقم التتبع', 'TR-9');
    await press(tester, find.text('حفظ'));
    final body = server.lastBody('PUT', '/api/catalog/orders/o1/tracking');
    expect((body['stage'], body['trackingNumber']), ('shipped', 'TR-9'));
    await press(tester, find.text('إقفال اليوم'));
    expect(find.text('المبيعات: 1,250 ر.س'), findsOneWidget);
    await shot(tester, '64-day');
    await press(tester, find.text('فتح وردية'));
    await write(tester, 'النقد في الدرج الآن', '200');
    await press(tester, find.text('حفظ'));
    expect(server.lastBody('POST', '/api/catalog/shifts')['action'], 'open');
    await stop(tester);
  });

  testWidgets('leads: a visit is marked, and only a showroom sees car requests', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء المحتملون');
    expect(find.text('طلبات السيارات'), findsNothing);
    await press(tester, find.text('الزيارات'));
    await pressIn(tester, 'حضر');
    expect(server.lastBody('PATCH', '/api/crm/visits'), {'id': 'v1', 'status': 'تم الحضور'});
    await stop(tester);
  });

  testWidgets('clinic: only a free time is offered, on the day that is shown', (tester) async {
    final server = FakeServer()
      ..views = everything
      ..clinic = true;
    await start(tester, server);
    await openSection(tester, 'العملاء المحتملون');
    await press(tester, find.text('مواعيد العيادة'));
    await shot(tester, '66-clinic');
    await press(tester, find.text('حجز موعد'));
    expect(find.text('10:00'), findsNothing);
    await tester.tap(find.text('10:30'));
    await settle(tester);
    await write(tester, 'اسم المريض', 'سعد');
    await write(tester, 'رقم الجوال', '0500000009');
    await press(tester, find.text('حفظ'));
    final body = server.lastBody('POST', '/api/clinic/appointments');
    expect((body['doctorId'], body['time'], body['patientName']), ('d|1', '10:30', 'سعد'));
    await press(tester, find.text('حضر'));
    expect(server.lastBody('PATCH', '/api/clinic/appointments'), {'id': 'p1', 'status': 'تم الحضور'});
    await stop(tester);
  });

  testWidgets('employees: removing one names who takes over', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'الموظفين والصلاحيات');
    await pressIn(tester, 'إزالة من الفريق');
    await choose(tester, 'من يستلم محادثاته المفتوحة', 'المالك');
    await press(tester, find.text('حفظ'));
    await tester.tap(find.widgetWithText(FilledButton, 'إزالة'));
    await settle(tester);
    expect(server.lastBody('DELETE', '/api/employees/e1'), {'reassignTo': 'e0'});
    await stop(tester);
  });

  testWidgets('customers: search, a refused save keeps the form, and the conversation opens', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء');
    await shot(tester, '13-contacts');
    await tester.tap(find.byTooltip('خيارات').last);
    await settle(tester);
    expect(find.text('دمج عميل مكرر'), findsOneWidget);
    expect(find.text('تعديل'), findsNothing, reason: 'an Instagram customer has no phone number to edit');
    await tester.tapAt(const Offset(10, 10));
    await settle(tester);
    await tester.enterText(find.byType(TextField), 'reem');
    await tester.pump();
    await settle(tester);
    expect(find.text('أحمد القحطاني'), findsNothing);
    await tester.enterText(find.byType(TextField), '');
    await tester.pump();
    await settle(tester);

    await tester.tap(find.text('إضافة عميل'));
    await settle(tester);
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(find.text('اسم العميل مطلوب'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField).at(0), 'ليلى');
    await tester.enterText(find.byType(TextFormField).at(1), '123');
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(find.text('أدخل رقم جوال سعودي صحيح'), findsOneWidget);
    expect(server.lastBody('POST', '/api/customers'), {'name': 'ليلى', 'phone': '123'});
    await tester.tap(find.byType(BackButton));
    await settle(tester);

    await tester.tap(find.byTooltip('فتح المحادثة').first);
    await settle(tester);
    expect(find.text('وين وصل طلبي؟'), findsWidgets);
    await stop(tester);
  });

  testWidgets('customers: narrowed by channel, and a duplicate is merged after asking', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء');
    await press(tester, find.text('القناة: الكل'));
    await tester.tap(find.text('إنستقرام (1)'));
    await settle(tester);
    expect(find.text('أحمد القحطاني'), findsNothing);
    expect(find.text('تصدير Excel (1)'), findsOneWidget, reason: 'the file has what is shown');
    await press(tester, find.byTooltip('إلغاء التصفية'));
    expect(find.text('أحمد القحطاني'), findsOneWidget);

    await pressIn(tester, 'دمج عميل مكرر');
    await tester.tap(find.textContaining('reem.style').last);
    await settle(tester);
    expect(server.sent.where((request) => request.url.path.endsWith('/merge')), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'دمج'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/customers/c1/merge'), {'sourceId': 'ig-1'});
    await stop(tester);
  });

  testWidgets('customers: a file is read first, and saved with the chosen stages', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء');
    final inbox = tester.widget<SectionFrame>(find.byType(SectionFrame)).inbox;
    // The page's own button first opens the phone's file chooser.
    final import = importCustomers(tester.element(find.byType(SectionFrame)), inbox, 'zoho.csv', utf8.encode('الجوال,الحالة'));
    await settle(tester);
    expect(find.textContaining('3 عميل صالح من 5، 1 مكرر، 1 بدون رقم صالح'), findsOneWidget);
    await shot(tester, '71-import');
    await choose(tester, 'عميل جاد (2)', 'تم البيع');
    await press(tester, find.text('حفظ'));
    await import;
    final sent = utf8.decode(server.sent.lastWhere((request) => request.url.path == '/api/customers/import').bodyBytes);
    expect(sent, contains('commit'));
    expect(sent, contains('{"عميل جاد":"فاز","":"جديد"}'));
    expect(sent, contains('zoho.csv'));
    expect(find.text('أُضيف 2 عميل، 1 موجود من قبل'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('customers: only the owner and a supervisor may import', (tester) async {
    await start(tester, FakeServer()
      ..views = everything
      ..role = 'موظف دعم');
    await openSection(tester, 'العملاء');
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    expect(find.text('استيراد عملاء'), findsNothing);
    await stop(tester);
  });

  testWidgets('products: a change keeps the picture and says where each branch stands', (tester) async {
    final server = FakeServer()..views = [...everything, 'catalog'];
    await start(tester, server);
    await openSection(tester, 'الكتالوج');
    await shot(tester, '72-products');
    await pressIn(tester, 'تعديل');
    expect(find.textContaining('المزامنة القادمة'), findsOneWidget, reason: 'it comes from the website file');
    await shot(tester, '73-product');
    await write(tester, 'السعر (ر.س)', '35');
    await press(tester, find.text('حفظ'));
    final body = server.lastBody('PATCH', '/api/catalog/products/p1');
    expect((body['price'], body['stock'], body['imageUrl'], body['nameEn'], body['category'], body['sku'], body['active']), ('35', -1, 'https://example.com/c.jpg', 'Coffee', 'مشروبات', 'C-1', true));
    expect(server.lastBody('PUT', '/api/catalog/products/p1/branches'), {
      'branches': [{'id': 'b1', 'available': true, 'stock': 4}, {'id': 'b2', 'available': false, 'stock': null}],
    });
    await stop(tester);
  });

  testWidgets('products: a new one is not added twice when only its branches fail', (tester) async {
    final server = FakeServer()..views = [...everything, 'catalog'];
    await start(tester, server);
    await openSection(tester, 'الكتالوج');
    await press(tester, find.text('إضافة منتج'));
    await write(tester, 'اسم المنتج', 'كعكة');
    await write(tester, 'السعر (ر.س)', '12.5');
    await choose(tester, 'التصنيف', 'حلويات');
    await press(tester, find.text('حفظ'));
    expect(server.lastBody('POST', '/api/catalog/products')['category'], 'حلويات');
    expect(find.text('حُفظ المنتج. لم تُحفظ الفروع: تعذر الحفظ'), findsOneWidget);
    expect(find.text('حفظ'), findsNothing, reason: 'the form is closed');
    await stop(tester);
  });

  testWidgets('products: the choices of a product, and the menu picture taken away', (tester) async {
    final server = FakeServer()..views = [...everything, 'catalog'];
    await start(tester, server);
    await openSection(tester, 'الكتالوج');
    await press(tester, find.text('النشاط وصورة المنيو'));
    await press(tester, find.text('إزالة'));
    await press(tester, find.text('حفظ'));
    expect([for (final request in server.sent) if (request.url.path == '/api/catalog/menu-image') request.method], ['GET', 'DELETE']);

    await pressIn(tester, 'الخيارات');
    expect(find.text('صغير، كبير (+5)'), findsOneWidget);
    await shot(tester, '74-options');
    await pressIn(tester, 'تعديل');
    expect(find.widgetWithText(TextFormField, 'الخيار 4'), findsNothing);
    await write(tester, 'الخيار 1', '');
    await write(tester, 'الخيار 3', 'وسط');
    await write(tester, 'السعر الإضافي للخيار 3', '3');
    await settle(tester);
    await press(tester, find.text('حفظ'));
    expect(find.text('الخيار 1 مطلوب'), findsOneWidget);
    await write(tester, 'الخيار 1', 'صغير جدًا');
    await write(tester, 'الخيار 2', '');
    await settle(tester);
    await shot(tester, '75-option');
    await press(tester, find.text('حفظ'));
    final body = server.lastBody('POST', '/api/catalog/options');
    expect((body['id'], body['productId']), ('g1', 'p1'));
    expect(body['options'], [{'id': 'o1', 'name': 'صغير جدًا', 'nameEn': '', 'priceDelta': ''}, {'id': '', 'name': 'وسط', 'nameEn': '', 'priceDelta': '3'}]);
    await stop(tester);
  });

  testWidgets('stages: the owner adds, orders and deletes them, and a refused order goes back', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء المحتملون');
    await press(tester, find.text('إدارة المراحل'));
    expect(find.byIcon(Icons.delete_outline), findsNothing, reason: 'the built-in ones stay');
    await press(tester, find.text('إضافة مرحلة'));
    await write(tester, 'اسم المرحلة', 'حضر الاجتماع');
    await press(tester, find.text('حفظ'));
    await shot(tester, '76-stages');

    Future<void> dragUp() async {
      // The message at the bottom covers the last stage.
      await tester.pump(const Duration(seconds: 5));
      await settle(tester);
      await tester.ensureVisible(find.byIcon(Icons.drag_indicator).last);
      await tester.pump();
      final drag = await tester.startGesture(tester.getCenter(find.byIcon(Icons.drag_indicator).last));
      await tester.pump();
      for (var i = 0; i < 10; i++) {
        await drag.moveBy(const Offset(0, -10));
        await tester.pump(const Duration(milliseconds: 50));
      }
      await drag.up();
      await settle(tester);
    }

    await dragUp();
    expect(server.stages.indexOf('حضر الاجتماع'), lessThan(4));
    expect(server.stages.toSet(), {'جديد', 'مهتم', 'فاز', 'خسر', 'حضر الاجتماع'});
    final before = [...server.stages];
    server.orderFails = true;
    await dragUp();
    expect(find.text('تغيّرت المراحل. حدّث الصفحة وأعد الترتيب'), findsOneWidget);
    expect(tester.getTopLeft(find.text('غير مهتم')).dy < tester.getTopLeft(find.text('حضر الاجتماع')).dy, before.indexOf('خسر') < before.indexOf('حضر الاجتماع'));

    await press(tester, find.byTooltip('حذف حضر الاجتماع'));
    await tester.tap(find.widgetWithText(FilledButton, 'حذف'));
    await settle(tester);
    expect(server.stages, isNot(contains('حضر الاجتماع')));
    await tester.tap(find.byType(BackButton));
    await settle(tester);
    expect(find.textContaining('حضر الاجتماع'), findsNothing);
    await stop(tester);
  });

  testWidgets('stages: only the owner manages them', (tester) async {
    await start(tester, FakeServer()
      ..views = everything
      ..role = 'مشرف');
    await openSection(tester, 'العملاء المحتملون');
    expect(find.text('الزيارات'), findsOneWidget);
    expect(find.text('إدارة المراحل'), findsNothing);
    await stop(tester);
  });

  testWidgets('employees: a change keeps the status and the written form of the permissions', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'الموظفين والصلاحيات');
    await shot(tester, '14-employees');
    await tester.tap(find.byTooltip('خيارات')); // One only: the owner is not edited here.
    await tester.pumpAndSettle();
    expect(find.text('تعطيل الحساب'), findsOneWidget);
    await shot(tester, '14-employees-menu');
    await tester.tap(find.text('تعديل'));
    await settle(tester);
    await shot(tester, '15-employee-form');
    await tester.tap(find.widgetWithText(FilterChip, 'التقارير'));
    await tester.pump();
    await tester.scrollUntilVisible(find.text('حفظ'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/employees/e1'), {'status': 'مشغول', 'name': 'سارة', 'email': 'sara@example.com', 'role': 'موظف دعم', 'permissions': 'المحادثات + الوسوم + التقارير'});
    await stop(tester);
  });

  testWidgets('leads: winning one asks first, then closes the conversation', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العملاء المحتملون');
    await shot(tester, '16-leads');
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(find.textContaining('نصف مليون'), findsOneWidget);
    await shot(tester, '17-lead');
    await tester.tap(find.text('تغيير الحالة'));
    await settle(tester);
    await tester.tap(find.widgetWithText(ListTile, 'تم البيع'));
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'PATCH' && request.body.contains('pipelineStage')), isEmpty);
    await tester.tap(find.text('نقل'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/conversations/c1'), {'pipelineStage': 'فاز', 'status': 'closed'});
    // The note is optional.
    await tester.tap(find.text('بدون ملاحظة'));
    await settle(tester);
    expect(server.sent.where((request) => request.url.path.endsWith('/note')), isEmpty);
    await stop(tester);
  });

  testWidgets('reports: the package decides whether employees are shown', (tester) async {
    await start(tester, FakeServer()..views = everything);
    await openSection(tester, 'التقارير');
    await shot(tester, '18-reports');
    await tester.scrollUntilVisible(find.text('أداء الموظفين'), 200, scrollable: find.byType(Scrollable).first);
    await stop(tester);
    await start(tester, FakeServer()..views = everything..basicReports = true);
    await openSection(tester, 'التقارير');
    expect(find.text('إجمالي المحادثات'), findsOneWidget);
    expect(find.text('أداء الموظفين'), findsNothing);
    await stop(tester);
  });

  /// Brings a widget into sight, wherever its list was.
  Future<void> reach(WidgetTester tester, Finder finder) async {
    // A field being typed in pulls the page back to itself.
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    final list = find.byType(Scrollable).hitTestable().first;
    await tester.scrollUntilVisible(finder, 200, scrollable: list, maxScrolls: 60);
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
  }

  testWidgets('branding: the server default is not sent back as a logo', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'العلامة التجارية');
    await shot(tester, '20-branding');
    await tester.tap(find.text('تعديل الاسم واللون'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'النخيل');
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(server.lastBody('PATCH', '/api/settings/branding'), {'name': 'النخيل', 'logoDataUrl': '', 'color': '#178a82'});
    await stop(tester);
  });

  testWidgets('ai: moving to Linkly’s assistant asks first, because it deletes the key', (tester) async {
    final server = FakeServer()..views = everything;
    bool saved() => server.sent.any((request) => request.method == 'PUT');
    await start(tester, server);
    await openSection(tester, 'إعدادات مساعد AI');
    await shot(tester, '21-ai');
    await tester.tap(find.text('استخدام مساعد Linkly'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('إلغاء'));
    await settle(tester);
    expect(saved(), isFalse);
    await tester.tap(find.byType(Switch));
    await settle(tester);
    final body = server.lastBody('PUT', '/api/ai/settings');
    expect(body, containsPair('enabled', false));
    expect(body, containsPair('apiKey', ''));
    expect(body.containsKey('useManaged'), isFalse);
    expect(body, containsPair('inputRate', 1.5));
    await stop(tester);
  });

  testWidgets('ai: someone else’s role is told, and nothing is asked of the server', (tester) async {
    final server = FakeServer()
      ..role = 'مشرف'
      ..views = everything;
    await start(tester, server);
    await openSection(tester, 'إعدادات مساعد AI');
    expect(find.text('إعدادات المساعد متاحة لمالك الحساب.'), findsOneWidget);
    expect(server.sent.where((request) => request.url.path == '/api/ai/settings'), isEmpty);
    await stop(tester);
  });

  testWidgets('developers: a new key is shown once; cancelling one asks first', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'المطورون');
    await shot(tester, '22-developers');
    await tester.tap(find.text('إلغاء المفتاح'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('إلغاء'));
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'DELETE'), isEmpty);
    await tester.tap(find.text('مفتاح جديد'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'المتجر');
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(find.text('lk_shown_once'), findsOneWidget);
    await tester.tap(find.text('تم'));
    await settle(tester);
    expect(find.text('lk_shown_once'), findsNothing);
    await stop(tester);
  });

  testWidgets('channels: a refused bot token keeps the form, and unlinking asks first', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'القنوات');
    await shot(tester, '23-channels');
    await reach(tester, find.text('تيليجرام'));
    await tester.tap(find.text('تيليجرام'));
    await settle(tester);
    await tester.tap(find.text('ربط'));
    await tester.pumpAndSettle();
    // The masked token is never put in the field.
    expect(find.text('********'), findsNothing);
    await tester.enterText(find.byType(TextFormField).first, '1:abc');
    expect(tester.widget<TextField>(find.byType(TextField).first).obscureText, isTrue);
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(find.text('رمز البوت غير صحيح'), findsOneWidget);
    await tester.tap(find.byType(BackButton));
    await settle(tester);
    await tester.tap(find.byType(BackButton));
    await settle(tester);
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 1500));
    await settle(tester);
    await tester.tap(find.text('واتساب'));
    await settle(tester);
    await shot(tester, '24-whatsapp');
    final before = server.sent.where((request) => request.method == 'PATCH').length;
    await tester.tap(find.text('فصل القناة'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('إلغاء'));
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'PATCH').length, before);
    await tester.tap(find.text('فصل القناة'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'فصل القناة'));
    await settle(tester);
    final body = server.lastBody('PATCH', '/api/settings/integration');
    expect(body, containsPair('reset', true));
    expect(body, containsPair('accessToken', ''));
    await stop(tester);
  });

  testWidgets('integrations: an event of their own survives a save', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'التكاملات');
    await shot(tester, '25-integrations');
    await tester.tap(find.text('ميتا (فيسبوك وإنستغرام)'));
    await settle(tester);
    await shot(tester, '26-meta');
    await tester.tap(find.text('الإعدادات'));
    await settle(tester);
    await shot(tester, '27-events');
    await reach(tester, find.text('حفظ'));
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    final body = server.lastBody('PUT', '/api/meta-ads/settings');
    expect(body['mapping'], {'جديد': 'Lead', 'فاز': 'MyOwnEvent'});
    expect(body, containsPair('accessToken', ''));
    expect(body, containsPair('datasetId', '123'));
    await stop(tester);
  });

  testWidgets('integrations: one store form changes only its own settings', (tester) async {
    final server = FakeServer()..views = everything;
    await start(tester, server);
    await openSection(tester, 'التكاملات');
    await reach(tester, find.text('متجر سلة'));
    expect(find.text('متجر زد'), findsNothing);
    await tester.tap(find.text('متجر سلة'));
    await settle(tester);
    expect(find.text('إشعار «تم الشحن / جاري التوصيل»'), findsOneWidget);
    await shot(tester, '28-store');
    await reach(tester, find.text('السلات المتروكة'));
    await tester.tap(find.text('السلات المتروكة'));
    await settle(tester);
    await shot(tester, '29-carts');
    await tester.enterText(find.widgetWithText(TextFormField, 'أرسل التذكير بعد (دقيقة)'), '90');
    await reach(tester, find.text('حفظ'));
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    final expected = jsonDecode(jsonEncode(server.storeSettings)) as Map<String, dynamic>;
    (expected['abandonedCart'] as Map)['delayMinutes'] = 90;
    expect(server.lastBody('PUT', '/api/store-integrations/salla/settings'), expected);
    await stop(tester);
  });

  testWidgets('every section opens at twice the text size', (tester) async {
    await start(tester, FakeServer()..views = everything, textScale: 2);
    for (final label in ['الردود السريعة', 'الوسوم', 'العملاء المحتملون', 'التقارير', 'مركز العمليات', 'الموظفين والصلاحيات', 'إعدادات مساعد AI', 'القنوات', 'التكاملات', 'المطورون', 'العلامة التجارية']) {
      await openSection(tester, label);
      expect(tester.takeException(), isNull, reason: label);
    }
    await stop(tester);
  });

  testWidgets('shows the shape of the list until the conversations arrive', (tester) async {
    await start(tester, FakeServer()..listTime = const Duration(milliseconds: 1500));
    expect(find.bySemanticsLabel('جارٍ تحميل المحادثات'), findsOneWidget);
    await shot(tester, '9-loading');
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1600)));
    await settle(tester);
    expect(find.bySemanticsLabel('جارٍ تحميل المحادثات'), findsNothing);
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a failed "read" mark is not retried in a loop', (tester) async {
    final server = FakeServer()..offlineChanges = true;
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await settle(tester);
    expect(server.sent.where((request) => request.method == 'PATCH').length, 1);
    await stop(tester);
  });

  testWidgets('keeps the next message typed while one is being sent', (tester) async {
    final server = FakeServer()..sendTime = const Duration(milliseconds: 200);
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.enterText(find.byType(TextField), 'الأولى');
    await tester.pump();
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pump();
      await tester.enterText(find.byType(TextField), 'الثانية');
      await Future<void>.delayed(const Duration(milliseconds: 600));
    });
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c1/messages')['text'], 'الأولى');
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'الثانية');
    await stop(tester);
  });

  testWidgets('the white controls show a press on their own surface', (tester) async {
    await start(tester, FakeServer()..views = everything);
    void expectSurface(Finder content) {
      final surface = tester.widget<Material>(find.ancestor(of: content, matching: find.byType(Material)).first);
      expect(surface.color, Colors.white);
      expect(surface.shape, isA<RoundedRectangleBorder>());
    }

    expectSurface(find.byIcon(Icons.menu));
    expectSurface(find.text('حسابي'));
    expectSurface(find.descendant(of: find.byTooltip('عرض بقية الحالات'), matching: find.byIcon(Icons.keyboard_arrow_down)));
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expectSurface(find.text('إنهاء'));
    expectSurface(find.descendant(of: find.byTooltip('إسناد لموظف'), matching: find.text('بدون موظف')));
    await stop(tester);
  });

  testWidgets('back closes the open menu instead of leaving the app', (tester) async {
    // What the app tells Android: whether it takes the next "back" itself, or Android closes it.
    bool? takesBack;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'SystemNavigator.setFrameworkHandlesBack') takesBack = call.arguments as bool;
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
    // The conversations, and the first section of someone who may not open them.
    for (final views in [everything, ['contacts']]) {
      await start(tester, FakeServer()..views = views);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.tap(find.byTooltip('فتح القائمة'));
      await settle(tester);
      expect(takesBack, isTrue);
      await tester.binding.handlePopRoute();
      await settle(tester);
      expect(find.byType(Drawer), findsNothing);
      expect(takesBack, isFalse, reason: 'the next one leaves the app');
      await stop(tester);
    }
  });

  testWidgets('changing section is one short fade', (tester) async {
    await start(tester, FakeServer()..views = everything);
    await openSection(tester, 'العملاء');
    await tester.tap(find.byTooltip('فتح القائمة'));
    await settle(tester);
    await tester.tap(find.widgetWithText(ListTile, 'الوسوم'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    final titles = find.descendant(of: find.byType(AppBar), matching: find.text('الوسوم'));
    final during = tester.getCenter(titles);
    expect(find.descendant(of: find.byType(Scaffold), matching: find.text('إضافة وسم')), findsOneWidget, reason: 'the add button fades with its page, not above the menu');
    await tester.pump(const Duration(milliseconds: 110));
    await tester.pump();
    expect(tester.getCenter(titles), during, reason: 'it must not slide');
    expect(find.descendant(of: find.byType(AppBar), matching: find.text('العملاء'), skipOffstage: false), findsNothing);
    // Back still leads to the conversations.
    await tester.binding.handlePopRoute();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 160));
    await tester.pump();
    expect(find.text('أحمد القحطاني'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a page opens in under 300 ms', (tester) async {
    await start(tester, FakeServer());
    await tester.tap(find.text('أحمد القحطاني'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 299));
    await tester.pump();
    expect(find.text('المحادثات'), findsNothing);
    await tester.tap(find.byTooltip('رجوع'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 219));
    await tester.pump();
    expect(find.byTooltip('رجوع'), findsNothing);
    await stop(tester);
  });

  testWidgets('the messages stay in place while a reply is being sent', (tester) async {
    final server = FakeServer()..sendTime = const Duration(milliseconds: 200);
    await start(tester, server);
    // A short conversation starts at the top, where the bar appears.
    await tester.tap(find.text('ريم الشهري'));
    await settle(tester);
    final before = tester.getTopLeft(find.text('عندكم توصيل اليوم؟'));
    await tester.enterText(find.byType(TextField), 'نعم');
    await tester.pump();
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pump();
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      expect(tester.getTopLeft(find.text('عندكم توصيل اليوم؟')), before);
      await Future<void>.delayed(const Duration(milliseconds: 600));
    });
    await settle(tester);
    await stop(tester);
  });

  testWidgets('keeps the text when sending fails', (tester) async {
    final server = FakeServer()..sendStatus = 502;
    await start(tester, server);
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    await tester.enterText(find.byType(TextField), 'طلبك في الطريق');
    await tester.pump();
    await tester.tap(find.byTooltip('إرسال'));
    await settle(tester);
    expect(find.text('تعذر الإرسال الآن'), findsOneWidget);
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'طلبك في الطريق');
    await stop(tester);
  });

  testWidgets('answers a comment under the comment', (tester) async {
    final server = FakeServer();
    await start(tester, server);
    await tester.tap(find.text('reem.style'));
    await settle(tester);
    await tester.longPress(find.text('تعليق: كم السعر؟'));
    await settle(tester);
    await tester.tap(find.text('رد'));
    await settle(tester);
    await tester.enterText(find.byType(TextField), '99 ريال');
    await tester.pump();
    await tester.tap(find.byTooltip('إرسال'));
    await settle(tester);
    expect(server.lastBody('POST', '/api/conversations/c3/messages'), {'direction': 'out', 'text': '99 ريال', 'replyToCommentId': 'i1'});
    await stop(tester);
  });

  testWidgets('after 24 hours only a template or a note can be sent', (tester) async {
    await start(tester, FakeServer());
    await tester.tap(find.text('نورة السبيعي'));
    await settle(tester);
    expect(find.text('إرسال قالب'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    await shot(tester, '4-window-closed');
    await tester.tap(find.text('ملاحظة خاصة'));
    await tester.pumpAndSettle();
    await shot(tester, '8-note');
    expect(find.byType(TextField), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a closed conversation past 24 hours says why the last message failed', (tester) async {
    await start(tester, FakeServer());
    await tester.scrollUntilVisible(find.text('خالد العتيبي'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('خالد العتيبي'));
    await settle(tester);
    expect(find.text('تعذر تسليم آخر رسالة: رفضت القناة الرسالة.'), findsOneWidget);
    expect(find.text('إرسال قالب'), findsOneWidget);
    expect(find.text('ملاحظة خاصة'), findsNothing);
    expect(find.text('فتح المحادثة'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('assigning is for the owner only', (tester) async {
    await start(tester, FakeServer()..role = 'موظف دعم');
    // An employee starts on their own conversations.
    expect(find.text('أحمد القحطاني'), findsNothing);
    await tester.tap(find.text('ريم الشهري'));
    await settle(tester);
    expect(find.byTooltip('إسناد لموظف'), findsNothing);
    expect(find.text('إنهاء'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('a tapped notification opens its conversation', (tester) async {
    final push = await start(tester, FakeServer());
    push.open!('c2');
    await settle(tester);
    expect(find.text('كم مدة التوصيل؟'), findsOneWidget);
    await stop(tester);
  });

  testWidgets('an expired subscription is explained', (tester) async {
    await start(tester, FakeServer()..expiredSubscription = true);
    expect(find.textContaining('اشتراك مساحة العمل منتهٍ'), findsOneWidget);
  });

  testWidgets('fits large text', (tester) async {
    await start(tester, FakeServer(), textScale: 1.6);
    await shot(tester, '6-large-inbox');
    await tester.tap(find.text('أحمد القحطاني'));
    await settle(tester);
    expect(tester.takeException(), isNull);
    await shot(tester, '5-large-text');
    await tester.tap(find.text('ملف العميل'));
    await settle(tester);
    await tester.ensureVisible(find.text('تغيير'));
    await tester.tap(find.text('تغيير'));
    await settle(tester);
    await shot(tester, '21-large-stages');
    await tester.tap(find.widgetWithText(ListTile, 'مهتم'));
    await settle(tester);
    // With the keyboard open.
    tester.view.viewInsets = const FakeViewPadding(bottom: 840);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await shot(tester, '22-large-note');
    await stop(tester);
  });
}
