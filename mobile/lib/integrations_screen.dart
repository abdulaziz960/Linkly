import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import 'channels_screen.dart' show signInOnComputer;
import 'api.dart';
import 'inbox_store.dart';
import 'leads_screen.dart' show money, stageName;
import 'menu.dart';
import 'records.dart';
import 'theme.dart';

const _platformNames = {'meta': 'ميتا (فيسبوك وإنستغرام)', 'tiktok': 'تيك توك', 'snapchat': 'سناب شات'};
const _storeNames = {'salla': 'سلة', 'zid': 'زد', 'shopify': 'شوبيفاي'};
const _leadChannels = {'meta': 'meta_leads', 'tiktok': 'tiktok', 'snapchat': 'snapchat'};
const _eventPaths = {'meta': '/api/meta-ads', 'tiktok': '/api/tiktok-ads', 'snapchat': '/api/snap-ads'};

/// The ad platforms and stores the package includes.
class IntegrationsPage extends StatefulWidget {
  const IntegrationsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<IntegrationsPage> createState() => _IntegrationsPageState();
}

class _IntegrationsPageState extends State<IntegrationsPage> with PageWork {
  /// Null where the server did not say (this person may not open it).
  final _receiving = <String, bool?>{};
  final _feedback = <String, bool?>{};
  final _linked = <String, bool>{};
  Record? _claim;

  List<String> get _platforms => [for (final id in _platformNames.keys) if (widget.inbox.user.adPlatforms?.contains(id) ?? true) id];
  List<String> get _stores => [for (final id in _storeNames.keys) if (widget.inbox.user.stores?.contains(id) ?? true) id];

  static Future<T?> _try<T>(Future<T> Function() read) async {
    try {
      return await read();
    } on ApiException catch (error) {
      // No answer at all is a failure to show; "not yours" and "not set up" are not.
      if (error.status == 0) rethrow;
      return null;
    }
  }

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    await Future.wait([
      for (final id in _platforms) ...[
        _try(() async => id == 'tiktok' ? (await api.data('GET', '/api/tiktok-ads/connection') as Record)['connected'] == true : (await api.raw('GET', '/api/settings/integration?channel=${_leadChannels[id]}'))['status'] == 'connected').then((on) => _receiving[id] = on),
        _try(() async => ((await api.data('GET', '${_eventPaths[id]}/settings') as Record)['settings'] as Record)['enabled'] == true).then((on) => _feedback[id] = on),
      ],
      for (final id in _stores) _try(() async => ((await api.data('GET', '/api/store-integrations/$id/connection') as Record)['connection'] as Record)['status'] == 'connected').then((on) => _linked[id] = on ?? false),
      if (widget.inbox.user.isOwner && _stores.contains('salla')) _try(() => api.raw('GET', '/api/salla/claim')).then((answer) => _claim = answer?['pending'] as Record?),
    ]);
  }

  Future<void> _open(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => SectionFrame(section: widget.section, inbox: widget.inbox, onRefresh: load, children: bodyOr(_cards));

  List<Widget> _cards() {
    // A workspace that linked a store sees only that one, as on the dashboard.
    final linked = _stores.where((id) => _linked[id] == true).toList();
    Widget state(bool? on, String yes, String no) => on == null ? plainPill('غير متاح لك') : on ? goodPill(yes) : plainPill(no);
    return [
      if (_claim != null)
        InfoPanel('متجر سلة بانتظار الربط', about: 'ثُبّت تطبيق لنكلي في متجر ${textOf(_claim!['merchantName'])} ببريدك. هل تربطه بهذا الحساب؟', actions: [
          ('ربط المتجر', Icons.link, busy ? null : () => act(() => widget.inbox.api.raw('POST', '/api/salla/claim').then((_) => 'تم ربط متجر سلة بحسابك'), ask: 'ربط متجر ${textOf(_claim!['merchantName'])} بهذا الحساب؟', button: 'ربط المتجر')),
        ]),
      for (final id in _platforms)
        InfoPanel(_platformNames[id]!, pills: [state(_receiving[id], 'يستقبل العملاء', 'غير متصل'), state(_feedback[id], 'الأحداث مفعّلة', 'الأحداث متوقفة')], about: 'استقبل عملاء نماذج الإعلانات، وأخبر المنصة أي المحادثات صارت مبيعات.', actions: [
          if (_receiving[id] != null) ('إدارة', Icons.tune, () => _open(PlatformPage(platform: id, inbox: widget.inbox))),
        ]),
      for (final id in linked.isEmpty ? _stores : linked)
        InfoPanel('متجر ${_storeNames[id]}', pills: [state(_linked[id], 'متصل', 'غير متصل')], about: 'الطلبات والسلات المتروكة وإشعارات واتساب.', actions: [('إعدادات المتجر', Icons.tune, () => _open(StorePage(store: id, inbox: widget.inbox)))]),
      if (_platforms.isEmpty && _stores.isEmpty) const Empty('لا توجد تكاملات في باقتك.'),
    ];
  }
}

