import 'dart:convert';

import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'inbox_store.dart';
import 'menu.dart';
import 'records.dart';
import 'theme.dart';

/// A picture from the phone, small enough for the server, as the text the API takes. Null when none was chosen.
Future<String?> pickPicture() async {
  final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 640, maxHeight: 640, imageQuality: 85);
  if (file == null) return null;
  final bytes = await file.readAsBytes();
  final type = bytes.length > 3 && bytes[0] == 0x89 && bytes[1] == 0x50 ? 'png' : bytes.length > 3 && bytes[0] == 0x52 && bytes[1] == 0x49 ? 'webp' : 'jpeg';
  return 'data:image/$type;base64,${base64Encode(bytes)}';
}

/// The workspace's name, logo and colour.
class BrandingPage extends StatefulWidget {
  const BrandingPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<BrandingPage> createState() => _BrandingPageState();
}

class _BrandingPageState extends State<BrandingPage> with PageWork {
  static const _path = '/api/settings/branding';
  late Record _brand;

  @override
  Future<void> fetch() async => _brand = await widget.inbox.api.data('GET', _path) as Record;

  /// The server's own default is an address, which it does not take back as a logo.
  String get _logo => textOf(_brand['logoDataUrl']).startsWith('data:') ? textOf(_brand['logoDataUrl']) : '';

  Future<String?> _save(Map<String, Object?> change) async {
    await widget.inbox.api.data('PATCH', _path, {'name': _brand['name'], 'logoDataUrl': _logo, 'color': _brand['color'], ...change});
    return 'تم الحفظ';
  }

  Future<void> _edit() async {
    final saved = await openForm(context, widget.inbox.api, 'الاسم واللون', const [
      RecordField('name', 'اسم العلامة', required: true, hint: 'حتى 60 حرفًا'),
      RecordField('color', 'اللون الأساسي', kind: FieldKind.color),
    ], _save, row: _brand);
    if (saved) await load();
  }

  @override
  Widget build(BuildContext context) => SectionFrame(
        section: widget.section,
        inbox: widget.inbox,
        onRefresh: load,
        children: bodyOr(() => [
              Panel(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 10, children: [
                  Row(spacing: 12, children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: SizedBox.square(
                        dimension: 64,
                        child: _logo.isEmpty
                            ? Image.asset('assets/icon.png', semanticLabel: 'الشعار')
                            : Image.memory(base64Decode(_logo.split(',').last), fit: BoxFit.contain, semanticLabel: 'الشعار', gaplessPlayback: true, errorBuilder: (_, _, _) => const Icon(Icons.broken_image_outlined)),
                      ),
                    ),
                    Expanded(child: Text(textOf(_brand['name']), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
                  ]),
                  Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    const Text('اللون الأساسي', style: TextStyle(color: Brand.muted)),
                    CircleAvatar(radius: 11, backgroundColor: colorOf(textOf(_brand['color']))),
                    Text(textOf(_brand['color']), textDirection: TextDirection.ltr),
                  ]),
                  Wrap(spacing: 4, children: [
                    TextButton.icon(onPressed: busy ? null : _edit, icon: const Icon(Icons.edit_outlined, size: 18), label: const Text('تعديل الاسم واللون')),
                    TextButton.icon(
                      onPressed: busy
                          ? null
                          : () => act(() async {
                                final picture = await pickPicture();
                                return picture == null ? null : _save({'logoDataUrl': picture});
                              }),
                      icon: const Icon(Icons.image_outlined, size: 18),
                      label: const Text('تغيير الشعار'),
                    ),
                    TextButton.icon(
                      onPressed: busy ? null : () => act(() => _save({'name': '', 'logoDataUrl': '', 'color': ''}), ask: 'يرجع الاسم والشعار واللون إلى Linkly. هل تريد المتابعة؟', button: 'استرجاع'),
                      icon: const Icon(Icons.restart_alt, size: 18),
                      label: const Text('استرجاع الافتراضي'),
                    ),
                  ]),
                ]),
              ),
            ]),
      );
}

