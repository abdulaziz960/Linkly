import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'settings_screens.dart' show pickPicture;
import 'theme.dart';

/// The dashboard's channels, in its order (app/dashboard/views/SettingsView.tsx).
const _channels = {
  'whatsapp': 'ادعم عملاءك عبر واتساب',
  'facebook': 'اربط صفحتك على فيسبوك',
  'website': 'أداة محادثة مباشرة في موقعك',
  'instagram': 'اربط حساب إنستغرام الخاص بك',
  'telegram': 'اربط تيليجرام برمز البوت',
  'x': 'اربط حساب إكس',
  'email': 'اربط جيميل',
  'google_maps': 'اربط ملف نشاطك التجاري على جوجل',
  'tiktok': 'الرسائل والتعليقات من تيك توك',
  'sms': 'أرسل الرسائل النصية عبر تقنيات',
  'youtube': 'استقبل وردّ على تعليقات فيديوهاتك',
  'linkedin': 'استقبل وردّ على تعليقات منشورات صفحتك',
};

enum ChannelState { connected, ready, soon, locked, hidden }

/// What the channels page shows for one channel, the same way the dashboard decides it.
ChannelState channelState(String channel, bool connected, User user) {
  if (!connected && const {'google_maps', 'youtube'}.contains(channel)) return ChannelState.hidden;
  final waiting = const {'google_maps', 'linkedin'}.contains(channel) || (!connected && const {'youtube', 'sms'}.contains(channel));
  if (waiting && !user.previewChannels.contains(channel)) return ChannelState.soon;
  if (channel != 'website' && !(user.channels?.contains(channel) ?? true)) return ChannelState.locked;
  return connected ? ChannelState.connected : ChannelState.ready;
}

/// First-time linking of these opens the company's own sign-in page, which the app does not show.
const signInOnComputer = 'الربط لأول مرة يتم من لوحة التحكم على الكمبيوتر، لأنه يحتاج تسجيل الدخول في صفحة المنصة نفسها. بعد الربط تديره من هنا.';

class ChannelsPage extends StatefulWidget {
  const ChannelsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<ChannelsPage> createState() => _ChannelsPageState();
}

class _ChannelsPageState extends State<ChannelsPage> with PageWork {
  late Map<String, dynamic> _found;
  late Record _email;

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    final [all, email] = await Future.wait([api.raw('GET', '/api/settings/integration?channels=${_channels.keys.join(',')}&summary=1'), api.raw('GET', '/api/email/integration')]);
    _found = all['channels'] as Map<String, dynamic>;
    _email = email;
  }

  Record _of(String channel) => channel == 'email' ? _email : _found[channel] as Record? ?? const {};

  static String _handle(String channel, Record row) => [
        if (channel == 'email') row['emailAddress'],
        // TikTok keeps its follower count in the phone's place.
        if (channel != 'tiktok') row['phoneNumber'],
        row['wabaName'],
        row['businessName'],
      ].map(textOf).firstWhere((text) => text.isNotEmpty, orElse: () => '');

  Future<void> _open(String channel) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ChannelPage(channel: channel, inbox: widget.inbox)));
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => SectionFrame(
        section: widget.section,
        inbox: widget.inbox,
        onRefresh: load,
        children: bodyOr(() => [
              for (final MapEntry(key: channel, value: about) in _channels.entries)
                if (channelState(channel, _of(channel)['status'] == 'connected', widget.inbox.user) case final state when state != ChannelState.hidden) _card(channel, about, state),
            ]),
      );

  Widget _card(String channel, String about, ChannelState state) {
    final open = state == ChannelState.connected || state == ChannelState.ready;
    final handle = state == ChannelState.connected ? _handle(channel, _of(channel)) : '';
    return Panel(
      onTap: open ? () => _open(channel) : null,
      child: Row(spacing: 12, children: [
        Opacity(opacity: open ? 1 : .45, child: Image.asset('assets/channels/$channel.png', width: 36, height: 36, excludeFromSemantics: true)),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
            Text(channelNames[channel]!, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            Text(state == ChannelState.locked ? 'باقتك لا تدعم الربط مع هذه المنصة' : handle.isEmpty ? about : phoneOf(handle), style: const TextStyle(fontSize: 13, color: Brand.muted)),
            switch (state) { ChannelState.connected => goodPill('متصل'), ChannelState.ready => plainPill('غير متصل'), ChannelState.soon => warnPill('قريبًا'), _ => badPill('غير متاحة في باقتك') },
          ]),
        ),
        if (open) const Icon(Icons.chevron_right, color: Brand.muted),
      ]),
    );
  }
}