const _custom = '__custom';
const _metaEvents = {
  'Lead': 'عميل محتمل', 'Purchase': 'شراء (تم البيع)', 'CompleteRegistration': 'إكمال التسجيل', 'Contact': 'تواصل', 'Schedule': 'حجز موعد', 'InitiateCheckout': 'بدء الدفع / عرض سعر',
  'AddToCart': 'إضافة للسلة', 'ViewContent': 'مشاهدة محتوى', 'SubmitApplication': 'تقديم طلب', 'Subscribe': 'اشتراك', 'StartTrial': 'بدء تجربة', 'AddPaymentInfo': 'إضافة بيانات الدفع',
};
const _tiktokEvents = {
  'Lead': 'عميل محتمل', 'Purchase': 'شراء (تم البيع)', 'SubmitForm': 'إرسال نموذج', 'CompleteRegistration': 'إكمال التسجيل', 'Contact': 'تواصل', 'InitiateCheckout': 'بدء الدفع / عرض سعر',
  'PlaceAnOrder': 'إنشاء طلب', 'CompletePayment': 'إتمام الدفع', 'AddToCart': 'إضافة للسلة', 'ViewContent': 'مشاهدة محتوى', 'Subscribe': 'اشتراك', 'AddPaymentInfo': 'إضافة بيانات الدفع',
};
const _snapEvents = {
  'SIGN_UP': 'تسجيل / عميل مؤهل', 'PURCHASE': 'شراء (تم البيع)', 'START_CHECKOUT': 'بدء الدفع / عرض سعر', 'RESERVE': 'حجز', 'ADD_CART': 'إضافة للسلة', 'SAVE': 'حفظ', 'VIEW_CONTENT': 'مشاهدة محتوى',
  'ADD_BILLING': 'إضافة بيانات الدفع', 'SUBSCRIBE': 'اشتراك', 'START_TRIAL': 'بدء تجربة', 'ADD_TO_WISHLIST': 'إضافة لقائمة الأمنيات', 'SEARCH': 'بحث',
};

/// One ad platform: receiving its leads, and telling it what became of them.
class PlatformPage extends StatefulWidget {
  const PlatformPage({super.key, required this.platform, required this.inbox});

  final String platform;
  final InboxStore inbox;

  @override
  State<PlatformPage> createState() => _PlatformPageState();
}

class _PlatformPageState extends State<PlatformPage> with PageWork {
  late Record _leads;
  late Record _events;

  /// TikTok's and Snapchat's ad accounts: id and name.
  Map<String, String> _accounts = const {};
  String _account = '';
  bool _authorized = false;
  Map<String, String> _templates = const {};

