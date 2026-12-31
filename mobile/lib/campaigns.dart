import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'leads_screen.dart' show money;
import 'menu.dart';
import 'records.dart';
import 'theme.dart';

Future<Map<String, String>> approvedTemplates(Api api) async => {
      for (final row in (await api.data('GET', '/api/templates') as List).cast<Record>())
        if (row['status'] == 'معتمد') textOf(row['name']): textOf(row['name']),
    };
Future<Map<String, String>> _segments(Api api) async => {
      for (final row in (await api.data('GET', '/api/segments') as List).cast<Record>()) textOf(row['id']): '${textOf(row['name'])} (${row['recipientCount'] ?? 0})',
    };
Future<Map<String, String>> _tagNames(Api api) async => {for (final row in (await api.data('GET', '/api/tags') as List).cast<Record>()) textOf(row['name']): textOf(row['name'])};
Future<Map<String, String>> _teamNames(Api api) async => {for (final row in (await api.data('GET', '/api/teams') as List).cast<Record>()) textOf(row['name']): textOf(row['name'])};
Future<Map<String, String>> _employeeNames(Api api) async => {for (final name in await api.employeeNames()) name: name};

Future<void> _push(BuildContext context, Widget page) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));

/// The server reads a time without a zone as Riyadh's.
const _scheduled = RecordField('scheduledAt', 'موعد الإرسال (بتوقيت السعودية)', kind: FieldKind.dateTime, required: true, when: _isScheduled);
bool _isScheduled(Map<String, Object?> values) => values['scheduled'] == true;

Future<bool> newCampaign(BuildContext context, InboxStore inbox) => openForm(
      context,
      inbox.api,
      'حملة جديدة',
      [
        const RecordField('name', 'اسم الحملة', required: true),
        const RecordField('templateName', 'القالب المعتمد', kind: FieldKind.choice, loadOptions: approvedTemplates, required: true),
        const RecordField('picture', 'صورة أعلى الرسالة', kind: FieldKind.image, hint: 'فقط إذا كان القالب فيه صورة'),
        const RecordField('audienceMode', 'الجمهور', kind: FieldKind.choice, options: {'segment': 'تقسيم محفوظ', 'paste': 'أرقام ألصقها'}, initial: 'segment'),
        RecordField('segmentId', 'التقسيم', kind: FieldKind.choice, loadOptions: _segments, required: true, when: (values) => values['audienceMode'] == 'segment'),
        RecordField('pastedNumbers', 'الأرقام', kind: FieldKind.lines, required: true, hint: 'رقم في كل سطر', when: (values) => values['audienceMode'] == 'paste'),
        const RecordField('scheduled', 'إرسال في موعد لاحق', kind: FieldKind.toggle, initial: false),
        _scheduled,
        const RecordField('recurring', 'تكرار الحملة', kind: FieldKind.toggle, initial: false),
        RecordField('recurrenceIntervalDays', 'كل كم يوم', kind: FieldKind.choice, options: const {'1': 'كل يوم', '7': 'كل أسبوع', '14': 'كل أسبوعين', '30': 'كل 30 يومًا'}, initial: '7', when: (values) => values['recurring'] == true),
        RecordField('recurrenceEndAt', 'تنتهي في (اختياري)', kind: FieldKind.date, when: (values) => values['recurring'] == true),
        const RecordField('description', 'وصف الحملة'),
      ],
      (body) async {
        final api = inbox.api;
        final pasted = body['audienceMode'] == 'paste';
        final int count;
        if (pasted) {
          final answer = await api.form('/api/campaigns/preview-recipients', {'pastedNumbers': textOf(body['pastedNumbers'])}) as Map;
          count = (answer['count'] as num).toInt() - (answer['unreachableCount'] as num? ?? 0).toInt();
          if (count <= 0) throw FormRefusal('لا يوجد رقم صحيح عليه واتساب بين الأرقام الملصوقة.');
        } else {
          count = ((await api.data('GET', '/api/segments') as List).cast<Record>().where((row) => row['id'] == body['segmentId']).firstOrNull?['recipientCount'] as num? ?? 0).toInt();
        }
        final later = body['scheduled'] == true;
        if (!context.mounted || !await confirm(context, later ? 'جدولة الحملة في ${textOf(body['scheduledAt']).replaceFirst('T', ' ')}؟ عدد الأرقام: $count.' : 'إرسال الحملة الآن؟ عدد الأرقام: $count، ويُخصم الإرسال من رصيد الرسائل.', later ? 'جدولة' : 'إرسال')) {
          throw FormRefusal('لم تُرسل الحملة.');
        }
        final answer = await api.form(
          '/api/campaigns',
          {
            for (final key in ['name', 'templateName', 'audienceMode', 'recurrenceIntervalDays', 'description']) key: textOf(body[key]),
            'scheduled': '$later',
            'scheduledAt': later ? textOf(body['scheduledAt']) : '',
            'recurring': '${body['recurring'] == true}',
            'recurrenceEndAt': body['recurring'] == true ? textOf(body['recurrenceEndAt']) : '',
            if (pasted) 'pastedNumbers': textOf(body['pastedNumbers']) else 'segmentId': textOf(body['segmentId']),
          },
          picture: textOf(body['picture']),
        ) as Map;
        return textOf(answer['balanceWarning']).isEmpty ? (later ? 'جُدولت الحملة' : 'بدأ إرسال الحملة') : textOf(answer['balanceWarning']);
      },
    );