const _verification = {'verified': 'موثّق', 'pending': 'قيد المراجعة', 'rejected': 'مرفوض', 'not_verified': 'غير موثّق'};
const _nameStates = {'approved': 'معتمد من Meta', 'pending': 'قيد مراجعة Meta', 'declined': 'رُفض من Meta', 'expired': 'انتهت صلاحية الطلب', 'none': 'غير محدد'};
const _industries = {
  'OTHER': 'أخرى', 'AUTO': 'سيارات', 'BEAUTY': 'تجميل وعناية', 'APPAREL': 'ملابس وأزياء', 'EDU': 'تعليم', 'ENTERTAIN': 'ترفيه', 'EVENT_PLAN': 'تنظيم فعاليات', 'FINANCE': 'مالية ومصرفية',
  'GROCERY': 'بقالة وأغذية', 'GOVT': 'قطاع حكومي', 'HOTEL': 'فنادق وضيافة', 'HEALTH': 'صحة وطب', 'NONPROFIT': 'غير ربحي', 'PROF_SERVICES': 'خدمات مهنية', 'RETAIL': 'تجزئة وتسوق',
  'TRAVEL': 'سفر ونقل', 'RESTAURANT': 'مطاعم', 'NOT_A_BIZ': 'ليس نشاطًا تجاريًا',
};

/// One channel: its state, what can be done with it, and unlinking it.
class ChannelPage extends StatefulWidget {
  const ChannelPage({super.key, required this.channel, required this.inbox});

  final String channel;
  final InboxStore inbox;

  @override
  State<ChannelPage> createState() => _ChannelPageState();
}

class _ChannelPageState extends State<ChannelPage> with PageWork {
  late Record _row;

  /// WhatsApp's own cards; Meta may not answer, so each is optional.
  Record? _name;
  Record? _registration;
  Record? _verified;
  bool _paymentIssue = false;
  bool? _encrypted;

  String get _channel => widget.channel;
  String get _title => channelNames[_channel]!;
  String get _path => _channel == 'email' ? '/api/email/integration' : '/api/settings/integration?channel=$_channel';
  bool get _connected => _row['status'] == 'connected';

  Future<Record?> _maybe(String path, {bool raw = false}) async {
    try {
      return raw ? await widget.inbox.api.raw('GET', path) : await widget.inbox.api.data('GET', path) as Record?;
    } on ApiException {
      return null;
    }
  }

  @override
  Future<void> fetch() async {
    _row = await widget.inbox.api.raw('GET', _path);
    if (!_connected) return;
    if (_channel == 'whatsapp') {
      final [name, registration, verified, payment] = await Future.wait([
        _maybe('/api/whatsapp/display-name'),
        _maybe('/api/meta/whatsapp-registration'),
        _maybe('/api/whatsapp/business-verification'),
        _maybe('/api/whatsapp/payment-status', raw: true),
      ]);
      _name = name;
      _registration = registration;
      _verified = verified;
      _paymentIssue = payment?['hasIssue'] == true;
    }
    if (_channel == 'x') _encrypted = (await _maybe('/api/x/chat/status'))?['enabled'] as bool?;
  }

  Future<String?> _disconnect() async {
    // The same fields the dashboard empties; Meta's channels also forget their app, the others keep the keys typed by hand.
    await widget.inbox.api.raw('PATCH', _path, _channel == 'email'
        ? {'status': 'not_connected'}
        : {
            'reset': true, 'status': 'pending',
            for (final key in ['businessName', 'wabaName', 'phoneNumber', 'phoneNumberId', 'wabaId', 'accessToken', 'googleAccountId', 'googleLocationId', 'googleRefreshToken', if (const {'whatsapp', 'instagram', 'facebook'}.contains(_channel)) ...['appId', 'configId']]) key: '',
          });
    return 'تم فصل القناة';
  }