  String get _platform => widget.platform;
  String get _channel => _leadChannels[_platform]!;
  String get _leadsPath => '/api/settings/integration?channel=$_channel';
  String get _eventsPath => '${_eventPaths[_platform]}/settings';
  bool get _owner => widget.inbox.user.isOwner;
  bool get _connected => _platform == 'tiktok' ? _account.isNotEmpty : _authorized;

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    final [leads, events] = await Future.wait([api.raw('GET', _leadsPath), api.data('GET', _eventsPath).then((data) => data as Record)]);
    _leads = leads;
    _events = events;
    if (_platform == 'tiktok') {
      final connection = await api.data('GET', '/api/tiktok-ads/connection') as Record;
      _authorized = connection['authorized'] == true;
      _account = textOf(connection['selectedId']);
      _accounts = {for (final row in (connection['advertisers'] as List).cast<Record>()) textOf(row['id']): textOf(row['name'])};
    } else {
      _authorized = leads['status'] == 'connected';
      if (_platform == 'snapchat' && _authorized) {
        try {
          final data = await api.data('GET', '/api/snapchat/ad-accounts') as Record;
          _account = textOf(data['selectedId']);
          _accounts = {for (final row in (data['accounts'] as List).cast<Record>()) textOf(row['id']): [textOf(row['name']), textOf(row['organizationName'])].where((text) => text.isNotEmpty).join(' - ')};
        } on ApiException {
          _accounts = const {};
        }
      }
    }
    try {
      _templates = {for (final template in await api.approvedTemplates()) template.name: template.name};
    } on ApiException {
      _templates = const {};
    }
  }

  Future<String?> _unlink() async {
    _platform == 'tiktok' ? await widget.inbox.api.data('DELETE', '/api/tiktok-ads/connection') : await widget.inbox.api.raw('POST', '/api/settings/integration/disconnect', {'channel': _channel});
    return 'تم فك الربط';
  }

  Future<void> _chooseAccount() async {
    final saved = await openForm(context, widget.inbox.api, 'الحساب الإعلاني', [RecordField('id', 'الحساب', kind: FieldKind.choice, options: _accounts, required: true)], (body) async {
      _platform == 'tiktok' ? await widget.inbox.api.data('PUT', '/api/tiktok-ads/connection', {'advertiserId': body['id']}) : await widget.inbox.api.data('PUT', '/api/snapchat/ad-accounts', {'adAccountId': body['id']});
      return null;
    }, row: {'id': _account}, about: 'يصل العملاء من الحساب المختار فقط.');
    if (saved) await load();
  }

  Future<void> _welcome() async {
    final saved = await openForm(context, widget.inbox.api, 'رسالة الترحيب', [
      RecordField('leadAdsEnabled', 'إرسال ترحيب على واتساب فور وصول العميل', kind: FieldKind.toggle, read: (value) => value == 1 || value == true),
      RecordField('leadWelcomeTemplateName', 'قالب الترحيب', kind: FieldKind.choice, options: _templates, when: (values) => values['leadAdsEnabled'] == true),
    ], (body) async {
      if (body['leadAdsEnabled'] == true && textOf(body['leadWelcomeTemplateName']).isEmpty) throw FormRefusal(_templates.isEmpty ? 'لا توجد قوالب معتمدة في حسابك بعد.' : 'اختر قالب الترحيب.');
      await widget.inbox.api.raw('PATCH', _leadsPath, {'leadAdsEnabled': body['leadAdsEnabled'] == true ? 1 : 0, 'leadWelcomeTemplateName': textOf(body['leadWelcomeTemplateName'])});
      return null;
    }, row: _leads);
    if (saved) await load();
  }

  Record get _settings => _events['settings'] as Record;

  /// Meta's ad accounts with their pixels, for someone signed in with Meta; null means the id is typed.
  Future<Map<String, Record>?> _pixels() async {
    if (_platform != 'meta' || _settings['hasToken'] != true || _settings['tokenKind'] != 'oauth' || _settings['tokenExpired'] == true) return null;
    final data = await widget.inbox.api.data('GET', '/api/meta-ads/assets') as Record;
    return {
      for (final account in (data['accounts'] as List).cast<Record>())
        for (final pixel in (account['datasets'] as List).cast<Record>())
          '${account['id']}|${pixel['id']}': {'adAccountId': account['id'], 'adAccountName': account['name'], 'datasetId': pixel['id'], 'datasetName': pixel['name']},
    };
  }

  Future<void> _editEvents() => act(() async {
        final pixels = await _pixels();
        if (!mounted) return null;
        await openForm(context, widget.inbox.api, 'إرسال الأحداث', eventFields(_platform, _events, pixels, (stage) => stageName(stage, widget.inbox.user)), (body) async {
          final saved = (await widget.inbox.api.data('PUT', _eventsPath, eventBody(_platform, _events, pixels, body)) as Record)['settings'] as Record;
          return body['enabled'] == true && saved['enabled'] != true ? 'حُفظت الإعدادات، لكن الإرسال لم يُفعَّل: أكمل المعرّف ورمز الوصول أولًا.' : null;
        }, row: eventRow(_events, _platform));
        return null;
      });

  @override
  Widget build(BuildContext context) => DetailFrame(title: _platformNames[_platform]!, onRefresh: load, children: bodyOr(_sections));

  List<Widget> _sections() {
    final page = textOf(_leads['wabaName']);
    final log = (_events['events'] as List).cast<Record>();
    final sending = _settings['enabled'] == true;
    void activity(bool events) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _ActivityPage(platform: _platform, events: events, inbox: widget.inbox)));
    return [
      InfoPanel('استقبال العملاء', pills: [_connected ? goodPill('متصل') : plainPill('غير متصل')], about: _authorized ? 'كل من يملأ نموذج إعلانك يصل إلى لنكلي كعميل محتمل ومحادثة.' : signInOnComputer, body: [
        if (_connected && _platform == 'meta' && page.isNotEmpty) Fact('الصفحة المربوطة', page),
        if (_accounts[_account] != null) Fact('الحساب الإعلاني', _accounts[_account]!),
        if (_authorized && _platform == 'tiktok' && _account.isEmpty) const Text('اختر الحساب الإعلاني ليبدأ وصول العملاء.', style: TextStyle(color: Brand.danger)),
        if (_connected) Fact('الترحيب التلقائي', _leads['leadAdsEnabled'] == 1 ? textOf(_leads['leadWelcomeTemplateName']).isEmpty ? 'مفعّل بدون قالب' : textOf(_leads['leadWelcomeTemplateName']) : 'متوقف'),
      ], actions: [
        ('العملاء', Icons.people_outline, () => activity(false)),
        if (_connected) ('رسالة الترحيب', Icons.waving_hand_outlined, busy ? null : _welcome),
        if (_owner && _accounts.isNotEmpty) ('الحساب الإعلاني', Icons.account_tree_outlined, busy ? null : _chooseAccount),
        if (_authorized) ('فك الربط', Icons.link_off, busy ? null : () => act(_unlink, ask: 'فك الربط يوقف استقبال العملاء من هذه المنصة حتى تربطها من جديد. هل تريد المتابعة؟', button: 'فك الربط')),
      ]),
      InfoPanel('ربط الأحداث', pills: [sending ? goodPill('مفعّل') : plainPill('متوقف')], about: 'عند تغيّر مرحلة العميل يُرسل الحدث المقابل إلى المنصة لتتحسن حملاتك.', body: [
        if (textOf(_settings['datasetName']).isNotEmpty) Fact('البيكسل', textOf(_settings['datasetName'])),
        if (_settings['tokenExpired'] == true) const Text('انتهت صلاحية الدخول مع ميتا. جدّدها من لوحة التحكم على الكمبيوتر.', style: TextStyle(color: Brand.danger)),
        if (!_owner) const Text('التغيير متاح لمالك الحساب.', style: TextStyle(color: Brand.muted)),
      ], actions: [
        ('السجل', Icons.history, () => activity(true)),
        if (_owner) ('الإعدادات', Icons.tune, busy ? null : _editEvents),
        if (_owner && _settings['hasToken'] == true)
          ('إرسال حدث تجريبي', Icons.send_outlined, busy ? null : () => act(() => widget.inbox.api.data('POST', '${_eventPaths[_platform]}/test').then((result) => textOf((result as Record)['message'])))),
        if (_owner && _platform == 'meta' && _settings['hasToken'] == true)
          ('فصل ربط الأحداث', Icons.link_off, busy ? null : () => act(() => widget.inbox.api.data('DELETE', _eventsPath).then((_) => 'تم فصل الربط'), ask: 'فصل حساب ميتا يوقف إرسال الأحداث ويحذف الرمز المحفوظ. هل تريد المتابعة؟', button: 'فصل الربط')),
      ]),
      if (log.isNotEmpty) InfoPanel('آخر الأحداث المرسلة', body: [for (final row in log.take(10)) Fact(row['ok'] == 1 || row['ok'] == true ? 'نجح' : 'فشل', '${row['event_name']}، ${stageName(textOf(row['status']), widget.inbox.user)}')]),
    ];
  }
}