List<RecordAction> campaignTools(InboxStore inbox) => [
      RecordAction('الرصيد', Icons.account_balance_wallet_outlined, (context, inbox) => _push(context, BalancePage(api: inbox.api))),
      RecordAction('المتكررة', Icons.repeat, (context, inbox) => _push(context, RecordPage(section: const AppSection('campaigns', 'الحملات المتكررة', Icons.repeat, inside: true), spec: _recurring, inbox: inbox))),
    ];

List<RecordAction> campaignActions(Record row) {
  final path = '/api/campaigns/${row['id']}';
  Future<void> change(InboxStore inbox, Map<String, Object?> body) => inbox.api.data('PATCH', path, body);
  final status = row['status'];
  final failed = (row['stats'] as Map?)?['failed'] as num? ?? 0;
  return [
    if (status != 'مجدولة') RecordAction('التقرير', Icons.bar_chart, (context, inbox) => _push(context, CampaignReportPage(api: inbox.api, id: textOf(row['id']), name: textOf(row['name'])))),
    if (status == 'مجدولة') ...[
      RecordAction('إرسال الآن', Icons.send_outlined, (_, inbox) => change(inbox, {'sendNow': true}), confirm: 'إرسال حملة «${row['name']}» الآن؟ عدد الأرقام: ${row['total'] ?? 0}.', done: 'بدأ إرسال الحملة'),
      RecordAction('تغيير الموعد', Icons.event_outlined, (context, inbox) async {
        await openForm(context, inbox.api, 'موعد الحملة', const [RecordField('scheduledAt', 'الموعد الجديد (بتوقيت السعودية)', kind: FieldKind.dateTime, required: true)], (body) async {
          await change(inbox, {'scheduledAt': body['scheduledAt']});
          return 'تغيّر الموعد';
        });
      }),
    ],
    if (status == 'ملغاة') RecordAction('استئناف', Icons.play_circle_outline, (_, inbox) => change(inbox, {'status': 'قيد الإرسال'}), confirm: 'استئناف حملة «${row['name']}»؟ تُرسل الرسائل المتبقية الآن.', done: 'استُؤنفت الحملة'),
    if (failed > 0 && status != 'مجدولة' && status != 'قيد الإرسال') RecordAction('إعادة الإرسال لمن لم تصلهم', Icons.refresh, (context, inbox) => resendCampaign(context, inbox.api, textOf(row['id']))),
    RecordAction('نسخ الحملة', Icons.copy_all_outlined, (_, inbox) => inbox.api.data('POST', '$path/duplicate'), done: 'أُنشئت نسخة لم تُرسل بعد'),
  ];
}

