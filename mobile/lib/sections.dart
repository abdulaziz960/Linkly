import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'campaigns.dart';
import 'inbox_screen.dart' show ConversationCard;
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'store_day.dart';
import 'theme.dart';

Future<Map<String, String>> _names(Api api, String path) async => {for (final row in await api.data('GET', path) as List) textOf((row as Map)['name']): textOf(row['name'])};
Future<Map<String, String>> _teams(Api api) => _names(api, '/api/teams');
Future<Map<String, String>> _tags(Api api) => _names(api, '/api/tags');
Future<Map<String, String>> _employees(Api api) async => {for (final name in await api.employeeNames()) name: name};
Future<Map<String, String>> _employeeIds(Api api) async => {
      for (final row in (await api.data('GET', '/api/employees') as List).cast<Record>())
        if (row['status'] != 'مُزال') textOf(row['id']): textOf(row['name']),
    };

const _permissions = ['المحادثات', 'العملاء', 'المواعيد', 'قنوات التواصل', 'الوسوم', 'الرد الآلي', 'الحملات', 'التقارير', 'المنتجات', 'الفروع', 'الفرق', 'الموظفين', 'الإعدادات والربط'];

/// The dashboard's written form of permissions (parsePermissions and formatPermissions in EmployeesView.tsx).
List<String> parsePermissions(Object? stored) {
  final text = textOf(stored).trim();
  if (text == 'الكل') return _permissions;
  return [
    for (final part in text.replaceFirst(RegExp(r' فقط$'), '').split('+').map((part) => part.trim()))
      if (part.isNotEmpty) _permissions.contains('ال$part') ? 'ال$part' : part,
  ];
}

String formatPermissions(Object? shown) {
  final chosen = listOf(shown);
  if (_permissions.every(chosen.contains)) return 'الكل';
  return chosen.length == 1 ? '${chosen.single} فقط' : chosen.join(' + ');
}

const _week = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const _businessDays = 'الأحد - الخميس';

List<String> parseDays(Object? stored) {
  final text = textOf(stored).trim();
  return text == _businessDays ? _week.sublist(0, 5) : [for (final day in text.split(RegExp('[،,]'))) if (day.trim().isNotEmpty) day.trim()];
}

String formatDays(Object? shown) {
  final days = listOf(shown)..sort((a, b) => _week.indexOf(a).compareTo(_week.indexOf(b)));
  return days.join() == _week.sublist(0, 5).join() ? _businessDays : days.join('، ');
}

const adPlatforms = {'snapchat': 'سناب شات', 'tiktok': 'تيك توك', 'google': 'قوقل', 'meta': 'ميتا', 'other': 'أخرى'};
const _emailStates = {'draft': 'مسودة', 'scheduled': 'مجدولة', 'sending': 'قيد الإرسال', 'sent': 'أُرسلت', 'failed': 'فشلت', 'cancelled': 'ملغاة'};
const orderStates = {'new': 'جديد - بحاجة متابعة', 'awaiting_payment': 'بانتظار الدفع', 'paid': 'مدفوع', 'fulfilled': 'تم التسليم', 'cancelled': 'ملغي'};

String _count(Object? value) => textOf(value ?? 0);
String _currency(Record row) => row['currency'] == 'SAR' ? 'ر.س' : textOf(row['currency']);
Object? _onOff(Object? value) => value == true || value == 1;

Future<void> _change(InboxStore inbox, String path, Map<String, Object?> body) => inbox.api.data('PATCH', path, body);

/// Opens the customer's conversation, which the server creates when there is none.
Future<void> _openCustomer(InboxStore inbox, String customerId) async {
  final id = inbox.byId(customerId)?.id ?? textOf((await inbox.api.data('POST', '/api/conversations', {'customerId': customerId}) as Map)['id']);
  if (inbox.byId(id) == null) await inbox.refreshAfterChange();
  openConversation(inbox, id);
}