Map<String, String> _presets(String platform) => switch (platform) { 'meta' => _metaEvents, 'tiktok' => _tiktokEvents, _ => _snapEvents };

/// What the events form starts from: the saved settings, with one value per stage.
Record eventRow(Record data, String platform) {
  final settings = data['settings'] as Record;
  final mapping = settings['mapping'] as Record;
  return {
    ...settings,
    'accessToken': '',
    'pixel': '${settings['adAccountId']}|${settings['datasetId']}',
    'manual': false,
    for (final stage in listOf(data['statuses'])) ...{
      'stage:$stage': textOf(mapping[stage]).isEmpty || _presets(platform).containsKey(mapping[stage]) ? textOf(mapping[stage]) : _custom,
      'custom:$stage': _presets(platform).containsKey(mapping[stage]) ? '' : textOf(mapping[stage]),
    },
  };
}

List<RecordField> eventFields(String platform, Record data, Map<String, Record>? pixels, String Function(String stage) name) {
  final saved = (data['settings'] as Record)['hasToken'] == true;
  final token = saved ? 'محفوظ. اتركه فارغًا للإبقاء عليه.' : 'يُخزَّن مشفّرًا ولا يُعرض مرة أخرى.';
  bool typed(Map<String, Object?> values) => pixels == null || values['manual'] == true;
  return [
    const RecordField('enabled', 'تفعيل إرسال الأحداث', kind: FieldKind.toggle),
    ...switch (platform) {
      'meta' => [
          if (pixels != null) ...[
            RecordField('pixel', 'البيكسل / Dataset', kind: FieldKind.choice, options: {'|': 'بدون', for (final MapEntry(:key, :value) in pixels.entries) key: '${value['datasetName']} - ${value['adAccountName']}'}, when: (values) => !typed(values)),
            const RecordField('manual', 'إدخال يدوي', kind: FieldKind.toggle),
          ],
          RecordField('datasetId', 'Dataset ID', when: typed),
          RecordField('accessToken', 'رمز الوصول (System User)', kind: FieldKind.secret, hint: token, when: typed),
        ],
      'tiktok' => [
          const RecordField('eventSetId', 'Event Set ID'),
          const RecordField('eventSource', 'نوع المصدر', kind: FieldKind.choice, options: {'web': 'Pixel (web)', 'crm': 'CRM أو مراسلة', 'app': 'تطبيق', 'offline': 'أحداث غير متصلة'}, hint: 'يجب أن يطابق نوع المعرّف أعلاه.'),
          RecordField('accessToken', 'رمز الوصول', kind: FieldKind.secret, hint: token),
        ],
      _ => [
          const RecordField('pixelId', 'Snap Pixel ID'),
          RecordField('accessToken', 'رمز Conversions API', kind: FieldKind.secret, hint: token),
          const RecordField('actionSource', 'مصدر الحدث', kind: FieldKind.choice, options: {'WEB': 'الويب', 'OFFLINE': 'غير متصل'}),
        ],
    },
    if (platform != 'snapchat') const RecordField('testEventCode', 'رمز أحداث الاختبار (اختياري)', hint: 'عند تعبئته لا تُحتسب الأحداث في الحملة. أفرغه بعد الاختبار.'),
    if (platform != 'meta') const RecordField('sendAll', 'أرسل لكل المحادثات', kind: FieldKind.toggle, hint: 'يرسل رقم جوال (مشفّر) كل عميل تتغير مرحلته، حتى من لم يأتِ من إعلان.'),
    const RecordField('stages', 'الحدث المرسل لكل مرحلة', kind: FieldKind.heading),
    for (final stage in listOf(data['statuses'])) ...[
      RecordField('stage:$stage', name(stage), kind: FieldKind.choice, options: {'': 'لا ترسل شيئًا', for (final MapEntry(:key, :value) in _presets(platform).entries) key: '$value ($key)', _custom: 'حدث مخصص'}),
      RecordField('custom:$stage', 'اسم الحدث المخصص', when: (values) => values['stage:$stage'] == _custom, hint: 'حروف إنجليزية وأرقام فقط'),
    ],
  ];
}

Map<String, Object?> eventBody(String platform, Record data, Map<String, Record>? pixels, Map<String, Object?> values) => {
      'enabled': values['enabled'] == true,
      ...switch (platform) {
        'meta' when pixels != null && values['manual'] != true =>
          // A saved pixel that Meta no longer lists stays as it is.
          values['pixel'] == '|' ? {'adAccountId': '', 'adAccountName': '', 'datasetId': '', 'datasetName': ''} : pixels[values['pixel']] ?? const <String, Object?>{},
        'meta' => {'datasetId': textOf(values['datasetId']).trim(), 'accessToken': textOf(values['accessToken']).trim()},
        'tiktok' => {'eventSetId': textOf(values['eventSetId']).trim(), 'eventSource': values['eventSource'], 'accessToken': textOf(values['accessToken']).trim()},
        _ => {'pixelId': textOf(values['pixelId']).trim(), 'actionSource': values['actionSource'], 'accessToken': textOf(values['accessToken']).trim()},
      },
      if (platform != 'snapchat') 'testEventCode': textOf(values['testEventCode']).trim(),
      if (platform != 'meta') 'sendAll': values['sendAll'] == true,
      'mapping': {for (final stage in listOf(data['statuses'])) stage: textOf(values['stage:$stage'] == _custom ? values['custom:$stage'] : values['stage:$stage']).trim()},
    };