  Future<void> _edit() async {
    final keep = _connected ? 'محفوظ. اتركه فارغًا للاحتفاظ به.' : null;
    await openForm(
      context,
      widget.inbox.api,
      'بيانات $_title',
      _channel == 'telegram'
          ? [
              RecordField('accessToken', 'رمز البوت (Bot Token)', kind: FieldKind.secret, required: !_connected, read: (_) => '', hint: keep),
              const RecordField('wabaName', 'معرّف البوت', hint: 'مثل: my_store_bot'),
            ]
          : [
              RecordField('accessToken', 'مفتاح API من تقنيات', kind: FieldKind.secret, required: !_connected, read: (_) => '', hint: keep),
              const RecordField('phoneNumber', 'اسم المرسل المعتمد', required: true),
            ],
      (body) async {
        // An empty secret keeps the saved one on the server.
        final answer = await widget.inbox.api.raw('PATCH', _path, body);
        if (answer['status'] != 'connected') throw FormRefusal(textOf(answer['connectionMessage']).isEmpty ? 'لم يكتمل الربط. تحقق من البيانات.' : textOf(answer['connectionMessage']));
        return 'تم الربط';
      },
      row: _row,
      about: _channel == 'telegram' ? 'أنشئ بوتًا من BotFather في تيليجرام، ثم الصق رمزه هنا.' : 'من حسابك في تقنيات: مفتاح API واسم المرسل المعتمد لنشاطك.',
    );
    // Refused details were saved too.
    if (mounted) await load();
  }