/// Someone else takes over what is still open. Their messages stay; they can no longer sign in.
Future<void> _removeEmployee(BuildContext context, InboxStore inbox, Record row) => openForm(
      context,
      inbox.api,
      'إزالة ${row['name']}',
      [RecordField('reassignTo', 'من يستلم محادثاته المفتوحة', kind: FieldKind.choice, options: const {'': 'لا توجد محادثات مفتوحة'}, initial: '', loadOptions: (api) async => (await _employeeIds(api))..remove(textOf(row['id'])))],
      (body) async {
        if (!await confirm(context, 'إزالة «${row['name']}» من الفريق؟ يخرج من أجهزته ولا يستطيع الدخول.', 'إزالة')) throw FormRefusal('لم يُزل أحد.');
        final answer = await inbox.api.data('DELETE', '/api/employees/${row['id']}', body) as Map;
        final moved = answer['reassigned'] as num? ?? 0;
        return moved > 0 ? 'أُزيل الموظف، ونُقلت $moved محادثة' : 'أُزيل الموظف';
      },
      about: 'رسائله القديمة تبقى في المحادثات.',
    );

/// Replies outside working hours, and raising a conversation nobody answered.
Future<void> _replyPreferences(BuildContext context, InboxStore inbox) async {
  const path = '/api/settings/preferences';
  final row = await inbox.api.data('GET', path) as Record;
  if (!context.mounted) return;
  int whole(Object? value) => int.tryParse(textOf(value)) ?? 0;
  await openForm(context, inbox.api, 'الرد خارج الدوام والتصعيد', [
    const RecordField('offHoursAutoReplyEnabled', 'رد تلقائي خارج ساعات العمل', kind: FieldKind.toggle),
    RecordField('offHoursAutoReplyMessage', 'نص الرد', kind: FieldKind.lines, required: true, when: (values) => values['offHoursAutoReplyEnabled'] == true),
    const RecordField('escalationEnabled', 'تصعيد المحادثة إذا تأخر الرد', kind: FieldKind.toggle),
    RecordField('escalationMinutes', 'بعد كم دقيقة', kind: FieldKind.number, required: true, write: whole, when: (values) => values['escalationEnabled'] == true),
    const RecordField('reengagementEnabled', 'رسالة تلقائية لعميل انقطع', kind: FieldKind.toggle),
    RecordField('reengagementDays', 'بعد كم يوم', kind: FieldKind.number, required: true, write: whole, when: (values) => values['reengagementEnabled'] == true),
    RecordField('reengagementTemplateName', 'القالب', kind: FieldKind.choice, required: true, when: (values) => values['reengagementEnabled'] == true, loadOptions: approvedTemplates),
  ], (body) async {
    await inbox.api.data('PATCH', path, body);
    return null;
  }, row: row);
}