/// The customers a platform brought, or the events sent back to it.
class _ActivityPage extends StatefulWidget {
  const _ActivityPage({required this.platform, required this.events, required this.inbox});

  final String platform;
  final bool events;
  final InboxStore inbox;

  @override
  State<_ActivityPage> createState() => _ActivityPageState();
}

class _ActivityPageState extends State<_ActivityPage> with PageWork {
  static const _sources = {'lead_form': 'نموذج إعلان', 'tracking_link': 'رابط تتبع'};
  String _range = '7d';
  late List<Record> _rows;

  @override
  Future<void> fetch() async {
    final kind = widget.events ? 'events' : 'leads';
    _rows = ((await widget.inbox.api.data('GET', '/api/ad-platforms?platform=${widget.platform}&kind=$kind&range=$_range') as Record)[kind] as List).cast<Record>();
  }

  @override
  Widget build(BuildContext context) => DetailFrame(
        title: widget.events ? 'سجل الأحداث' : 'عملاء المنصة',
        onRefresh: load,
        children: [
          Wrap(spacing: 8, children: [
            for (final MapEntry(:key, :value) in const {'24h': '24 ساعة', '7d': '7 أيام', '30d': '30 يومًا', 'all': 'الكل'}.entries)
              ChoiceChip(
                label: Text(value),
                selected: _range == key,
                onSelected: (_) {
                  setState(() => (_range = key, loaded = false));
                  load();
                },
              ),
          ]),
          ...bodyOr(() => [
                if (_rows.isEmpty) Empty(widget.events ? 'لم تُرسل أحداث في هذه الفترة' : 'لا يوجد عملاء من هذه المنصة في هذه الفترة'),
                for (final row in _rows)
                  InfoPanel(textOf(row['name']).isEmpty ? phoneOf(textOf(row['phone'])) : textOf(row['name']), pills: [
                    if (widget.events) row['ok'] == true ? goodPill('أُرسل') : badPill('فشل'),
                    plainPill(stageName(textOf(row['stage']), widget.inbox.user)),
                  ], body: [
                    if (textOf(row['phone']).isNotEmpty) Fact('الجوال', textOf(row['phone'])),
                    if (textOf(row['eventName']).isNotEmpty) Fact('الحدث', textOf(row['eventName'])),
                    if (textOf(row['campaign']).isNotEmpty) Fact('الحملة', textOf(row['campaign'])),
                    if (!widget.events) Fact('المصدر', _sources[row['source']] ?? 'إعلان واتساب'),
                    if (row['ok'] == false && textOf(row['message']).isNotEmpty) Fact('السبب', textOf(row['message'])),
                    Fact('الوقت', whenOf(row['createdAt'])),
                  ], actions: [
                    if (widget.inbox.user.views.contains('inbox') && textOf(row['conversationId']).isNotEmpty) ('المحادثة', Icons.chat_outlined, () => openConversation(widget.inbox, textOf(row['conversationId']))),
                  ]),
              ]),
        ],
      );
}

/// Reads "a.b.0" out of nested settings.
Object? dig(Object? root, String path) => path.split('.').fold(root, (value, key) => value is List ? value[int.parse(key)] : (value as Map?)?[key]);

/// A copy of the settings with the form's values put back in their places.
Record putAll(Record settings, Map<String, Object?> values) {
  final copy = jsonDecode(jsonEncode(settings)) as Record;
  for (final MapEntry(key: path, :value) in values.entries) {
    final cut = path.lastIndexOf('.');
    final parent = cut < 0 ? copy : dig(copy, path.substring(0, cut));
    final key = path.substring(cut + 1);
    parent is List ? parent[int.parse(key)] = value : (parent! as Map)[key] = value;
  }
  return copy;
}

Object? _whole(Object? shown) => (num.tryParse(textOf(shown).trim()) ?? 0).round();
const _orderEvents = {'created': 'تأكيد الطلب', 'processing': 'قيد التجهيز', 'shipped': 'تم الشحن / جاري التوصيل', 'delivered': 'تم التسليم', 'cancelled': 'ملغي'};
const _lookupTexts = {'review': 'قيد المراجعة', 'processing': 'قيد التجهيز', 'shipped': 'تم الشحن / جاري التوصيل', 'delivered': 'تم التسليم', 'cancelled': 'ملغي', 'other': 'حالة أخرى'};

class _StoreForm {
  const _StoreForm(this.title, this.icon, this.fields, [this.about]);

  final String title;
  final IconData icon;
  final List<RecordField> fields;
  final String? about;
}