/// The failures worth another try (lib/campaign-resend-reasons.ts); the server refuses the others.
const _reasons = {'payment_issue': 'مشكلة في الدفع لدى Meta', 'rate_limit': 'ضغط مؤقت على الإرسال', 'insufficient_balance': 'الرصيد لم يكفِ', 'meta_limit': 'حد Meta للرسائل التسويقية', 'other': 'أسباب أخرى'};

Future<void> resendCampaign(BuildContext context, Api api, String id) async {
  final path = '/api/campaigns/$id/resend';
  final summary = await api.data('GET', path) as Map;
  final counts = {for (final row in (summary['reasons'] as List).cast<Record>()) if (_reasons.containsKey(row['key']) && row['count'] != 0) textOf(row['key']): (row['count'] as num).toInt()};
  if (!context.mounted) return;
  if (counts.isEmpty) return showMessage(context, 'لا توجد أرقام تنفع معها إعادة الإرسال');
  await openForm(
    context,
    api,
    'إعادة الإرسال',
    [
      RecordField('reasons', 'أعد الإرسال لمن فشلت رسالته بسبب', kind: FieldKind.multi, options: {for (final MapEntry(:key, :value) in counts.entries) key: '${_reasons[key]} ($value)'}, initial: [for (final key in counts.keys) if (key != 'other' && key != 'meta_limit') key]),
      const RecordField('limit', 'العدد', kind: FieldKind.choice, options: {'0': 'الكل', '500': '500 رقم', '1000': '1000 رقم', '5000': '5000 رقم'}, initial: '0'),
    ],
    (body) async {
      final answer = await api.data('POST', path, {'reasons': listOf(body['reasons']), 'limit': int.parse(textOf(body['limit']))}) as Map;
      return 'بدأت إعادة الإرسال. عدد الأرقام: ${answer['queued']}';
    },
    about: 'رصيدك ${money(summary['balance'] as num? ?? 0)} رسالة. كل رسالة تصل تُخصم من الرصيد.',
  );
}

final _recurring = RecordSpec(
  path: '/api/campaigns/recurring',
  canAdd: false,
  empty: 'لا توجد حملات متكررة',
  title: (row) => textOf(row['name']),
  pills: (row, _) => [row['status'] == 'نشطة' ? goodPill('نشطة') : plainPill(textOf(row['status']))],
  details: (row, _) => [('تتكرر', 'كل ${row['intervalDays']} يوم'), ('الموعد القادم', whenOf(row['nextRunAt'])), ('تنتهي', dateOf(row['endAt'])), ('أُرسلت', '${row['occurrences'] ?? 0} مرة')],
  actions: (row, _) => [
    if (row['status'] == 'نشطة' || row['status'] == 'متوقفة')
      RecordAction(row['status'] == 'نشطة' ? 'إيقاف' : 'تشغيل', row['status'] == 'نشطة' ? Icons.pause_circle_outline : Icons.play_circle_outline,
          (_, inbox) => inbox.api.data('PATCH', '/api/campaigns/recurring/${row['id']}', {'status': row['status'] == 'نشطة' ? 'متوقفة' : 'نشطة'}), confirm: row['status'] == 'نشطة' ? 'إيقاف تكرار «${row['name']}»؟' : 'تشغيل تكرار «${row['name']}»؟', done: 'تم التغيير'),
  ],
);

/// The message credit. It is topped up on the dashboard: a phone app may not sell it outside the store.
class BalancePage extends StatefulWidget {
  const BalancePage({super.key, required this.api});

  final Api api;

  @override
  State<BalancePage> createState() => _BalancePageState();
}

