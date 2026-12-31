import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'records.dart';
import 'theme.dart';

/// lib/support-labels.ts at the root.
const _states = {'new': 'جديدة', 'open': 'مفتوحة', 'in_progress': 'قيد المعالجة', 'waiting_customer': 'بانتظار ردك', 'waiting_support': 'بانتظار الدعم', 'resolved': 'تم الحل', 'closed': 'مغلقة'};
const _priorities = {'low': 'منخفضة', 'normal': 'عادية', 'high': 'عالية', 'urgent': 'عاجلة'};
const _categories = {
  'technical': 'مشكلة تقنية', 'account': 'الحساب', 'billing': 'الفواتير', 'subscription': 'الاشتراك', 'whatsapp': 'واتساب',
  'integrations': 'التكاملات', 'api': 'واجهة برمجية (API)', 'bug': 'بلاغ عن خلل', 'feature_request': 'طلب ميزة', 'other': 'أخرى',
};

const _picture = RecordField('picture', 'صورة توضح المشكلة (اختياري)', kind: FieldKind.image);

Map<String, String>? _attachment(Object? picture) => textOf(picture).isEmpty ? null : {'type': 'image', 'name': 'screenshot.jpg', 'mimeType': 'image/jpeg', 'dataUrl': textOf(picture)};

Widget _statePill(Record ticket) {
  final state = textOf(ticket['status']);
  final label = _states[state] ?? state;
  return state == 'waiting_customer' ? warnPill(label) : state == 'resolved' ? goodPill(label) : plainPill(label);
}

class TicketsPage extends StatefulWidget {
  const TicketsPage({super.key, required this.api});

  final Api api;

  @override
  State<TicketsPage> createState() => _TicketsPageState();
}

class _TicketsPageState extends State<TicketsPage> with PageWork {
  List<Record> _tickets = const [];

  @override
  Future<void> fetch() async => _tickets = (await widget.api.data('GET', '/api/support/tickets') as List).cast<Record>();

  Future<void> _new() async {
    final sent = await openForm(
      context,
      widget.api,
      'تذكرة جديدة',
      const [
        RecordField('subject', 'عنوان المشكلة', required: true),
        RecordField('category', 'النوع', kind: FieldKind.choice, options: _categories, initial: 'technical'),
        RecordField('priority', 'الأهمية', kind: FieldKind.choice, options: _priorities, initial: 'normal'),
        RecordField('description', 'الوصف', kind: FieldKind.lines, required: true),
        _picture,
      ],
      (body) async {
        await widget.api.data('POST', '/api/support/tickets', {...body..removeWhere((key, _) => key == 'picture'), 'attachments': [?_attachment(body['picture'])]});
        return 'وصلت تذكرتك إلى فريق الدعم';
      },
    );
    if (sent) await load();
  }

  @override
  Widget build(BuildContext context) => DetailFrame(title: 'الدعم الفني', onRefresh: load, children: [
        FilledButton.icon(onPressed: _new, icon: const Icon(Icons.add), label: const Text('تذكرة جديدة')),
        const SizedBox(height: 8),
        ...bodyOr(() => [
              if (_tickets.isEmpty) const Empty('لا توجد تذاكر بعد'),
              for (final ticket in _tickets)
                InfoPanel(
                  textOf(ticket['subject']),
                  about: '${textOf(ticket['ticketNumber'])}، ${dateOf(ticket['updatedAt'])}',
                  pills: [_statePill(ticket), plainPill(_categories[ticket['category']] ?? textOf(ticket['category']))],
                  onTap: () async {
                    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TicketPage(api: widget.api, id: textOf(ticket['id']))));
                    if (mounted) await load();
                  },
                ),
            ]),
      ]);
}

class TicketPage extends StatefulWidget {
  const TicketPage({super.key, required this.api, required this.id});

  final Api api;
  final String id;

  @override
  State<TicketPage> createState() => _TicketPageState();
}

class _TicketPageState extends State<TicketPage> with PageWork {
  Record _ticket = const {};

  String get _path => '/api/support/tickets/${Uri.encodeComponent(widget.id)}';

  @override
  Future<void> fetch() async => _ticket = await widget.api.data('GET', _path) as Record;

  Future<void> _reply() async {
    final sent = await openForm(context, widget.api, 'رد على التذكرة', const [RecordField('text', 'الرد', kind: FieldKind.lines), _picture], (body) async {
      await widget.api.data('POST', '$_path/messages', {'text': body['text'], 'attachment': ?_attachment(body['picture'])});
      return 'أُرسل ردك';
    });
    if (sent) await load();
  }

  @override
  Widget build(BuildContext context) => DetailFrame(title: loaded ? textOf(_ticket['ticketNumber']) : 'التذكرة', onRefresh: load, children: bodyOr(() {
        final done = const {'resolved', 'closed'}.contains(_ticket['status']);
        return [
          InfoPanel(textOf(_ticket['subject']), pills: [_statePill(_ticket), plainPill(_categories[_ticket['category']] ?? ''), plainPill('الأهمية: ${_priorities[_ticket['priority']] ?? ''}')], actions: [
            ('رد', Icons.reply, busy ? null : _reply),
            if (done)
              ('إعادة فتح التذكرة', Icons.undo, busy ? null : () => act(() async {
                    await widget.api.data('PATCH', _path, {'action': 'reopen'});
                    return null;
                  }, done: 'فُتحت التذكرة من جديد')),
          ]),
          for (final message in ((_ticket['messages'] as List?) ?? const []).cast<Record>())
            Panel(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
                Text(message['senderType'] == 'customer' ? textOf(message['senderName']) : message['senderType'] == 'system' ? 'النظام' : 'دعم لنكلي، ${textOf(message['senderName'])}', style: TextStyle(fontWeight: FontWeight.bold, color: message['senderType'] == 'customer' ? Brand.ink : Brand.actionText)),
                if (textOf(message['text']).isNotEmpty) SelectableText(textOf(message['text'])),
                if (textOf(message['attachmentUrl']).isNotEmpty) _file(message),
                Text(whenOf(message['createdAt']), style: const TextStyle(fontSize: 13, color: Brand.muted)),
              ]),
            ),
        ];
      }));

  /// Attachments arrive inside the answer, as data addresses.
  Widget _file(Record message) {
    final url = textOf(message['attachmentUrl']);
    final bytes = message['attachmentType'] == 'image' && url.startsWith('data:') ? UriData.parse(url).contentAsBytes() : null;
    if (bytes == null) return Text('مرفق: ${textOf(message['attachmentName'])} (يُفتح من لوحة التحكم)', style: const TextStyle(color: Brand.muted));
    return ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.memory(bytes, height: 220, fit: BoxFit.contain, semanticLabel: textOf(message['attachmentName'])));
  }
}

