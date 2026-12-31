import 'package:material_ui/material_ui.dart';

import 'inbox_store.dart';
import 'leads_screen.dart' show money;
import 'menu.dart';
import 'records.dart';

const trackingStages = {'preparing': 'قيد التجهيز', 'ready': 'جاهز للاستلام', 'shipped': 'تم الشحن', 'delivered': 'تم التسليم'};

/// The delivery stage of an order. The customer is told, so the form says so.
Future<void> trackOrder(BuildContext context, InboxStore inbox, Record order) async {
  final tracking = (order['tracking'] as Map?)?.cast<String, dynamic>();
  await openForm(
    context,
    inbox.api,
    'تجهيز الطلب وتوصيله',
    [
      const RecordField('stage', 'المرحلة', kind: FieldKind.choice, options: trackingStages, initial: 'preparing'),
      RecordField('prepMinutes', 'يجهز خلال (دقيقة، اختياري)', kind: FieldKind.number, when: (values) => values['stage'] == 'preparing'),
      RecordField('carrier', 'شركة الشحن', when: (values) => values['stage'] == 'shipped'),
      RecordField('trackingNumber', 'رقم التتبع', when: (values) => values['stage'] == 'shipped'),
      RecordField('trackingUrl', 'رابط التتبع', when: (values) => values['stage'] == 'shipped'),
    ],
    (body) async {
      final answer = await inbox.api.data('PUT', '/api/catalog/orders/${order['id']}/tracking', {...body, 'prepMinutes': int.tryParse(textOf(body['prepMinutes']))}..removeWhere((_, value) => value == null)) as Map;
      return answer['notified'] == true ? 'حُفظت المرحلة وأُبلغ العميل' : 'حُفظت المرحلة، ولم تصل للعميل رسالة';
    },
    row: tracking,
    about: 'تصل للعميل رسالة بالمرحلة الجديدة.',
  );
}

const _kinds = {'percent': 'نسبة %', 'fixed': 'مبلغ ثابت', 'free_item': 'منتج مجاني'};

final _discounts = RecordSpec(
  path: '/api/catalog/discounts',
  addLabel: 'إضافة كود خصم',
  empty: 'لا توجد أكواد خصم بعد',
  canEdit: (_, _) => false,
  title: (row) => textOf(row['code']),
  pills: (row, _) => [row['active'] == true ? goodPill('يعمل') : badPill('متوقف'), plainPill('${_kinds[row['kind']] ?? ''} ${row['kind'] == 'free_item' ? '' : textOf(row['value'])}'.trim())],
  details: (row, _) => [
    ('أقل طلب', (row['minOrder'] as num? ?? 0) > 0 ? '${row['minOrder']} ر.س' : ''),
    ('الاستخدام', '${row['usedCount'] ?? 0}${(row['maxUses'] as num? ?? 0) > 0 ? ' من ${row['maxUses']}' : ''}'),
    ('ينتهي', dateOf(row['expiresAt'])),
  ],
  fields: [
    const RecordField('code', 'الكود', required: true, hint: 'من 3 إلى 20 حرفًا أو رقمًا'),
    const RecordField('kind', 'نوع الخصم', kind: FieldKind.choice, options: {'percent': 'نسبة %', 'fixed': 'مبلغ ثابت'}, initial: 'percent'),
    const RecordField('value', 'القيمة', kind: FieldKind.number, required: true),
    RecordField('minOrder', 'أقل مبلغ للطلب (اختياري)', kind: FieldKind.number, write: (value) => num.tryParse(textOf(value)) ?? 0),
    RecordField('maxUses', 'عدد مرات الاستخدام', kind: FieldKind.number, hint: 'اتركه فارغًا لاستخدام غير محدود', write: (value) => int.tryParse(textOf(value)) ?? 0),
    const RecordField('expiresAt', 'ينتهي في (اختياري)', kind: FieldKind.date),
  ],
  actions: (row, _) => [
    RecordAction(row['active'] == true ? 'إيقاف' : 'تشغيل', row['active'] == true ? Icons.pause_circle_outline : Icons.play_circle_outline, (_, inbox) => inbox.api.data('PATCH', '/api/catalog/discounts/${row['id']}', {'active': row['active'] != true}), done: 'تم التغيير'),
    RecordAction('حذف', Icons.delete_outline, (_, inbox) => inbox.api.data('DELETE', '/api/catalog/discounts/${row['id']}'), confirm: 'حذف كود «${row['code']}» نهائيًا؟', done: 'حُذف الكود'),
  ],
);