const _aiProviders = {'gemini': 'Gemini', 'openai': 'OpenAI', 'anthropic': 'Anthropic', 'openrouter': 'OpenRouter', 'deepseek': 'DeepSeek'};
const _aiTones = {
  'saudi_colloquial': ('سعودي عامي', 'هلا والله، أبشر، حياك الله'),
  'saudi_plain': ('سعودي عادي (لهجة بيضاء)', 'كلام واضح يفهمه الجميع بلمسة سعودية خفيفة'),
  'formal': ('رسمي (فصحى مبسّطة)', 'أهلًا وسهلًا بكم، يسعدنا خدمتكم'),
  'friendly_brief': ('ودّي ومختصر', 'رسائل قصيرة جدًا وبسيطة'),
};
const _aiOperations = {
  'reply': 'اقتراح رد', 'rewrite': 'إعادة صياغة', 'correct': 'تصحيح', 'translate': 'ترجمة', 'summarize': 'تلخيص',
  'sentiment': 'تحليل المشاعر', 'next_step': 'الخطوة التالية', 'transcribe': 'تفريغ صوتي', 'classify': 'تصنيف', 'analyze': 'تحليل',
};

/// The model Linkly's own assistant uses (lib/ai-economy.ts).
const _economyModel = 'gemini-3.5-flash-lite';

/// The assistant: on or off, whose key, how it speaks, and what it used.
class AiPage extends StatefulWidget {
  const AiPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<AiPage> createState() => _AiPageState();
}

class _AiPageState extends State<AiPage> with PageWork {
  static const _path = '/api/ai/settings';
  late Record _data;
  late Record _settings;

  bool get _hasKey => _settings['hasKey'] == true;
  bool get _managed => _settings['managedAvailable'] == true;
  bool get _on => _settings['enabled'] == true;

  @override
  Future<void> fetch() async {
    if (!widget.inbox.user.isOwner) return;
    _data = await widget.inbox.api.data('GET', _path) as Record;
    _settings = _data['settings'] as Record;
  }

  Map<String, Object?> _body(Map<String, Object?> change) => {
        for (final key in const ['provider', 'model', 'enabled', 'prompt', 'dailyLimit', 'monthlyLimit', 'inputRate', 'outputRate']) key: _settings[key],
        'apiKey': '',
        ...change,
      };

  /// Linkly's own assistant, which also forgets a saved key.
  Future<String?> _saveManaged(bool on) async {
    await widget.inbox.api.data('PUT', _path, _body({'provider': 'gemini', 'model': _economyModel, 'enabled': on, 'useManaged': true, 'dailyLimit': _settings['managedDailyLimit'], 'monthlyLimit': _settings['managedMonthlyLimit']}));
    return on ? 'تم تفعيل مساعد AI' : 'تم إيقاف مساعد AI';
  }

  Future<String?> _switch(bool on) async {
    if (!_hasKey) return _saveManaged(on);
    await widget.inbox.api.data('PUT', _path, _body({'enabled': on}));
    return on ? 'تم تفعيل مساعد AI' : 'تم إيقاف مساعد AI';
  }

  Future<void> _editKey() async {
    final saved = await openForm(context, widget.inbox.api, 'مفتاحك الخاص', [
      const RecordField('enabled', 'تفعيل مساعد الموظف', kind: FieldKind.toggle),
      const RecordField('provider', 'المزود', kind: FieldKind.choice, options: _aiProviders, required: true),
      const RecordField('model', 'معرّف الموديل', required: true, hint: 'عند تغيير المزود اكتب موديلًا يخصه ومفتاحه الجديد.'),
      RecordField('apiKey', 'مفتاح API', kind: FieldKind.secret, initial: '', hint: _hasKey ? 'محفوظ. اتركه فارغًا للاحتفاظ به.' : null),
    ], (body) async {
      final sameProvider = body['provider'] == _settings['provider'];
      if (body['enabled'] == true && textOf(body['apiKey']).trim().isEmpty && !(_hasKey && sameProvider) && !_managed) return _refuse('أدخل مفتاح API أولًا.');
      await widget.inbox.api.data('PUT', _path, _body({...body, 'apiKey': textOf(body['apiKey']).trim(), 'model': textOf(body['model']).trim(), if (!sameProvider) 'inputRate': null, if (!sameProvider) 'outputRate': null}));
      return null;
    }, row: _settings);
    if (saved) await load();
  }

  Future<void> _editPrompt() async {
    final saved = await openForm(context, widget.inbox.api, 'تعليمات أسلوب الرد', const [RecordField('prompt', 'التعليمات', kind: FieldKind.lines, hint: 'حتى 4000 حرف')], (body) async {
      await widget.inbox.api.data('PUT', _path, _body(body));
      return null;
    }, row: _settings);
    if (saved) await load();
  }

  @override
  Widget build(BuildContext context) => SectionFrame(
        section: widget.section,
        inbox: widget.inbox,
        onRefresh: load,
        children: widget.inbox.user.isOwner ? bodyOr(_panels) : const [Empty('إعدادات المساعد متاحة لمالك الحساب.')],
      );