class _BalancePageState extends State<BalancePage> with PageWork {
  Record _data = const {};

  @override
  Future<void> fetch() async => _data = await widget.api.data('GET', '/api/campaigns/balance') as Record;

  @override
  Widget build(BuildContext context) => DetailFrame(title: 'رصيد الرسائل', onRefresh: load, children: bodyOr(() => [
        InfoPanel('${money(_data['balance'] as num? ?? 0)} رسالة', about: 'الرصيد المتاح للحملات. يُشحن من لوحة التحكم.'),
        for (final row in ((_data['transactions'] as List?) ?? const []).cast<Record>())
          InfoPanel(textOf(row['usage']), body: [Fact('الرصيد', money(row['balance'] as num? ?? 0)), Fact('الحالة', textOf(row['status'])), Fact('التاريخ', dateOf(row['date']))]),
      ]));
}

class CampaignReportPage extends StatefulWidget {
  const CampaignReportPage({super.key, required this.api, required this.id, required this.name});

  final Api api;
  final String id;
  final String name;

  @override
  State<CampaignReportPage> createState() => _CampaignReportPageState();
}

class _CampaignReportPageState extends State<CampaignReportPage> with PageWork {
  static final _filters = <String, bool Function(Record row)>{
    'الكل': (_) => true,
    'قرأها': (row) => textOf(row['readAt']).isNotEmpty,
    'رد': (row) => textOf(row['repliedAt']).isNotEmpty,
    'لم تصل': _failed,
    'ألغى الاشتراك': (row) => row['unsubscribed'] == true,
  };
  List<Record> _rows = const [];
  String _filter = 'الكل';

  static bool _failed(Record row) => row['deliveryFailed'] == true || row['deliveryFailed'] == 1 || row['status'] == 'فشل الإرسال';

  @override
  Future<void> fetch() async => _rows = ((await widget.api.data('GET', '/api/campaigns/${widget.id}/report') as Map)['recipients'] as List).cast<Record>();

  @override
  Widget build(BuildContext context) {
    final shown = _rows.where(_filters[_filter]!).toList();
    return Scaffold(
      appBar: AppBar(title: Text(widget.name)),
      body: SafeArea(
        child: !loaded
            ? ListView(padding: const EdgeInsets.all(14), children: bodyOr(() => const []))
            : Column(children: [
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.all(14),
                  child: Row(spacing: 8, children: [
                    for (final MapEntry(key: label, value: test) in _filters.entries) ChoiceChip(label: Text('$label (${_rows.where(test).length})'), selected: _filter == label, onSelected: (_) => setState(() => _filter = label)),
                  ]),
                ),
                Expanded(
                  child: shown.isEmpty
                      ? const Empty('لا يوجد أحد هنا')
                      // A campaign can have thousands of numbers, so only what is on screen is built.
                      : ListView.builder(
                          padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
                          itemCount: shown.length,
                          itemBuilder: (_, index) {
                            final row = shown[index];
                            return InfoPanel(textOf(row['name']).isEmpty ? textOf(row['phone']) : textOf(row['name']), pills: [
                              if (_failed(row)) badPill('لم تصل') else if (textOf(row['repliedAt']).isNotEmpty) goodPill('رد') else if (textOf(row['readAt']).isNotEmpty) goodPill('قرأها') else plainPill(textOf(row['status'])),
                              if (row['unsubscribed'] == true) warnPill('ألغى الاشتراك'),
                            ], body: [
                              if (textOf(row['name']).isNotEmpty) Fact('الجوال', textOf(row['phone'])),
                              if (textOf(row['error']).isNotEmpty) Fact('السبب', textOf(row['error'])),
                              if ((row['clickCount'] as num? ?? 0) > 0) Fact('النقرات', textOf(row['clickCount'])),
                            ]);
                          },
                        ),
                ),
              ]),
      ),
    );
  }
}