final recordSpecs = <String, RecordSpec>{
  'quickReplies': RecordSpec(
    path: '/api/quick-replies',
    addLabel: 'إضافة رد سريع',
    title: (row) => textOf(row['shortcut']),
    subtitle: (row) => textOf(row['text']),
    pills: (row, _) => [if (row['autoGenerated'] == true) warnPill('مقترح تلقائيًا')],
    details: (row, _) => [('الفريق', textOf(row['team'])), ('الاستخدام', _count(row['usage']))],
    fields: const [
      RecordField('shortcut', 'الاختصار', required: true, hint: 'مثل: /شحن'),
      RecordField('text', 'نص الرد', kind: FieldKind.lines, required: true),
      RecordField('team', 'الفريق', kind: FieldKind.choice, loadOptions: _teams),
    ],
  ),
  'contacts': RecordSpec(
    path: '/api/customers',
    addLabel: 'إضافة عميل',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['phone']),
    pills: (row, _) => [for (final channel in listOf(row['channels'])) plainPill(channelNames[channel] ?? channel), for (final tag in listOf(row['tags'])) goodPill(tag)],
    // The server accepts a Saudi mobile number only, which customers of the other channels do not have.
    canEdit: (row, _) => listOf(row['channels']).contains('whatsapp'),
    fields: const [
      RecordField('name', 'اسم العميل', required: true),
      RecordField('phone', 'رقم الجوال', kind: FieldKind.phone, required: true, hint: 'مثال: 05XXXXXXXX'),
    ],
    actions: (row, _) => [RecordAction('فتح المحادثة', Icons.chat_outlined, (_, inbox) => _openCustomer(inbox, textOf(row['id'])), opensInbox: true)],
  ),
  'tags': RecordSpec(
    path: '/api/tags',
    addLabel: 'إضافة وسم',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['description']),
    pills: (row, inbox) => [
      Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
        CircleAvatar(radius: 6, backgroundColor: colorOf(textOf(row['color'])) ?? Brand.ink),
        plainPill('${inbox.conversations.where((item) => item.tags.contains(row['name'])).length} محادثة'),
      ]),
    ],
    fields: const [
      RecordField('name', 'اسم الوسم', required: true),
      RecordField('color', 'لون الوسم', kind: FieldKind.color, initial: '#111827'),
      RecordField('description', 'نبذة عن الوسم', kind: FieldKind.lines),
    ],
    actions: (row, _) => [
      RecordAction('المحادثات', Icons.chat_outlined, (context, inbox) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ConversationsPage(title: 'محادثات وسم ${row['name']}', inbox: inbox, test: (item) => item.tags.contains(row['name'])))), opensInbox: true),
    ],
  ),
  'branches': RecordSpec(
    path: '/api/branches',
    addLabel: 'إضافة فرع',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['address']),
    pills: (row, _) => [_onOff(row['active']) == true ? goodPill('مفعّل') : badPill('متوقف')],
    details: (row, _) => [('الجوال', textOf(row['phone'])), ('ساعات العمل', textOf(row['workingHours']))],
    fields: const [
      RecordField('name', 'اسم الفرع', required: true),
      RecordField('mapUrl', 'رابط الفرع في خرائط Google', required: true, hint: 'افتح الفرع في الخرائط، اضغط مشاركة، وانسخ الرابط'),
      RecordField('address', 'العنوان'),
      RecordField('phone', 'رقم الجوال', kind: FieldKind.phone),
      RecordField('workingHours', 'ساعات العمل'),
      RecordField('active', 'الفرع مفعّل', kind: FieldKind.toggle, initial: true, read: _onOff),
    ],
  ),
  'campaigns': RecordSpec(
    path: '/api/campaigns',
    addLabel: 'حملة جديدة',
    add: newCampaign,
    tools: campaignTools,
    empty: 'لا توجد حملات بعد',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['description']),
    pills: (row, _) => [
      switch (row['status']) { 'الحملة أنجزت' => goodPill('أنجزت'), 'ملغاة' => badPill('متوقفة'), 'مؤرشفة' => plainPill('مؤرشفة'), final other => warnPill(textOf(other)) },
    ],
    details: (row, _) {
      final stats = (row['stats'] as Map?) ?? const {};
      return [
        ('القالب', textOf(row['templateName'])),
        ('أُرسلت', '${_count(row['sent'])} من ${_count(row['total'])}'),
        if (stats.isNotEmpty) ('وصلت', _count(stats['delivered'])),
        if (stats.isNotEmpty) ('قُرئت', _count(stats['read'])),
        if (stats.isNotEmpty) ('ردّوا', _count(stats['replied'])),
        if (stats.isNotEmpty) ('فشلت', _count(stats['failed'])),
        ('موعد الإرسال', row['status'] == 'مجدولة' ? dateOf(row['scheduledAt']) : ''),
      ];
    },
    actions: (row, _) => [
      ...campaignActions(row),
      if (row['status'] == 'قيد الإرسال' || row['status'] == 'مجدولة')
        RecordAction('إيقاف', Icons.pause_circle_outline, (_, inbox) => _change(inbox, '/api/campaigns/${row['id']}', {'status': 'ملغاة'}), confirm: 'إيقاف حملة «${row['name']}»؟ لن تُرسل بقية الرسائل.', done: 'توقفت الحملة'),
      if (row['status'] == 'الحملة أنجزت' || row['status'] == 'ملغاة')
        RecordAction('أرشفة', Icons.archive_outlined, (_, inbox) => _change(inbox, '/api/campaigns/${row['id']}', {'status': 'مؤرشفة'}), confirm: 'أرشفة حملة «${row['name']}»؟', done: 'أُرشفت الحملة'),
    ],
  ),
  'segments': RecordSpec(
    path: '/api/segments',
    addLabel: 'إضافة تقسيم',
    title: (row) => textOf(row['name']),
    pills: (row, _) => [goodPill('${_count(row['recipientCount'])} عميل'), for (final tag in listOf(row['tagNames'])) plainPill(tag)],
    details: (row, _) => [('بلا تفاعل منذ', (row['inactiveDays'] as num? ?? 0) > 0 ? '${row['inactiveDays']} يوم' : ''), if (textOf(row['engagementBucket']).isNotEmpty) ('الشرط', 'تفاعل مع حملة سابقة')],
    actions: (row, _) => [
      RecordAction('العملاء', Icons.groups_outlined, (context, inbox) => Navigator.of(context).push(MaterialPageRoute<void>(
            builder: (_) => RecordPage(
              section: AppSection('segments', textOf(row['name']), Icons.groups_outlined, inside: true),
              spec: RecordSpec(path: '/api/segments/${row['id']}/recipients', canAdd: false, empty: 'لا يوجد عملاء في هذا التقسيم', title: (person) => textOf(person['name']).isEmpty ? textOf(person['phone']) : textOf(person['name']), subtitle: (person) => textOf(person['phone'])),
              inbox: inbox,
            ),
          ))),
    ],
    keep: const ['sourceCampaignId', 'engagementBucket', 'engagementDateFrom', 'engagementDateTo', 'engagementClickCount'],
    fields: [
      const RecordField('name', 'اسم التقسيم', required: true),
      const RecordField('tagNames', 'الوسوم', kind: FieldKind.multi, loadOptions: _tags),
      RecordField('inactiveDays', 'أيام عدم التفاعل', kind: FieldKind.number, initial: 0, hint: 'اتركها 0 لعدم استخدام هذا الشرط', write: (value) => int.tryParse(textOf(value)) ?? 0),
    ],
  ),
  'emailPromotions': RecordSpec(
    path: '/api/email-promotions',
    rows: (data) => (data as Map)['campaigns'] as List,
    addLabel: 'عرض جديد',
    add: newEmail,
    actions: (row, _) => emailActions(row),
    empty: 'لا توجد عروض بريدية بعد',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['subject']),
    pills: (row, _) => [plainPill(_emailStates[row['status']] ?? textOf(row['status']))],
    details: (row, _) {
      final stats = (row['analytics'] as Map?) ?? const {};
      return [('المستلمون', _count(stats['totalRecipients'])), ('أُرسلت', _count(stats['sentCount'])), ('فُتحت', _count(stats['openCount'])), ('نقرات', _count(stats['clickCount'])), ('ارتدّت', _count(stats['bounceCount']))];
    },
  ),
  'adLinks': RecordSpec(
    path: '/api/wa-links',
    rows: (data) => (data as Map)['links'] as List,
    addLabel: 'إضافة رابط',
    canEdit: (_, _) => false,
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['campaign']),
    pills: (row, _) => [plainPill(adPlatforms[row['platform']] ?? textOf(row['platform']))],
    details: (row, _) => [('الضغطات', _count(row['clicks'])), ('المحادثات', _count(row['conversations']))],
    fields: const [
      RecordField('name', 'اسم الرابط', required: true),
      RecordField('platform', 'المنصة', kind: FieldKind.choice, options: adPlatforms, initial: 'snapchat'),
      RecordField('campaign', 'اسم الحملة'),
      RecordField('message', 'الرسالة الجاهزة', kind: FieldKind.lines, initial: 'السلام عليكم، أبغى أستفسر'),
    ],
    actions: (row, data) => [
      RecordAction('نسخ الرابط', Icons.copy, (_, _) => Clipboard.setData(ClipboardData(text: '${(data as Map)['origin']}/api/w/${row['code']}')), done: 'نُسخ الرابط'),
    ],
  ),
  'templates': RecordSpec(
    path: '/api/templates',
    addLabel: 'قالب جديد',
    add: newTemplate,
    tools: templateTools,
    empty: 'لا توجد قوالب بعد',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['message']),
    pills: (row, _) => [
      switch (row['status']) { 'معتمد' => goodPill('معتمد'), 'مرفوض' => badPill('مرفوض'), final other => warnPill(textOf(other ?? 'قيد المراجعة')) },
      plainPill(switch (row['category']) { 'UTILITY' => 'خدمة', 'AUTHENTICATION' => 'توثيق', _ => 'تسويق' }),
    ],
  ),
  'automations': RecordSpec(
    path: '/api/automations',
    addLabel: 'قاعدة جديدة',
    add: newAutomation,
    empty: 'لا توجد قواعد أتمتة بعد',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['description']),
    pills: (row, _) => [_onOff(row['enabled']) == true ? goodPill('مفعّلة') : badPill('متوقفة')],
    details: (row, _) => [('تعمل عند', textOf(row['trigger'])), ('الإجراء', textOf(row['action']))],
    actions: (row, _) {
      final on = _onOff(row['enabled']) == true;
      return [RecordAction(on ? 'إيقاف' : 'تشغيل', on ? Icons.pause_circle_outline : Icons.play_circle_outline, (_, inbox) => _change(inbox, '/api/automations/${row['id']}', {'enabled': !on}), done: on ? 'توقفت القاعدة' : 'تعمل القاعدة الآن')];
    },
  ),
  'knowledgeBase': RecordSpec(
    path: '/api/knowledge-base',
    addLabel: 'إضافة معلومة',
    title: (row) => textOf(row['question']).isEmpty ? 'معلومة' : textOf(row['question']),
    subtitle: (row) => textOf(row['answer']),
    fields: const [RecordField('question', 'السؤال'), RecordField('answer', 'الإجابة', kind: FieldKind.lines, required: true)],
  ),
  'employees': RecordSpec(
    path: '/api/employees',
    rows: (data) => [for (final row in data as List) if ((row as Map)['status'] != 'مُزال') row],
    addLabel: 'إضافة موظف',
    title: (row) => textOf(row['name']),
    subtitle: (row) => textOf(row['email']),
    pills: (row, _) => [
      plainPill(textOf(row['role'])),
      if (row['disabled'] == true) badPill('معطّل') else if (row['pendingActivation'] == true) warnPill('بانتظار التفعيل') else row['status'] == 'متصل' ? goodPill('متصل') : plainPill(textOf(row['status'])),
    ],
    details: (row, _) => [('الصلاحيات', row['role'] == 'مالك الحساب' ? '' : parsePermissions(row['permissions']).join('، '))],
    // The owner's own record is changed from their account page.
    canEdit: (row, _) => row['role'] != 'مالك الحساب',
    keep: const ['status'],
    fields: [
      const RecordField('name', 'الاسم', required: true),
      const RecordField('email', 'البريد الإلكتروني', kind: FieldKind.email, required: true, hint: 'عند الإضافة تصله دعوة لتفعيل حسابه'),
      const RecordField('role', 'الدور', kind: FieldKind.choice, options: {'موظف دعم': 'موظف دعم', 'مشرف': 'مشرف'}, initial: 'موظف دعم'),
      RecordField('permissions', 'الصلاحيات', kind: FieldKind.multi, options: {for (final item in _permissions) item: item}, initial: const ['المحادثات'], read: parsePermissions, write: formatPermissions),
    ],
    actions: (row, _) => [
      if (row['role'] != 'مالك الحساب' && row['hasAccount'] == true && row['pendingActivation'] != true)
        RecordAction(
          row['disabled'] == true ? 'تفعيل الحساب' : 'تعطيل الحساب',
          row['disabled'] == true ? Icons.lock_open : Icons.block,
          (_, inbox) => _change(inbox, '/api/employees/${row['id']}', {for (final key in ['name', 'email', 'role', 'status', 'permissions']) key: row[key], 'disabled': row['disabled'] != true}),
          confirm: row['disabled'] == true ? 'تفعيل حساب «${row['name']}»؟' : 'تعطيل حساب «${row['name']}»؟ يخرج من كل أجهزته فورًا ولا يستطيع الدخول.',
          done: row['disabled'] == true ? 'فُعّل الحساب' : 'عُطّل الحساب',
        ),
      if (row['pendingActivation'] == true)
        RecordAction('إعادة إرسال الدعوة', Icons.forward_to_inbox_outlined, (context, inbox) async {
          final sent = (await inbox.api.data('POST', '/api/employees/${row['id']}/resend-invite') as Map)['inviteDelivery'] as Map?;
          if (context.mounted) showMessage(context, textOf(sent?['message']).isEmpty ? 'أُرسلت الدعوة من جديد' : textOf(sent!['message']));
        }),
      if (row['role'] != 'مالك الحساب') RecordAction('إزالة من الفريق', Icons.person_remove_outlined, (context, inbox) => _removeEmployee(context, inbox, row)),
    ],
  ),
  'teams': RecordSpec(
    path: '/api/teams',
    addLabel: 'إضافة فريق',
    title: (row) => textOf(row['name']),
    pills: (row, _) => [plainPill('${listOf(row['memberIds']).length} أعضاء'), if (row['routing'] == 'تلقائي بالتساوي') goodPill('توزيع تلقائي')],
    details: (row, _) => [('المشرف', textOf(row['lead']))],
    fields: [
      const RecordField('name', 'اسم الفريق', required: true),
      const RecordField('lead', 'المشرف', kind: FieldKind.choice, options: {'': 'بدون مشرف'}, loadOptions: _employees, initial: ''),
      const RecordField('memberIds', 'الأعضاء', kind: FieldKind.multi, loadOptions: _employeeIds),
      RecordField('routing', 'توزيع المحادثات تلقائيًا بالتساوي', kind: FieldKind.toggle, initial: false, read: (value) => value == 'تلقائي بالتساوي', write: (value) => value == true ? 'تلقائي بالتساوي' : 'يدوي'),
    ],
  ),
  'workHours': RecordSpec(
    path: '/api/work-hours',
    addLabel: 'إضافة دوام',
    tools: (inbox) => [if (inbox.user.views.contains('settings')) RecordAction('الرد خارج الدوام والتصعيد', Icons.nights_stay_outlined, _replyPreferences)],
    title: (row) => textOf(row['team']),
    subtitle: (row) => textOf(row['days']),
    pills: (row, _) => [row['status'] == 'نشط' ? goodPill('نشط') : badPill('متوقف')],
    details: (row, _) => [('من', textOf(row['start'])), ('إلى', textOf(row['end'])), ('العطل الرسمية', textOf(row['holidays']))],
    fields: [
      const RecordField('team', 'الفريق', kind: FieldKind.choice, loadOptions: _teams, required: true),
      RecordField('days', 'أيام العمل', kind: FieldKind.multi, options: {for (final day in _week) day: day}, initial: _week.sublist(0, 5), read: parseDays, write: formatDays),
      const RecordField('start', 'بداية الدوام', kind: FieldKind.time, initial: '09:00'),
      const RecordField('end', 'نهاية الدوام', kind: FieldKind.time, initial: '18:00'),
      RecordField('status', 'الدوام نشط', kind: FieldKind.toggle, initial: true, read: (value) => value == 'نشط', write: (value) => value == true ? 'نشط' : 'متوقف'),
      RecordField('holidays', 'العطل الرسمية', kind: FieldKind.toggle, initial: false, read: (value) => value == 'مفعلة', write: (value) => value == true ? 'مفعلة' : 'غير مفعلة'),
    ],
  ),
};