  List<Widget> _panels() {
    final summary = _data['summary'] as Record?;
    final usable = _hasKey || (_managed && (_settings['managedReady'] == true || _on));
    return [
      Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 6, children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('مساعد AI', style: TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(_hasKey ? 'يعمل بمفتاحك من ${_aiProviders[_settings['provider']] ?? _settings['provider']}' : _managed ? 'مشمول في باقتك، بدون مفتاح منك' : 'أضف مفتاح API ليعمل'),
            value: _on,
            onChanged: busy || !usable ? null : (on) => act(() => _switch(on)),
          ),
          if (_managed && !_hasKey) Text('الحد ${_settings['managedDailyLimit']} يوميًا و${_settings['managedMonthlyLimit']} شهريًا.', style: const TextStyle(color: Brand.muted)),
          if (_managed && !_hasKey && _settings['managedReplies'] == true) const Text('يردّ أيضًا على عملائك ضمن هذا الحد.', style: TextStyle(color: Brand.muted)),
          if (_managed && _settings['managedReady'] != true) const Text('لم تكتمل إعدادات خادم المساعد بعد. تواصل مع إدارة المنصة.', style: TextStyle(color: Brand.danger)),
          Wrap(spacing: 4, children: [
            TextButton.icon(onPressed: busy ? null : _editKey, icon: const Icon(Icons.key_outlined, size: 18), label: const Text('مفتاحك الخاص')),
            TextButton.icon(onPressed: busy ? null : _editPrompt, icon: const Icon(Icons.edit_note, size: 18), label: const Text('تعليمات أسلوب الرد')),
            if (_managed && _hasKey)
              TextButton.icon(
                onPressed: busy || _settings['managedReady'] != true ? null : () => act(() => _saveManaged(true), ask: 'سيُحذف مفتاح المزود المحفوظ وتنتقل إلى المساعد المُدار. متابعة؟', button: 'حذف المفتاح والانتقال'),
                icon: const Icon(Icons.swap_horiz, size: 18),
                label: const Text('استخدام مساعد Linkly'),
              ),
          ]),
        ]),
      ),
      InfoPanel('أسلوب ردّ المساعد على عملائك', about: 'يُطبَّق على ردوده للعملاء وعلى الردود المقترحة، ولا يغيّر الحقائق التي يعتمد عليها.', body: [
        for (final MapEntry(key: tone, value: (label, hint)) in _aiTones.entries)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(_settings['tone'] == tone ? Icons.radio_button_checked : Icons.radio_button_off, color: Brand.action),
            title: Text(label),
            subtitle: Text(hint),
            selected: _settings['tone'] == tone,
            enabled: !busy,
            onTap: _settings['tone'] == tone ? null : () => act(() => widget.inbox.api.data('PUT', '/api/ai/tone', {'tone': tone}).then((_) => 'تم حفظ أسلوب الرد')),
          ),
      ]),
      if (summary != null)
        InfoPanel('الاستخدام في آخر 30 يومًا', body: [
          Fact('الطلبات', textOf(summary['total'])),
          Fact('نسبة النجاح', summary['successRate'] == null ? 'غير متاح' : '${summary['successRate']}%'),
          Fact('اليوم', textOf(_data['dailyUsed'])),
          Fact('هذا الشهر', textOf(_data['monthlyUsed'])),
          Fact('حُوّلت للموظف', textOf(summary['handoff'])),
          Fact('الرد الآلي للعملاء', textOf(summary['autoReply'])),
          Fact('مساعد الموظفين', textOf(summary['employee'])),
          Fact('التكلفة التقديرية بالدولار', ((summary['costUsd'] as num?) ?? 0).toStringAsFixed(4)),
        ]),
      if ((_data['events'] as List? ?? const []).isNotEmpty)
        InfoPanel('آخر الطلبات', body: [
          for (final row in (_data['events'] as List).cast<Record>().take(20)) Fact(whenOf(row['createdAt']), '${_aiOperations[row['operation']] ?? row['operation']}، ${_aiProviders[row['provider']] ?? row['provider']}'),
        ]),
    ];
  }
}

/// Keeps the form open and says why.
Never _refuse(String reason) => throw FormRefusal(reason);

const _events = {
  'message.received': 'استلام رسالة',
  'conversation.closed': 'إغلاق محادثة',
  'lead.created': 'عميل محتمل جديد',
  'appointment.booked': 'حجز موعد (العيادة)',
  'appointment.updated': 'تغيير موعد (العيادة)',
  'order.created': 'طلب جديد (معارض السيارات)',
  'order.updated': 'تغيير طلب (معارض السيارات)',
};