/// What a template or an automatic rule may hold, on one page; carousels and videos stay on the dashboard.
Future<bool> newTemplate(BuildContext context, InboxStore inbox) => openForm(
      context,
      inbox.api,
      'قالب جديد',
      [
        const RecordField('name', 'اسم القالب', required: true, hint: 'بالإنجليزية: حروف صغيرة وأرقام و _ مثل welcome_message'),
        const RecordField('category', 'الفئة', kind: FieldKind.choice, options: {'MARKETING': 'تسويق', 'UTILITY': 'خدمة'}, initial: 'MARKETING'),
        const RecordField('language', 'اللغة', kind: FieldKind.choice, options: {'ar': 'العربية', 'en': 'الإنجليزية'}, initial: 'ar'),
        const RecordField('headerType', 'أعلى الرسالة', kind: FieldKind.choice, options: {'NONE': 'بدون', 'TEXT': 'عنوان', 'IMAGE': 'صورة'}, initial: 'NONE'),
        RecordField('headerText', 'العنوان', required: true, when: (values) => values['headerType'] == 'TEXT'),
        RecordField('headerMediaDataUrl', 'الصورة', kind: FieldKind.image, when: (values) => values['headerType'] == 'IMAGE'),
        const RecordField('message', 'نص الرسالة', kind: FieldKind.lines, required: true, hint: 'لاسم العميل اكتب {{1}} في وسط النص'),
        RecordField('example', 'مثال لما يظهر مكان {{1}}', required: true, when: (values) => textOf(values['message']).contains('{{1}}')),
        const RecordField('footer', 'سطر أسفل الرسالة'),
        const RecordField('buttonType', 'الزر', kind: FieldKind.choice, options: {'NONE': 'بدون', 'QUICK_REPLY': 'رد سريع', 'URL': 'رابط', 'PHONE': 'اتصال'}, initial: 'NONE'),
        RecordField('buttonText', 'نص الزر', required: true, when: (values) => values['buttonType'] != 'NONE'),
        RecordField('buttonUrl', 'الرابط', required: true, when: (values) => values['buttonType'] == 'URL'),
        RecordField('buttonPhone', 'الرقم', kind: FieldKind.phone, required: true, when: (values) => values['buttonType'] == 'PHONE'),
        RecordField('unsubscribeButton', 'إضافة زر «إلغاء الاشتراك»', kind: FieldKind.toggle, initial: false, when: (values) => values['category'] == 'MARKETING'),
      ],
      (body) async {
        final text = textOf(body['message']).trim();
        // WhatsApp refuses these after the review; the dashboard says so at once too.
        if (RegExp(r'^\{\{[^}]*\}\}|\{\{[^}]*\}\}$').hasMatch(text)) throw FormRefusal('لا تبدأ الرسالة ولا تنهها بـ {{1}}. أضف كلمة قبله وبعده.');
        final header = body['headerType'];
        if (header == 'IMAGE' && textOf(body['headerMediaDataUrl']).isEmpty) throw FormRefusal('اختر الصورة.');
        final button = body['buttonType'];
        await inbox.api.data('POST', '/api/templates', {
          for (final key in ['name', 'category', 'language', 'headerType', 'footer', 'buttonType']) key: body[key],
          'message': text,
          'type': body['category'] == 'UTILITY' ? 'خدمة' : 'تسويق',
          'headerText': header == 'TEXT' ? body['headerText'] : '',
          'headerMediaDataUrl': header == 'IMAGE' ? body['headerMediaDataUrl'] : '',
          'buttonText': button == 'NONE' ? '' : body['buttonText'],
          'buttonUrl': button == 'URL' ? body['buttonUrl'] : '',
          'buttonPhone': button == 'PHONE' ? body['buttonPhone'] : '',
          'bodyExamples': {if (text.contains('{{1}}')) '1': body['example']},
          'unsubscribeButton': body['category'] == 'MARKETING' && body['unsubscribeButton'] == true,
        });
        return 'أُرسل القالب إلى واتساب للمراجعة';
      },
    );