/// The store's settings, grouped as the dashboard's tabs. [delivery] is Zid's delivery options.
List<_StoreForm> _storeForms(String store, Map<String, String> templates, Map<String, String> delivery) {
  final options = {'': 'بدون قالب', ...templates};
  bool cartOn(Map<String, Object?> values) => values['abandonedCart.enabled'] == true;
  int reminders(Map<String, Object?> values) => int.tryParse(textOf(values['abandonedCart.maxReminders'])) ?? 1;
  return [
    if (store == 'salla')
      _StoreForm('رسائل سلة', Icons.forum_outlined, [
        const RecordField('sallaMessages.enabled', 'إرسال رسائل سلة للعملاء عبر واتساب', kind: FieldKind.toggle),
        RecordField('sallaMessages.template', 'قالب الرسائل خارج 24 ساعة', kind: FieldKind.choice, options: options, hint: 'قالب معتمد فيه متغير واحد {{1}}. بدونه لا تصل الرسالة لمن لم يراسلك خلال 24 ساعة.'),
        const RecordField('sallaMessages.statusNow', 'Linkly يرسل تحديث حالة الطلب فورًا', kind: FieldKind.toggle, hint: 'فعّله إذا حذفت نصوص حالات الطلب من سلة، حتى لا يستلم العميل رسالتين.'),
      ], 'سلة تكتب الرسالة وLinkly يوصلها من رقمك.'),
    _StoreForm('إشعارات الطلب', Icons.notifications_outlined, [
      for (final MapEntry(key: event, value: label) in _orderEvents.entries) ...[
        RecordField('orderNotifications.$event.enabled', label, kind: FieldKind.toggle),
        RecordField('orderNotifications.$event.template', 'قالب «$label»', kind: FieldKind.choice, options: options, hint: 'بدون قالب لا يُرسل هذا الإشعار.', when: (values) => values['orderNotifications.$event.enabled'] == true),
      ],
    ], 'متغيرات القالب بالترتيب: {{1}} اسم العميل، {{2}} رقم الطلب، {{3}} الحالة، {{4}} رابط التتبع.'),
    _StoreForm('استعلام الطلبات', Icons.search, [
      const RecordField('orderLookup.enabled', 'الرد على سؤال العميل عن حالة طلبه', kind: FieldKind.toggle),
      const RecordField('orderLookup.requirePhoneMatch', 'لا أجيب إلا إذا طابق جوال الطلب جوال المحادثة', kind: FieldKind.toggle, hint: 'موصى به بشدة: يمنع أي شخص من الاستعلام عن طلب غيره.'),
      RecordField('orderLookup.verifyWithLastDigits', 'من جوال آخر: أطلب آخر 4 أرقام من جوال الطلب', kind: FieldKind.toggle, when: (values) => values['orderLookup.requirePhoneMatch'] == true),
      RecordField('orderLookup.askDigitsText', 'سؤال التحقق', kind: FieldKind.lines, when: (values) => values['orderLookup.requirePhoneMatch'] == true && values['orderLookup.verifyWithLastDigits'] == true),
      const RecordField('texts', 'نص الرد لكل حالة', kind: FieldKind.heading),
      for (final MapEntry(key: group, value: label) in _lookupTexts.entries) RecordField('orderLookup.texts.$group', label, kind: FieldKind.lines),
      const RecordField('orderLookup.notFoundText', 'إذا لم يوجد الطلب أو لم يطابق الجوال', kind: FieldKind.lines),
      const RecordField('orderLookup.askNumberText', 'إذا سأل بدون رقم الطلب', kind: FieldKind.lines),
      const RecordField('intents', 'إذا طلب الإلغاء أو التعديل أو الإرجاع', kind: FieldKind.heading),
      const RecordField('orderLookup.intentTexts.cancel', 'طلب إلغاء', kind: FieldKind.lines),
      const RecordField('orderLookup.intentTexts.modify', 'طلب تعديل', kind: FieldKind.lines),
      const RecordField('orderLookup.intentTexts.return', 'طلب إرجاع أو استبدال', kind: FieldKind.lines),
    ], 'المتغيرات: {{order}} رقم الطلب، {{status}} الحالة، {{name}} الاسم، {{company}} شركة الشحن، {{tracking}} رقم التتبع، {{link}} رابط التتبع.'),
    _StoreForm('السلات المتروكة', Icons.shopping_cart_outlined, [
      const RecordField('abandonedCart.enabled', 'تفعيل تذكير السلات المتروكة', kind: FieldKind.toggle),
      RecordField('abandonedCart.delayMinutes', 'أرسل التذكير بعد (دقيقة)', kind: FieldKind.number, write: _whole, hint: 'بين 10 دقائق و1440 دقيقة (24 ساعة).', when: cartOn),
      RecordField('abandonedCart.maxReminders', 'عدد التذكيرات', kind: FieldKind.choice, options: const {'1': 'تذكير واحد', '2': 'تذكيران', '3': 'ثلاثة تذكيرات'}, read: textOf, write: _whole, when: cartOn),
      RecordField('abandonedCart.intervalHours', 'الفاصل بين التذكيرات (ساعة)', kind: FieldKind.number, write: _whole, when: (values) => cartOn(values) && reminders(values) > 1),
      for (var index = 0; index < 3; index++) RecordField('abandonedCart.templates.$index', 'قالب التذكير ${index + 1}', kind: FieldKind.choice, options: options, hint: 'بدون قالب لا يُرسل هذا التذكير.', when: (values) => cartOn(values) && reminders(values) > index),
      RecordField('abandonedCart.minCartValue', 'أقل قيمة للسلة (ر.س)', kind: FieldKind.number, write: _whole, hint: '0 يعني كل السلات.', when: cartOn),
      RecordField('abandonedCart.skipIfOrderedDays', 'لا ترسل لمن اشترى خلال آخر (يوم)', kind: FieldKind.number, write: _whole, hint: '0 يعني لا تتخطَّ أحدًا.', when: cartOn),
      RecordField('abandonedCart.quietHours.enabled', 'ساعات الهدوء (لا إرسال خلالها)', kind: FieldKind.toggle, when: cartOn),
      for (final (key, label) in const [('start', 'من'), ('end', 'إلى')]) RecordField('abandonedCart.quietHours.$key', label, kind: FieldKind.time, when: (values) => cartOn(values) && values['abandonedCart.quietHours.enabled'] == true),
      if (store == 'zid') ...[
        RecordField('abandonedCart.uniqueCoupon.enabled', 'كوبون خاص لكل عميل في آخر تذكير', kind: FieldKind.toggle, hint: 'يحتاج صلاحية «الكوبونات» في تطبيق زد.', when: cartOn),
        for (final (key, label) in const [('percent', 'نسبة الخصم %'), ('validHours', 'صلاحية الكوبون (ساعات)')])
          RecordField('abandonedCart.uniqueCoupon.$key', label, kind: FieldKind.number, write: _whole, when: (values) => cartOn(values) && values['abandonedCart.uniqueCoupon.enabled'] == true),
      ],
      RecordField('abandonedCart.discountCode', 'كود خصم (اختياري)', hint: 'يُضاف في آخر تذكير.', when: cartOn),
    ], 'متغيرات القالب بالترتيب: {{1}} اسم العميل، {{2}} قيمة السلة، {{3}} رابط إكمال الطلب، {{4}} كود الخصم.'),
    if (store == 'zid')
      _StoreForm('الشراء من واتساب', Icons.shopping_bag_outlined, [
        const RecordField('checkout.enabled', 'تفعيل الشراء من واتساب', kind: FieldKind.toggle),
        RecordField('checkout.shippingMethodId', 'طريقة الشحن', kind: FieldKind.choice, options: {'0': 'بدون', ...delivery}, read: textOf, write: _whole),
        RecordField('checkout.paymentMethodId', 'رقم طريقة الدفع (رابط الدفع)', kind: FieldKind.number, write: _whole, hint: 'من زد: طرق الدفع ثم الدفع برابط.'),
        RecordField('checkout.linkValidHours', 'صلاحية رابط الدفع (ساعات)', kind: FieldKind.number, write: _whole),
      ], 'يُنشأ الطلب في متجر زد ويصل العميل رابط الدفع.'),
    _StoreForm('الحد اليومي', Icons.speed, [RecordField('dailyCap', 'الحد الأقصى لرسائل المتجر يوميًا', kind: FieldKind.number, write: _whole, hint: '0 يعني بلا حد.')]),
  ];
}