final _products = RecordSpec(
  path: '/api/catalog/products',
  addLabel: 'إضافة منتج',
  empty: 'لا توجد منتجات بعد',
  title: (row) => textOf(row['name']),
  subtitle: (row) => textOf(row['description']),
  pills: (row, _) => [row['active'] == true ? goodPill('معروض') : badPill('مخفي')],
  details: (row, _) => [('السعر', '${textOf(row['price'])} ${_currency(row)}'), ('التصنيف', textOf(row['category'])), ('المخزون', row['stock'] == -1 ? 'غير محدود' : textOf(row['stock']))],
  // A product that comes from a store or a file is changed there; the next sync would undo a change made here.
  canEdit: (row, _) => row['source'] == 'manual',
  keep: const ['externalId', 'currency', 'imageUrl', 'productUrl', 'sku', 'active'],
  fields: [
    const RecordField('name', 'اسم المنتج', required: true),
    const RecordField('price', 'السعر', kind: FieldKind.number, required: true),
    const RecordField('category', 'التصنيف'),
    RecordField('stock', 'المخزون', kind: FieldKind.number, hint: 'اتركه فارغًا إذا كان غير محدود', read: (value) => value == -1 ? '' : value),
    const RecordField('description', 'الوصف', kind: FieldKind.lines),
  ],
  actions: (row, _) => [
    RecordAction(row['active'] == true ? 'إخفاء' : 'عرض', row['active'] == true ? Icons.visibility_off_outlined : Icons.visibility_outlined, (_, inbox) => _change(inbox, '/api/catalog/products/${row['id']}', {'onlyActive': true, 'active': row['active'] != true})),
  ],
);