List<RecordAction> templateTools(InboxStore inbox) => [
      RecordAction('تحديث من واتساب', Icons.sync, (context, inbox) async {
        final answer = await inbox.api.raw('POST', '/api/templates/sync-meta');
        if (context.mounted) showMessage(context, 'تم التحديث. عدد القوالب: ${answer['synced'] ?? 0}');
      }),
    ];

const _escape = {'&': '&amp;', '<': '&lt;', '>': '&gt;'};

Future<bool> newEmail(BuildContext context, InboxStore inbox) => openForm(
      context,
      inbox.api,
      'عرض بريدي جديد',
      [
        const RecordField('name', 'اسم الحملة', required: true),
        const RecordField('subject', 'عنوان الرسالة', required: true),
        const RecordField('senderName', 'اسم المرسل', required: true),
        const RecordField('senderEmail', 'بريد المرسل', kind: FieldKind.email, required: true),
        const RecordField('text', 'نص الرسالة', kind: FieldKind.lines, required: true),
        const RecordField('ctaText', 'نص الزر (اختياري)'),
        RecordField('ctaUrl', 'رابط الزر', required: true, when: (values) => textOf(values['ctaText']).isNotEmpty),
        const RecordField('mode', 'الجمهور', kind: FieldKind.choice, options: {'all': 'كل العملاء', 'tag': 'حسب الوسم', 'segment': 'تقسيم محفوظ'}, initial: 'all'),
        RecordField('tagNames', 'الوسوم', kind: FieldKind.multi, loadOptions: _tagNames, when: (values) => values['mode'] == 'tag'),
        RecordField('segmentId', 'التقسيم', kind: FieldKind.choice, loadOptions: _segments, required: true, when: (values) => values['mode'] == 'segment'),
        const RecordField('action', 'بعد الحفظ', kind: FieldKind.choice, options: {'draft': 'أبقها مسودة', 'schedule': 'أرسلها في موعد', 'send': 'أرسلها الآن'}, initial: 'draft'),
        RecordField('scheduledAt', 'الموعد (بتوقيت السعودية)', kind: FieldKind.dateTime, required: true, when: (values) => values['action'] == 'schedule'),
      ],
      (body) async {
        final action = textOf(body['action']);
        if (action == 'send' && !await confirm(context, 'إرسال «${body['name']}» إلى الجمهور المختار الآن؟', 'إرسال')) throw FormRefusal('لم تُرسل الحملة.');
        final paragraphs = textOf(body['text']).replaceAllMapped(RegExp('[&<>]'), (match) => _escape[match[0]]!).split('\n');
        await inbox.api.data('POST', '/api/email-promotions', {
          for (final key in ['name', 'subject', 'senderName', 'senderEmail', 'ctaText']) key: body[key],
          'ctaUrl': textOf(body['ctaText']).isEmpty ? '' : body['ctaUrl'],
          'bodyHtml': [for (final line in paragraphs) line.trim().isEmpty ? '<br>' : '<p>$line</p>'].join(),
          'audience': {'mode': body['mode'], if (body['mode'] == 'tag') 'tagNames': listOf(body['tagNames']), if (body['mode'] == 'segment') 'segmentId': body['segmentId']},
          'scheduledAt': action == 'schedule' ? '${body['scheduledAt']}:00+03:00' : '',
          'action': action,
        });
        return switch (action) { 'send' => 'بدأ إرسال الحملة', 'schedule' => 'جُدولت الحملة', _ => 'حُفظت المسودة' };
      },
    );