/// One store: its link and everything it sends.
class StorePage extends StatefulWidget {
  const StorePage({super.key, required this.store, required this.inbox});

  final String store;
  final InboxStore inbox;

  @override
  State<StorePage> createState() => _StorePageState();
}

class _StorePageState extends State<StorePage> with PageWork {
  late Record _connection;
  late Record _settings;
  late List<String> _warnings;
  Record? _products;
  Map<String, String> _templates = const {};

  String get _store => widget.store;
  String get _base => '/api/store-integrations/$_store';
  bool get _connected => _connection['status'] == 'connected';
  bool get _owner => widget.inbox.user.isOwner;

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    final [connection, settings] = await Future.wait([api.data('GET', '$_base/connection').then((data) => data as Record), api.data('GET', '$_base/settings').then((data) => data as Record)]);
    _connection = connection['connection'] as Record;
    _settings = settings['settings'] as Record;
    _warnings = listOf(settings['warnings']);
    if (_store == 'zid' && _connected) _products = await api.data('GET', '$_base/products') as Record?;
    try {
      _templates = {for (final template in await api.approvedTemplates()) template.name: template.name};
    } on ApiException {
      _templates = const {};
    }
  }

  Future<void> _edit(String title) => act(() async {
        final api = widget.inbox.api;
        var delivery = const <String, String>{};
        var settings = _settings;
        if (title == 'الشراء من واتساب' && _connected) {
          final data = await api.data('GET', '$_base/checkout') as Record;
          delivery = {for (final row in (data['deliveryOptions'] as List).cast<Record>()) textOf(row['id']): textOf(row['name'])};
          final suggested = data['suggestedPaymentMethodId'];
          if (dig(settings, 'checkout.paymentMethodId') == 0 && suggested is num && suggested > 0) settings = putAll(settings, {'checkout.paymentMethodId': suggested});
        }
        if (!mounted) return null;
        final form = _storeForms(_store, _templates, delivery).firstWhere((form) => form.title == title);
        await openForm(context, api, title, form.fields, (body) async {
          await api.data('PUT', '$_base/settings', putAll(_settings, body));
          return null;
        }, row: {for (final field in form.fields) if (field.kind != FieldKind.heading) field.key: dig(settings, field.key)}, about: form.about);
        return null;
      });

  @override
  Widget build(BuildContext context) => DetailFrame(title: 'متجر ${_storeNames[_store]}', onRefresh: load, children: bodyOr(_sections));

  List<Widget> _sections() {
    final api = widget.inbox.api;
    final synced = textOf(_products?['lastAt']);
    return [
      InfoPanel(_connected ? 'المتجر متصل' : 'المتجر غير متصل',
          about: _connected
              ? null
              : _store == 'salla'
                  ? 'ثبّت تطبيق لنكلي من متجر تطبيقات سلة بنفس بريد حسابك، ثم أكّد الربط من صفحة التكاملات هنا.'
                  : signInOnComputer,
          body: [
            if (textOf(_connection['merchantName']).isNotEmpty && _connected) Fact('المتجر', textOf(_connection['merchantName'])),
            if (synced.isNotEmpty) Fact('آخر مزامنة للمنتجات', whenOf(synced)),
          ],
          actions: [
            if (_connected && _store == 'zid') ('مزامنة المنتجات', Icons.sync, busy ? null : () => act(() => api.data('POST', '$_base/products').then((result) => textOf((result as Record)['message'])))),
            if (_connected && _store == 'salla') ('الطلبات', Icons.receipt_long_outlined, () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _SallaOrders(inbox: widget.inbox)))),
            if (_connected && _owner) ('فصل المتجر', Icons.link_off, busy ? null : () => act(() => api.data('DELETE', '$_base/connection').then((_) => 'تم فصل المتجر'), ask: 'فصل المتجر يوقف إشعارات الطلبات والسلات حتى تربطه من جديد. هل تريد المتابعة؟', button: 'فصل المتجر')),
          ]),
      if (_warnings.isNotEmpty) InfoPanel('ينقصها قالب', pills: [warnPill('لن تُرسل')], body: [for (final warning in _warnings) Text(_warning(warning))]),
      for (final form in _storeForms(_store, _templates, const {}))
        Panel(
          onTap: _owner && !busy ? () => _edit(form.title) : null,
          child: Row(spacing: 12, children: [
            Icon(form.icon, color: Brand.actionText),
            Expanded(child: Text(form.title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
            if (_stateOf(form) case final bool on) on ? goodPill('مفعّل') : plainPill('متوقف'),
            if (_owner) const Icon(Icons.chevron_right, color: Brand.muted),
          ]),
        ),
      if (!_owner) const Padding(padding: EdgeInsets.all(8), child: Text('تعديل إعدادات المتجر متاح لمالك الحساب.', style: TextStyle(color: Brand.muted))),
    ];
  }

  /// On when any switch named "enabled" at the top of the form is.
  bool? _stateOf(_StoreForm form) {
    final switches = form.fields.where((field) => field.kind == FieldKind.toggle && field.key.endsWith('.enabled') && !field.key.contains('quietHours') && !field.key.contains('uniqueCoupon'));
    return switches.isEmpty ? null : switches.any((field) => dig(_settings, field.key) == true);
  }

  static String _warning(String code) => switch (code.split(':')) {
        ['order', final event] => 'إشعار «${_orderEvents[event] ?? event}»',
        ['cart', final number] => 'تذكير السلة رقم $number',
        _ => 'إعداد يحتاج مراجعة',
      };
}