final _orders = RecordSpec(
  path: '/api/catalog/orders',
  canAdd: false,
  tools: orderTools,
  empty: 'لا توجد طلبات بعد',
  title: (row) => textOf(row['customerName']),
  subtitle: (row) => [
    for (final item in (row['items'] as List?) ?? [row]) '${(item as Map)['productName']} × ${item['quantity']}',
  ].join('\n'),
  pills: (row, _) => [row['status'] == 'cancelled' ? badPill('ملغي') : row['status'] == 'paid' || row['status'] == 'fulfilled' ? goodPill(orderStates[row['status']]!) : warnPill(orderStates[row['status']] ?? textOf(row['status']))],
  details: (row, _) => [('الإجمالي', '${textOf(row['total'])} ${_currency(row)}'), ('المرحلة', trackingStages[(row['tracking'] as Map?)?['stage']] ?? ''), ('الجوال', textOf(row['customerPhone'])), ('الفرع', textOf(row['branchName'])), ('التوصيل', textOf((row['shipping'] as Map?)?['address'])), ('التاريخ', dateOf(row['createdAt']))],
  actions: (row, _) => [
    if (textOf(row['conversationId']).isNotEmpty) RecordAction('المحادثة', Icons.chat_outlined, (_, inbox) async => openConversation(inbox, textOf(row['conversationId'])), opensInbox: true),
    if (row['status'] != 'cancelled') RecordAction('التجهيز والتوصيل', Icons.local_shipping_outlined, (context, inbox) => trackOrder(context, inbox, row)),
    RecordAction('تغيير الحالة', Icons.swap_horiz, (context, inbox) async {
      final status = await pickOne(context, 'حالة الطلب', orderStates, textOf(row['status']));
      if (status != null && status != row['status']) await _change(inbox, '/api/catalog/orders/${row['id']}', {'status': status});
    }),
  ],
);

