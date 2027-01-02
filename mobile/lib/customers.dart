import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'inbox_store.dart';
import 'leads_screen.dart' show stageName;
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'theme.dart';

List<String> _channels(Record row) => [for (final channel in listOf(row['channels'])) channelNames[channel] ?? channel];

final contactsSpec = RecordSpec(
  path: '/api/customers',
  addLabel: 'إضافة عميل',
  title: (row) => textOf(row['name']),
  subtitle: (row) => textOf(row['phone']),
  pills: (row, _) => [for (final channel in _channels(row)) plainPill(channel), for (final tag in listOf(row['tags'])) goodPill(tag)],
  filters: {'القناة': _channels, 'الوسم': (row) => listOf(row['tags'])},
  export: {'الاسم': (row) => textOf(row['name']), 'الجوال أو المعرّف': (row) => textOf(row['phone']), 'القناة': (row) => _channels(row).join('، '), 'الوسوم': (row) => listOf(row['tags']).join('، ')},
  // The server accepts a Saudi mobile number only, which customers of the other channels do not have.
  canEdit: (row, _) => listOf(row['channels']).contains('whatsapp'),
  fields: const [
    RecordField('name', 'اسم العميل', required: true),
    RecordField('phone', 'رقم الجوال', kind: FieldKind.phone, required: true, hint: 'مثال: 05XXXXXXXX'),
  ],
  tools: (inbox) => [
    if (inbox.user.isOwner || inbox.user.role == 'مشرف') const RecordAction('استيراد عملاء', Icons.upload_file_outlined, _pickImport),
  ],
  actions: (row, data) => [
    RecordAction('فتح المحادثة', Icons.chat_outlined, (_, inbox) => _openCustomer(inbox, textOf(row['id'])), opensInbox: true),
    if ((data as List).length > 1) RecordAction('دمج عميل مكرر', Icons.merge, (context, inbox) => _merge(context, inbox, row, data.cast<Record>())),
  ],
);

/// Opens the customer's conversation, which the server creates when there is none.
Future<void> _openCustomer(InboxStore inbox, String customerId) async {
  final id = inbox.byId(customerId)?.id ?? textOf((await inbox.api.data('POST', '/api/conversations', {'customerId': customerId}) as Map)['id']);
  if (inbox.byId(id) == null) await inbox.refreshAfterChange();
  openConversation(inbox, id);
}

Future<void> _merge(BuildContext context, InboxStore inbox, Record row, List<Record> all) async {
  final others = {for (final other in all) if (other['id'] != row['id']) textOf(other['id']): '${other['name']} ${phoneOf(textOf(other['phone']))}'};
  final source = await pickOne(context, 'العميل المكرر (سيُحذف)', others, '');
  if (source == null || !context.mounted) return;
  final name = all.firstWhere((other) => other['id'] == source)['name'];
  if (!await confirm(context, 'دمج «$name» في «${row['name']}»؟ تنتقل محادثاته إلى «${row['name']}» ويُحذف سجله نهائيًا. لا يمكن التراجع.', 'دمج')) return;
  await inbox.api.data('POST', '/api/customers/${Uri.encodeComponent(textOf(row['id']))}/merge', {'sourceId': source});
  await inbox.refreshAfterChange();
  if (context.mounted) showMessage(context, 'دُمج العميلان');
}

Future<void> _pickImport(BuildContext context, InboxStore inbox) async {
  try {
    final file = await FilePicker.pickFile(type: FileType.custom, allowedExtensions: const ['csv', 'xlsx', 'txt']);
    if (file == null) return;
    final bytes = await file.readAsBytes();
    if (context.mounted) await importCustomers(context, inbox, file.name, bytes);
  } on PlatformException {
    if (context.mounted) showMessage(context, 'تعذر فتح الملفات.');
  }
}

/// Reads the file first and says what it holds; nothing is saved until the person agrees.
Future<void> importCustomers(BuildContext context, InboxStore inbox, String name, Uint8List bytes) async {
  Future<Map> send(Map<String, String> fields) async => await inbox.api.form('/api/customers/import', fields, file: (name, bytes)) as Map;
  final preview = await send({'mode': 'preview'});
  if (!context.mounted) return;
  if ((preview['valid'] as num? ?? 0) == 0) return showMessage(context, 'لا يوجد في الملف رقم جوال صالح.');
  final duplicates = preview['duplicates'] as num? ?? 0;
  final invalid = preview['invalidCount'] as num? ?? 0;
  final stages = {for (final stage in listOf(preview['stages'])) stage: stageName(stage, inbox.user)};
  await openForm(
    context,
    inbox.api,
    'استيراد عملاء',
    [
      for (final status in (preview['statuses'] as List).cast<Record>())
        RecordField(textOf(status['value']), '${textOf(status['value']).isEmpty ? 'بدون حالة' : status['value']} (${status['count']})', kind: FieldKind.choice, options: stages, initial: status['stage']),
    ],
    (body) async {
      final done = await send({'mode': 'commit', 'stageMap': jsonEncode(body)});
      await inbox.refreshAfterChange();
      return ['أُضيف ${done['created']} عميل', if (done['existing'] != 0) '${done['existing']} موجود من قبل', if (done['failed'] != 0) 'تعذر حفظ ${done['failed']}'].join('، ');
    },
    about: '${preview['valid']} عميل صالح من ${preview['total']}${duplicates > 0 ? '، $duplicates مكرر' : ''}${invalid > 0 ? '، $invalid بدون رقم صالح' : ''}.\nاختر المرحلة لكل حالة في الملف ثم احفظ. لا تُرسل أي رسالة لأي عميل.',
  );
}