/// Recent Salla orders, with their status changed from here.
class _SallaOrders extends StatefulWidget {
  const _SallaOrders({required this.inbox});

  final InboxStore inbox;

  @override
  State<_SallaOrders> createState() => _SallaOrdersState();
}

class _SallaOrdersState extends State<_SallaOrders> with PageWork {
  static const _path = '/api/store-integrations/salla/orders';
  late List<Record> _orders;
  late Map<String, String> _statuses;

  @override
  Future<void> fetch() async {
    final data = await widget.inbox.api.data('GET', _path) as Record;
    _orders = (data['orders'] as List).cast<Record>();
    _statuses = {for (final row in (data['statuses'] as List).cast<Record>()) textOf(row['slug']): textOf(row['label'])};
  }

  Future<void> _change(Record order) async {
    final saved = await openForm(context, widget.inbox.api, 'طلب ${order['reference']}', [RecordField('status', 'الحالة الجديدة', kind: FieldKind.choice, options: _statuses, required: true)], (body) async {
      final result = await widget.inbox.api.data('POST', '$_path/${Uri.encodeComponent(textOf(order['id']))}/status', {'status': body['status'], 'reference': order['reference']}) as Record;
      return const {'sent', 'duplicate'}.contains(result['notified']) ? 'تغيّرت الحالة في سلة ووصلت العميل رسالة' : 'تغيّرت الحالة في سلة، ولم تُرسل رسالة للعميل. ${textOf(result['reason'])}'.trim();
    }, row: {'status': order['statusSlug']}, about: 'تتغير الحالة في سلة مباشرة، وقد تصل العميل رسالة واتساب بها.');
    if (saved) await load();
  }

  @override
  Widget build(BuildContext context) => DetailFrame(
        title: 'طلبات سلة',
        onRefresh: load,
        children: bodyOr(() => [
              if (_orders.isEmpty) const Empty('لا توجد طلبات'),
              for (final order in _orders)
                InfoPanel('طلب ${order['reference']}', pills: [plainPill(textOf(order['statusLabel']).isEmpty ? textOf(order['statusSlug']) : textOf(order['statusLabel']))], body: [
                  Fact('العميل', textOf(order['customerName']).isEmpty ? 'عميل' : textOf(order['customerName'])),
                  if (textOf(order['customerPhone']).isNotEmpty) Fact('الجوال', textOf(order['customerPhone'])),
                  if (order['total'] is num && order['total'] != 0) Fact('المبلغ', '${money(order['total'] as num)} ${order['currency'] == 'SAR' ? 'ر.س' : order['currency']}'),
                  if (textOf(order['trackingNumber']).isNotEmpty) Fact('الشحنة', '${textOf(order['shippingCompany'])} ${order['trackingNumber']}'.trim()),
                ], actions: [('تغيير الحالة', Icons.swap_horiz, busy ? null : () => _change(order))]),
            ]),
      );
}