List<RecordAction> orderTools(InboxStore inbox) => [
      RecordAction('إقفال اليوم', Icons.point_of_sale_outlined, (context, inbox) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => StoreDayPage(inbox: inbox)))),
      RecordAction('أكواد الخصم', Icons.sell_outlined, (context, inbox) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RecordPage(section: const AppSection('catalog', 'أكواد الخصم', Icons.sell_outlined, inside: true), spec: _discounts, inbox: inbox)))),
    ];

/// The day's sales and the cash shift.
class StoreDayPage extends StatefulWidget {
  const StoreDayPage({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  State<StoreDayPage> createState() => _StoreDayPageState();
}

class _StoreDayPageState extends State<StoreDayPage> with PageWork {
  /// Today in Riyadh, as the server counts days.
  DateTime _day = DateUtils.dateOnly(DateTime.now().toUtc().add(const Duration(hours: 3)));
  Record _report = const {};
  Record _shift = const {};

  @override
  Future<void> fetch() async {
    final api = widget.inbox.api;
    final [report, shift] = await Future.wait([api.data('GET', '/api/catalog/daily-report?day=${_day.toIso8601String().substring(0, 10)}'), api.data('GET', '/api/catalog/shifts')]);
    _report = report as Record;
    _shift = shift as Record;
  }

  void _move(int days) {
    setState(() => (_day = DateTime(_day.year, _day.month, _day.day + days), loaded = false));
    load();
  }

  Future<void> _change(bool open) async {
    final saved = await openForm(
      context,
      widget.inbox.api,
      open ? 'فتح وردية' : 'إقفال الوردية',
      [RecordField('amount', open ? 'النقد في الدرج الآن' : 'النقد الذي عددته', kind: FieldKind.number, required: true), if (!open) const RecordField('note', 'ملاحظة')],
      (body) async {
        await widget.inbox.api.data('POST', '/api/catalog/shifts', {...body, 'action': open ? 'open' : 'close'});
        return open ? 'فُتحت الوردية' : 'أُقفلت الوردية';
      },
    );
    if (saved) await load();
  }

  String _money(Object? value) => '${money(value as num? ?? 0)} ${_report['currency'] == 'SAR' ? 'ر.س' : textOf(_report['currency'])}';

  @override
  Widget build(BuildContext context) {
    final today = DateUtils.dateOnly(DateTime.now().toUtc().add(const Duration(hours: 3)));
    return DetailFrame(title: 'إقفال اليوم', onRefresh: load, children: [
      Row(children: [
        IconButton(tooltip: 'اليوم السابق', icon: const Icon(Icons.chevron_left), onPressed: () => _move(-1)),
        Expanded(child: Text(DateUtils.isSameDay(_day, today) ? 'اليوم' : _day.toIso8601String().substring(0, 10), textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
        IconButton(tooltip: 'اليوم التالي', icon: const Icon(Icons.chevron_right), onPressed: _day.isBefore(today) ? () => _move(1) : null),
      ]),
      ...bodyOr(() {
        final follow = (_report['followUp'] as Map?) ?? const {};
        final open = _shift['open'] as Map?;
        final live = (_shift['live'] as Map?) ?? const {};
        final products = ((_report['products'] as List?) ?? const []).cast<Record>();
        return [
          InfoPanel('المبيعات: ${_money(_report['sales'])}', body: [
            Fact('الطلبات', textOf(_report['orderCount'] ?? 0)),
            Fact('مدفوع', _money(_report['paid'])),
            Fact('بحاجة متابعة', '${follow['count'] ?? 0} (${_money(follow['total'])})'),
            Fact('متوسط الطلب', _money(_report['average'])),
            Fact('الخصومات', _money(_report['discounts'])),
            Fact('التوصيل', _money(_report['deliveryFees'])),
          ]),
          InfoPanel('الوردية', pills: [open == null ? plainPill('لا توجد وردية مفتوحة') : goodPill('مفتوحة منذ ${whenOf(open['openedAt'])}')], body: [
            if (open != null) Fact('المبيعات', _money(live['sales'])),
            if (open != null) Fact('النقد المتوقع في الدرج', _money(live['expectedCash'])),
          ], actions: [(open == null ? 'فتح وردية' : 'إقفال الوردية', Icons.point_of_sale_outlined, busy ? null : () => _change(open == null))]),
          if (products.isNotEmpty) InfoPanel('الأكثر مبيعًا', body: [for (final row in products.take(10)) Fact(textOf(row['name']), '${row['quantity']} × (${_money(row['total'])})')]),
        ];
      }),
    ]);
  }
}