List<RecordAction> emailActions(Record row) => [
      if (row['status'] == 'draft' || row['status'] == 'scheduled') ...[
        RecordAction('إرسال الآن', Icons.send_outlined, (_, inbox) => inbox.api.data('PATCH', '/api/email-promotions/${row['id']}', {'status': 'sending'}), confirm: 'إرسال «${row['name']}» الآن؟', done: 'بدأ الإرسال'),
        RecordAction('إلغاء الحملة', Icons.block, (_, inbox) => inbox.api.data('PATCH', '/api/email-promotions/${row['id']}', {'status': 'cancelled'}), confirm: 'إلغاء «${row['name']}»؟', done: 'أُلغيت الحملة'),
      ],
    ];

const _noTarget = 'لا يحتاج اختيار';
const _targets = {'إضافة وسم': 'tag', 'إسناد إلى موظف': 'employee', 'إسناد إلى فريق': 'team', 'إرسال قالب': 'template'};
Map<String, String> _same(List<String> names) => {for (final name in names) name: name};

/// One condition and one action, which is what most rules are; longer ones are built on the dashboard.
Future<bool> newAutomation(BuildContext context, InboxStore inbox) => openForm(
      context,
      inbox.api,
      'قاعدة أتمتة جديدة',
      [
        const RecordField('name', 'اسم القاعدة', required: true),
        RecordField('trigger', 'تعمل عند', kind: FieldKind.choice, options: _same(['تم إنشاء رسالة', 'تم فتح محادثة', 'رد العميل', 'تم إغلاق الرسالة']), initial: 'تم إنشاء رسالة'),
        RecordField('field', 'الشرط', kind: FieldKind.choice, options: {'': 'بدون شرط', ..._same(['الرسالة تحتوي على', 'العميل لديه وسم', 'حالة المحادثة'])}, initial: ''),
        RecordField('words', 'الكلمة', required: true, when: (values) => values['field'] == 'الرسالة تحتوي على'),
        RecordField('hasTag', 'الوسم', kind: FieldKind.choice, loadOptions: _tagNames, required: true, when: (values) => values['field'] == 'العميل لديه وسم'),
        RecordField('state', 'الحالة', kind: FieldKind.choice, options: _same(['مفتوحة', 'غير مسندة', 'مسندة', 'مغلقة']), required: true, when: (values) => values['field'] == 'حالة المحادثة'),
        RecordField('action', 'الإجراء', kind: FieldKind.choice, options: _same([..._targets.keys, 'إغلاق المحادثة']), initial: 'إضافة وسم'),
        RecordField('tag', 'الوسم الذي يُضاف', kind: FieldKind.choice, loadOptions: _tagNames, required: true, when: (values) => values['action'] == 'إضافة وسم'),
        RecordField('employee', 'الموظف', kind: FieldKind.choice, loadOptions: _employeeNames, required: true, when: (values) => values['action'] == 'إسناد إلى موظف'),
        RecordField('team', 'الفريق', kind: FieldKind.choice, loadOptions: _teamNames, required: true, when: (values) => values['action'] == 'إسناد إلى فريق'),
        RecordField('template', 'القالب', kind: FieldKind.choice, loadOptions: approvedTemplates, required: true, when: (values) => values['action'] == 'إرسال قالب'),
      ],
      (body) async {
        final field = textOf(body['field']);
        final action = textOf(body['action']);
        final target = _targets.containsKey(action) ? textOf(body[_targets[action]]) : _noTarget;
        final value = textOf(body[switch (field) { 'الرسالة تحتوي على' => 'words', 'العميل لديه وسم' => 'hasTag', _ => 'state' }]);
        await inbox.api.data('POST', '/api/automations', {
          'name': body['name'],
          'trigger': body['trigger'],
          'conditions': [if (field.isNotEmpty) {'field': field, 'operator': field == 'الرسالة تحتوي على' ? 'يحتوي' : 'يساوي', 'value': value}],
          'action': action,
          'target': target,
          'actions': [{'type': action, 'target': target}],
          'enabled': true,
        });
        return 'أُضيفت القاعدة وتعمل الآن';
      },
    );