class CatalogPage extends StatefulWidget {
  const CatalogPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<CatalogPage> createState() => _CatalogPageState();
}

class _CatalogPageState extends State<CatalogPage> {
  bool _showOrders = false;

  @override
  Widget build(BuildContext context) => Column(children: [
        Expanded(child: RecordPage(key: ValueKey(_showOrders), section: widget.section, spec: _showOrders ? _orders : _products, inbox: widget.inbox)),
        NavigationBar(
          selectedIndex: _showOrders ? 1 : 0,
          onDestinationSelected: (index) => setState(() => _showOrders = index == 1),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.inventory_2_outlined), label: 'المنتجات'),
            NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'الطلبات'),
          ],
        ),
      ]);
}

/// Turns the automatic reply on and off per channel. Its steps are drawn on a wide screen, so they stay on the dashboard.
class BotPage extends StatefulWidget {
  const BotPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<BotPage> createState() => _BotPageState();
}

class _BotPageState extends State<BotPage> {
  static const _channels = ['whatsapp', 'telegram', 'instagram', 'facebook', 'x', 'website'];
  Map<String, bool>? _on;
  String? _error;
  String? _saving;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<bool> _read(String channel) async => (await widget.inbox.api.data('GET', '/api/bot/settings?channel=$channel') as Map)['enabled'] == true;