  Future<void> _diagnose() => act(() async {
        final result = await widget.inbox.api.data('POST', '/api/meta/whatsapp-diagnose') as Record;
        if (mounted) {
          await showDialog<void>(
            context: context,
            builder: (context) => AlertDialog(
              scrollable: true,
              title: const Text('فحص ربط واتساب'),
              content: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
                for (final check in (result['checks'] as List).cast<Record>())
                  Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
                    switch (check['status']) {
                      'ok' => const Icon(Icons.check_circle, color: Brand.action, semanticLabel: 'سليم'),
                      'warn' => const Icon(Icons.warning_amber, color: Brand.noteText, semanticLabel: 'تنبيه'),
                      _ => const Icon(Icons.cancel, color: Brand.danger, semanticLabel: 'خلل'),
                    },
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(textOf(check['label']), style: const TextStyle(fontWeight: FontWeight.bold)), Text(textOf(check['detail']), style: const TextStyle(color: Brand.muted))])),
                  ]),
                Text(textOf(result['advice'])),
              ]),
              actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('إغلاق'))],
            ),
          );
        }
        return null;
      });

  Future<void> _profile() => act(() async {
        const path = '/api/meta/business-profile';
        final row = await widget.inbox.api.data('GET', path) as Record;
        final sites = listOf(row['websites']);
        if (!mounted) return null;
        await openForm(context, widget.inbox.api, 'الملف التجاري', const [
          RecordField('about', 'النبذة'),
          RecordField('description', 'الوصف', kind: FieldKind.lines),
          RecordField('address', 'العنوان'),
          RecordField('email', 'البريد', kind: FieldKind.email),
          RecordField('vertical', 'المجال', kind: FieldKind.choice, options: _industries),
          RecordField('site1', 'موقع النشاط 1'),
          RecordField('site2', 'موقع النشاط 2'),
        ], (body) async {
          await widget.inbox.api.data('POST', path, {
            for (final key in const ['about', 'description', 'address', 'email', 'vertical']) key: textOf(body[key]),
            'websites': [textOf(body['site1']), textOf(body['site2'])],
          });
          return null;
        }, row: {...row, 'site1': sites.firstOrNull ?? '', 'site2': sites.elementAtOrNull(1) ?? ''}, about: 'يظهر لعملائك عند فتح صفحة رقمك في واتساب.');
        return null;
      });

  Future<void> _picture() => act(() async {
        final picture = await pickPicture();
        if (picture == null) return null;
        await widget.inbox.api.data('POST', '/api/meta/business-profile', {'profilePictureDataUrl': picture});
        return 'تم تغيير الصورة';
      });

  Future<void> _rename() async {
    final saved = await openForm(context, widget.inbox.api, 'اسم العرض', const [RecordField('name', 'الاسم الجديد', required: true, initial: '')], (body) async {
      await widget.inbox.api.data('POST', '/api/whatsapp/display-name', {'name': textOf(body['name']).trim()});
      return 'أُرسل الاسم إلى Meta للمراجعة';
    }, about: 'تراجع Meta الاسم الجديد، عادةً خلال يومي عمل.');
    if (saved) await load();
  }

  Future<void> _applyName() => act(() async {
        try {
          await widget.inbox.api.raw('POST', '/api/whatsapp/display-name/apply', {});
          return 'تم تفعيل الاسم الجديد';
        } on ApiException catch (error) {
          // The number has a two-step code, which only its owner knows.
          if (error.status != 409 || !mounted) rethrow;
        }
        await _pin('/api/whatsapp/display-name/apply', 'تفعيل الاسم الجديد');
        return null;
      });

  Future<bool> _pin(String path, String title) => openForm(context, widget.inbox.api, title, const [RecordField('pin', 'رمز التحقق بخطوتين (6 أرقام)', kind: FieldKind.secret, required: true, initial: '')], (body) async {
        if (!RegExp(r'^\d{6}$').hasMatch(textOf(body['pin']))) throw FormRefusal('الرمز 6 أرقام.');
        await widget.inbox.api.raw('POST', path, body);
        return 'تم';
      });

  Future<void> _test() async {
    final templates = await _templates();
    if (!mounted) return;
    await openForm(context, widget.inbox.api, 'رسالة اختبار', [
      const RecordField('to', 'رقم المستلم', kind: FieldKind.phone, required: true, initial: ''),
      if (templates.isEmpty) const RecordField('message', 'نص الرسالة', kind: FieldKind.lines, required: true, initial: '') else RecordField('templateName', 'القالب', kind: FieldKind.choice, required: true, options: templates),
    ], (body) async {
      await widget.inbox.api.data('POST', '/api/meta/test-message', body);
      return 'أُرسلت رسالة الاختبار';
    }, about: 'تُرسل رسالة حقيقية من رقمك إلى هذا الرقم عند الضغط على «حفظ».');
  }

  Future<Map<String, String>> _templates() async {
    try {
      return {for (final template in await widget.inbox.api.approvedTemplates()) template.name: template.name};
    } on ApiException {
      return const {};
    }
  }

  @override
  Widget build(BuildContext context) => DetailFrame(title: _title, onRefresh: load, children: bodyOr(_sections));

  List<Widget> _sections() {
    final api = widget.inbox.api;
    final typed = _channel == 'telegram' || _channel == 'sms';
    final website = _channel == 'website';
    final code = '<script src="https://linklysa.io/widget.js" data-site-key="${_row['verifyToken']}" async></script>';
    return [
      InfoPanel(_connected || website ? 'القناة متصلة' : 'القناة غير متصلة', about: _connected || website || typed ? null : signInOnComputer, body: [
        if (_connected) ...[
          for (final (label, key) in [('الاسم', 'wabaName'), if (_channel != 'tiktok') (_channel == 'sms' ? 'اسم المرسل' : _channel == 'whatsapp' ? 'الرقم' : 'الحساب', 'phoneNumber'), ('البريد', 'emailAddress')])
            if (textOf(_row[key]).isNotEmpty) Fact(label, textOf(_row[key])),
        ],
      ], actions: [
        if (typed) (_connected ? 'تعديل البيانات' : 'ربط', Icons.link, busy ? null : _edit),
        if (_connected && !website)
          ('فصل القناة', Icons.link_off, busy ? null : () => act(_disconnect, ask: 'فصل $_title يوقف استقبال رسائلها وإرسالها حتى تربطها من جديد. هل تريد المتابعة؟', button: 'فصل القناة')),
      ]),
      if (website)
        InfoPanel('كود الموقع', about: 'الصق هذا الكود في موقعك قبل نهاية الصفحة لتظهر أداة المحادثة.', body: [SelectableText(code, textDirection: TextDirection.ltr, style: const TextStyle(fontSize: 13))], actions: [('نسخ الكود', Icons.copy, () => copyText(context, code))]),
      if (_connected && _channel == 'instagram')
        InfoPanel('تعليقات المنشورات', about: 'يجلب تعليقات آخر 7 أيام إلى المحادثات.', actions: [
          ('جلب التعليقات', Icons.sync, busy ? null : () => act(() => api.data('POST', '/api/instagram/sync-comments').then((result) => 'فُحص ${(result as Record)['posts'] ?? 0} منشور'))),
        ]),
      if (_connected && _channel == 'google_maps')
        InfoPanel('التقييمات', actions: [('مزامنة التقييمات', Icons.sync, busy ? null : () => act(() => api.raw('POST', '/api/google/reviews/sync').then((result) => 'تمت مزامنة ${result['synced'] ?? 0} تقييم')))]),
      if (_connected && _channel == 'x')
        InfoPanel('رسائل إكس', actions: [
          ('تحقق من الاستقبال اللحظي', Icons.bolt_outlined, busy ? null : () => act(() => api.raw('POST', '/api/x/realtime/setup').then((_) => 'الاستقبال اللحظي يعمل'))),
          if (_encrypted == true) ('مزامنة المشفّرة الآن', Icons.lock_outline, busy ? null : () => act(() => api.data('POST', '/api/x/chat/sync').then((_) => 'تمت المزامنة'))),
          if (_encrypted == false && widget.inbox.user.isOwner) ('تفعيل الرسائل المشفّرة', Icons.lock_outline, busy ? null : () => act(() => api.data('POST', '/api/x/chat/enable').then((_) => 'تم التفعيل'))),
        ]),
      if (_connected && _channel == 'whatsapp') ..._whatsapp(),
    ];
  }

  List<Widget> _whatsapp() {
    final owner = widget.inbox.user.isOwner;
    final asked = textOf(_name?['requestedName']);
    final askedState = textOf(_name?['requestedStatus']);
    final waiting = asked.isNotEmpty && asked != _name?['verifiedName'] && askedState != 'none';
    final registration = _registration?['status'];
    return [
      InfoPanel('أدوات الرقم', actions: [
        ('فحص الربط', Icons.health_and_safety_outlined, busy ? null : _diagnose),
        ('الملف التجاري', Icons.storefront_outlined, busy ? null : _profile),
        ('صورة الملف', Icons.image_outlined, busy ? null : _picture),
        ('رسالة اختبار', Icons.send_outlined, busy ? null : _test),
      ]),
      if (_paymentIssue) const InfoPanel('بطاقة الدفع في Meta', about: 'تعذر الدفع لحسابك في Meta، وقد يتوقف إرسال الرسائل. حدّث طريقة الدفع من حسابك في Meta.'),
      if (registration == 'failed' || registration == 'pending')
        InfoPanel('تسجيل الرقم لدى Meta', pills: [badPill('غير مكتمل')], about: textOf(_registration!['message']), actions: [
          if (owner) ('إعادة المحاولة', Icons.refresh, busy ? null : () => act(() => widget.inbox.api.data('POST', '/api/meta/whatsapp-registration').then((result) => textOf((result as Record)['message'])))),
          if (owner)
            ('التسجيل برمز التحقق', Icons.pin_outlined, busy ? null : () async {
              if (await _pin('/api/meta/whatsapp-register', 'تسجيل الرقم')) await load();
            }),
        ]),
      if (_name != null)
        InfoPanel('اسم العرض', pills: [
          if (_name!['status'] == 'approved') goodPill(_nameStates['approved']!) else warnPill(_nameStates[_name!['status']] ?? 'غير محدد'),
        ], body: [
          Fact('الاسم الحالي', textOf(_name!['verifiedName']).isEmpty ? 'لا يوجد اسم معتمد بعد' : textOf(_name!['verifiedName'])),
          if (waiting) Fact('الاسم المطلوب', '$asked (${_nameStates[askedState] ?? askedState})'),
        ], actions: [
          if (waiting && askedState == 'approved') ('تفعيل الاسم الجديد', Icons.check, busy ? null : _applyName),
          if (!(waiting && askedState == 'pending')) ('طلب اسم جديد', Icons.edit_outlined, busy ? null : _rename),
        ]),
      if (_verified != null)
        InfoPanel('التوثيق التجاري', pills: [
          if (_verified!['state'] == 'verified') goodPill('موثّق') else plainPill(_verification[_verified!['state']] ?? 'لا تتوفر الحالة'),
        ], about: _verified!['state'] == 'verified' ? null : 'يُرفع التوثيق من حسابك في Meta، والمراجعة تأخذ عادةً من يوم إلى عدة أيام عمل.', actions: [
          if (_verified!['state'] != 'verified' && textOf(_verified!['url']).isNotEmpty) ('نسخ رابط صفحة التوثيق', Icons.copy, () => copyText(context, textOf(_verified!['url']))),
        ]),
    ];
  }
}