/// API keys, webhooks and the CRM link.
class DevelopersPage extends StatefulWidget {
  const DevelopersPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<DevelopersPage> createState() => _DevelopersPageState();
}

class _DevelopersPageState extends State<DevelopersPage> with PageWork {
  late List<Record> _keys;
  late List<Record> _hooks;
  late Record _crm;
  late Record _people;

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    final [keys, hooks, crm, people] = await Future.wait([for (final path in const ['keys', 'webhooks', 'crm-ai', 'crm-employees']) api.data('GET', '/api/developer/$path')]);
    _keys = (keys as List).cast<Record>();
    _hooks = (hooks as List).cast<Record>();
    _crm = crm as Record;
    _people = people as Record;
  }

  /// The server never shows it again, so it stays until the person closes it.
  Future<void> _showOnce(String title, String secret) => showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
            const Text('انسخه الآن، لن يظهر مرة أخرى.'),
            SelectableText(secret, textDirection: TextDirection.ltr),
          ]),
          actions: [
            TextButton(onPressed: () => copyText(context, secret), child: const Text('نسخ')),
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('تم')),
          ],
        ),
      );

  Future<void> _create(String title, String path, List<RecordField> fields, String secretKey, String secretTitle) async {
    String? secret;
    final saved = await openForm(context, widget.inbox.api, title, fields, (body) async {
      secret = textOf((await widget.inbox.api.data('POST', path, body) as Record)[secretKey]);
      return null;
    });
    if (!saved) return;
    if (mounted && secret!.isNotEmpty) await _showOnce(secretTitle, secret!);
    await load();
  }

  Future<void> _link() async {
    final saved = await openForm(context, widget.inbox.api, 'ربط موظف CRM', [
      const RecordField('externalId', 'رقم الموظف في نظام CRM', required: true),
      RecordField('employeeId', 'الموظف في Linkly', kind: FieldKind.choice, required: true, options: {for (final row in (_people['employees'] as List).cast<Record>()) textOf(row['id']): textOf(row['name'])}),
    ], (body) async {
      await widget.inbox.api.data('PUT', '/api/developer/crm-employees', body);
      return null;
    });
    if (saved) await load();
  }

  @override
  Widget build(BuildContext context) => SectionFrame(section: widget.section, inbox: widget.inbox, onRefresh: load, children: bodyOr(_sections));

  Widget _title(String text) => Padding(padding: const EdgeInsets.fromLTRB(4, 14, 4, 2), child: Semantics(header: true, child: Text(text, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold))));

  Widget _add(String label, VoidCallback run) => Align(alignment: AlignmentDirectional.centerStart, child: TextButton.icon(onPressed: busy ? null : run, icon: const Icon(Icons.add, size: 18), label: Text(label)));

  List<Widget> _sections() {
    final api = widget.inbox.api;
    final owner = widget.inbox.user.isOwner;
    final names = {for (final row in (_people['employees'] as List).cast<Record>()) row['id']: textOf(row['name'])};
    final crmOn = _crm['enabled'] == true;
    Widget crmSwitch(String key, String title, String about, {bool needsCrm = true}) => SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(title),
          subtitle: Text(about),
          value: _crm[key] == true,
          onChanged: busy || !owner || (needsCrm && !crmOn) ? null : (on) => act(() => api.data('PUT', '/api/developer/crm-ai', {key: on}).then((_) => 'تم الحفظ')),
        );
    return [
      _title('مفاتيح API'),
      _add('مفتاح جديد', () => _create('مفتاح جديد', '/api/developer/keys', const [RecordField('name', 'اسم المفتاح', required: true, hint: 'مثل: نظام المخزون')], 'rawKey', 'مفتاح API الجديد')),
      if (_keys.isEmpty) const Empty('لا توجد مفاتيح بعد'),
      for (final row in _keys)
        InfoPanel(textOf(row['name']), body: [
          Text('${row['keyPrefix']}…', textDirection: TextDirection.ltr, style: const TextStyle(color: Brand.muted)),
          Fact('أُنشئ', dateOf(row['createdAt'])),
          Fact('آخر استخدام', textOf(row['lastUsedAt']).isEmpty ? 'لم يُستخدم' : dateOf(row['lastUsedAt'])),
        ], actions: [
          ('إلغاء المفتاح', Icons.block, busy ? null : () => act(() => api.data('DELETE', '/api/developer/keys/${row['id']}').then((_) => 'تم إلغاء المفتاح'), ask: 'إلغاء هذا المفتاح؟ لن يعمل بعد الآن.', button: 'إلغاء المفتاح')),
        ]),
      _title('Webhooks'),
      _add('Webhook جديد', () => _create('Webhook جديد', '/api/developer/webhooks', const [RecordField('url', 'الرابط', required: true, hint: 'يبدأ بـ https'), RecordField('events', 'الأحداث', kind: FieldKind.multi, options: _events)], 'secret', 'رمز التحقق من التوقيع')),
      if (_hooks.isEmpty) const Empty('لا توجد Webhooks بعد'),
      for (final row in _hooks)
        InfoPanel(textOf(row['url']), pills: [row['active'] == true ? goodPill('مفعّل') : plainPill('متوقف')], body: [
          Text(listOf(row['events']).map((event) => _events[event] ?? event).join('، '), style: const TextStyle(color: Brand.muted)),
        ], actions: [
          (row['active'] == true ? 'إيقاف' : 'تفعيل', Icons.power_settings_new, busy ? null : () => act(() => api.data('PATCH', '/api/developer/webhooks/${row['id']}', {'active': row['active'] != true}).then((_) => 'تم الحفظ'))),
          ('السجل', Icons.history, () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _Deliveries(inbox: widget.inbox, id: textOf(row['id']))))),
        ]),
      _title('نظام CRM'),
      Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          crmSwitch('enabled', 'ردّ المساعد على عملاء CRM', 'يتولى المساعد محادثات العملاء القادمين من نظامك.', needsCrm: false),
          if (crmOn && _crm['aiReady'] != true) const Text('المساعد غير مفعّل بعد. فعّله من إعدادات مساعد AI.', style: TextStyle(color: Brand.danger)),
          crmSwitch('platformLeads', 'عملاء المنصات الإعلانية', 'يردّ أيضًا على عملاء نماذج الإعلانات.'),
          crmSwitch('inquiries', 'الاستفسارات', 'يردّ أيضًا على من يراسلك باستفسار.'),
          if (!owner) const Text('التغيير متاح لمالك الحساب.', style: TextStyle(color: Brand.muted)),
        ]),
      ),
      if (owner) _add('ربط موظف', _link),
      for (final row in (_people['mappings'] as List).cast<Record>())
        InfoPanel(names[row['employeeId']] ?? 'موظف محذوف', body: [Fact('رقمه في CRM', textOf(row['externalId']))], actions: [
          if (owner) ('إلغاء الربط', Icons.link_off, busy ? null : () => act(() => api.data('DELETE', '/api/developer/crm-employees', {'externalId': row['externalId']}).then((_) => 'تم إلغاء الربط'), ask: 'إلغاء ربط هذا الموظف؟', button: 'إلغاء الربط')),
        ]),
      _title('التوثيق'),
      InfoPanel('عنوان الواجهة', body: const [Text('https://linklysa.io/api/v1', textDirection: TextDirection.ltr)], actions: [
        ('نسخ العنوان', Icons.copy, () => copyText(context, 'https://linklysa.io/api/v1')),
        ('نسخ رابط التوثيق', Icons.menu_book_outlined, () => copyText(context, 'https://linklysa.io/developers')),
      ]),
    ];
  }
}

class _Deliveries extends StatefulWidget {
  const _Deliveries({required this.inbox, required this.id});

  final InboxStore inbox;
  final String id;

  @override
  State<_Deliveries> createState() => _DeliveriesState();
}

class _DeliveriesState extends State<_Deliveries> with PageWork {
  late List<Record> _rows;

  @override
  Future<void> fetch() async => _rows = (await widget.inbox.api.data('GET', '/api/developer/webhooks/${widget.id}/deliveries') as List).cast<Record>();

  @override
  Widget build(BuildContext context) => DetailFrame(
        title: 'سجل الإرسال',
        onRefresh: load,
        children: bodyOr(() => [
              if (_rows.isEmpty) const Empty('لم يُرسل شيء بعد'),
              for (final row in _rows)
                InfoPanel(_events[row['event']] ?? textOf(row['event']), pills: [row['success'] == true || row['success'] == 1 ? goodPill('وصل') : badPill('فشل')], body: [
                  if (row['httpStatus'] != null) Fact('رد الخادم', textOf(row['httpStatus'])),
                  Fact('الوقت', whenOf(row['createdAt'])),
                ]),
            ]),
      );
}