  Future<void> _load() async {
    try {
      final states = await Future.wait(_channels.map(_read));
      if (mounted) setState(() => (_on = Map.fromIterables(_channels, states), _error = null));
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  Future<void> _set(String channel, bool on) async {
    setState(() => _saving = channel);
    try {
      await _change(widget.inbox, '/api/bot/settings?channel=$channel', {'enabled': on});
      final now = await _read(channel);
      if (mounted) setState(() => _on![channel] = now);
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
    if (mounted) setState(() => _saving = null);
  }

  @override
  Widget build(BuildContext context) => SectionFrame(section: widget.section, inbox: widget.inbox, onRefresh: _load, children: [
        if (_error != null) Problem(text: _error!, onRetry: _load),
        if (_on == null && _error == null) const Loading(),
        for (final MapEntry(key: channel, value: on) in (_on ?? const <String, bool>{}).entries)
          Panel(
            child: SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(channelNames[channel]!, style: const TextStyle(fontWeight: FontWeight.bold)),
              subtitle: Text(on ? 'الرد الآلي مفعّل' : 'الرد الآلي متوقف'),
              value: on,
              onChanged: _saving == null ? (value) => _set(channel, value) : null,
            ),
          ),
        if (_on != null) const Padding(padding: EdgeInsets.all(8), child: Text('تُعدّل خطوات الرد من لوحة التحكم على الكمبيوتر.', style: TextStyle(color: Brand.muted))),
      ]);
}

/// The conversations that match something, such as a tag.
class ConversationsPage extends StatelessWidget {
  const ConversationsPage({super.key, required this.title, required this.inbox, required this.test});

  final String title;
  final InboxStore inbox;
  final bool Function(Conversation item) test;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        backgroundColor: Colors.white,
        body: ListenableBuilder(
          listenable: inbox,
          builder: (_, _) {
            final items = inbox.conversations.where(test).toList();
            if (items.isEmpty) return const Empty('لا توجد محادثات هنا');
            return ListView.builder(itemCount: items.length, itemBuilder: (_, index) => ConversationCard(item: items[index], user: inbox.user, now: DateTime.now(), onTap: () => openConversation(inbox, items[index].id)));
          },
        ),
      );
}
