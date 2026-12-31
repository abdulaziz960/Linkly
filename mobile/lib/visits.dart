import 'package:material_ui/material_ui.dart';

import 'inbox_store.dart';
import 'menu.dart';
import 'records.dart';

String _dayText(DateTime day) => day.toIso8601String().substring(0, 10);

/// Today in Riyadh, as the server counts days.
DateTime _today() => DateUtils.dateOnly(DateTime.now().toUtc().add(const Duration(hours: 3)));

Widget _visitPill(Record row) => switch (row['status']) { 'محجوز' => warnPill('محجوز'), 'تم الحضور' => goodPill('حضر'), 'لم يحضر' => badPill('لم يحضر'), final other => plainPill(textOf(other)) };

/// Visits to a project or a branch, from today on.
RecordSpec visitsSpec() => RecordSpec(
      path: '/api/crm/visits?from=${_dayText(_today())}',
      rows: (data) => (data as Map)['visits'] as List,
      empty: 'لا توجد زيارات قادمة',
      addLabel: 'حجز زيارة',
      add: (context, inbox) => openForm(
        context,
        inbox.api,
        'حجز زيارة',
        [
          const RecordField('customerName', 'اسم العميل', required: true),
          const RecordField('customerPhone', 'رقم الجوال', kind: FieldKind.phone, required: true),
          const RecordField('date', 'اليوم', kind: FieldKind.date, required: true),
          const RecordField('time', 'الوقت', kind: FieldKind.time, initial: '16:00'),
          RecordField('projectId', 'المشروع', kind: FieldKind.choice, options: const {'': 'بدون مشروع'}, initial: '', loadOptions: (api) async => {
                for (final row in ((await api.data('GET', '/api/crm/projects') as Map)['projects'] as List).cast<Record>()) textOf(row['id']): textOf(row['name']),
              }),
          const RecordField('notes', 'ملاحظات', kind: FieldKind.lines),
        ],
        (body) async {
          await inbox.api.data('POST', '/api/crm/visits', body);
          return 'حُجزت الزيارة';
        },
      ),
      title: (row) => textOf(row['customerName']),
      pills: (row, _) => [_visitPill(row)],
      details: (row, _) => [('الموعد', '${row['date']}  ${row['time']}'), ('الجوال', textOf(row['customerPhone'])), ('المشروع', textOf(row['projectName'])), ('الموظف', textOf(row['employee'])), ('ملاحظات', textOf(row['notes']))],
      actions: (row, _) => [
        if (textOf(row['conversationId']).isNotEmpty) RecordAction('المحادثة', Icons.chat_outlined, (_, inbox) async => openConversation(inbox, textOf(row['conversationId'])), opensInbox: true),
        if (row['status'] == 'محجوز') ...[
          RecordAction('حضر', Icons.check, (_, inbox) => _mark(inbox, '/api/crm/visits', row, 'تم الحضور')),
          RecordAction('لم يحضر', Icons.person_off_outlined, (_, inbox) => _mark(inbox, '/api/crm/visits', row, 'لم يحضر')),
          RecordAction('إلغاء الزيارة', Icons.block, (_, inbox) => _mark(inbox, '/api/crm/visits', row, 'ملغي'), confirm: 'إلغاء زيارة «${row['customerName']}»؟'),
        ],
      ],
    );

Future<void> _mark(InboxStore inbox, String path, Record row, String status) => inbox.api.data('PATCH', path, {'id': row['id'], 'status': status});

const _payments = {'cash': 'كاش', 'finance': 'تمويل', 'tamara': 'تمارا', '': 'غير محدد'};
const _carStates = ['جديد', 'جاري العمل', 'تم البيع', 'ملغي'];

/// A car showroom's requests.
final carsSpec = RecordSpec(
  path: '/api/car-orders',
  rows: (data) => (data as Map)['orders'] as List,
  addLabel: 'إضافة طلب',
  empty: 'لا توجد طلبات سيارات بعد',
  canEdit: (_, _) => false,
  title: (row) => textOf(row['customerName']),
  subtitle: (row) => [row['car'], row['trim'], row['color']].map(textOf).where((part) => part.isNotEmpty).join('، '),
  pills: (row, _) => [row['status'] == 'تم البيع' ? goodPill('تم البيع') : row['status'] == 'ملغي' ? badPill('ملغي') : warnPill(textOf(row['status'])), plainPill(_payments[row['paymentMethod']] ?? textOf(row['paymentMethod']))],
  details: (row, _) => [('السعر', textOf(row['price']).isEmpty ? '' : '${row['price']} ر.س'), ('الجوال', textOf(row['customerPhone'])), ('الموظف', textOf(row['assignee'])), ('المدينة', textOf(row['city'])), ('ملاحظات', textOf(row['notes'])), ('رقم الطلب', textOf(row['orderNumber']))],
  fields: const [
    RecordField('customerName', 'اسم العميل', required: true),
    RecordField('customerPhone', 'رقم الجوال', kind: FieldKind.phone, required: true),
    RecordField('car', 'السيارة', required: true),
    RecordField('trim', 'الفئة'),
    RecordField('color', 'اللون'),
    RecordField('price', 'السعر', kind: FieldKind.number, write: textOf),
    RecordField('paymentMethod', 'طريقة الدفع', kind: FieldKind.choice, options: _payments, initial: ''),
  ],
  actions: (row, _) => [
    if (textOf(row['conversationId']).isNotEmpty) RecordAction('المحادثة', Icons.chat_outlined, (_, inbox) async => openConversation(inbox, textOf(row['conversationId'])), opensInbox: true),
    RecordAction('تغيير الحالة', Icons.swap_horiz, (context, inbox) async {
      final picked = await pickOne(context, 'حالة الطلب', {for (final state in _carStates) state: state}, textOf(row['status']));
      if (picked != null && picked != row['status']) await inbox.api.data('PATCH', '/api/car-orders/${row['id']}', {'status': picked});
    }),
  ],
);

/// One day of the clinic: each doctor, their appointments and what is free.
class ClinicDayPage extends StatefulWidget {
  const ClinicDayPage({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  State<ClinicDayPage> createState() => _ClinicDayPageState();
}

class _ClinicDayPageState extends State<ClinicDayPage> with PageWork {
  static const _path = '/api/clinic/appointments';
  DateTime _day = _today();
  List<Record> _doctors = const [];
  List<Record> _visits = const [];

  Future<Record> _read(DateTime day) async => await widget.inbox.api.data('GET', '$_path?date=${_dayText(day)}') as Record;

  @override
  Future<void> fetch() async {
    final asked = _day;
    final data = await _read(asked);
    if (asked != _day) return; // Another day was chosen meanwhile.
    _doctors = (data['doctors'] as List).cast<Record>();
    _visits = (data['appointments'] as List).cast<Record>();
  }

  void _show(DateTime day) {
    setState(() => (_day = day, loaded = false));
    load();
  }

  Future<DateTime?> _pickDay(DateTime shown) => showDatePicker(context: context, initialDate: shown, firstDate: _today().subtract(const Duration(days: 365)), lastDate: _today().add(const Duration(days: 365)));

  Future<void> _book(Record doctor) async {
    final time = await pickOne(context, 'وقت الموعد عند ${doctor['name']}', {for (final time in listOf(doctor['free'])) time: time}, '');
    if (time == null || !mounted) return;
    final saved = await openForm(context, widget.inbox.api, 'موعد $time عند ${doctor['name']}', const [
      RecordField('patientName', 'اسم المريض', required: true),
      RecordField('patientPhone', 'رقم الجوال', kind: FieldKind.phone, required: true),
      RecordField('notes', 'ملاحظات', kind: FieldKind.lines),
    ], (body) async {
      await widget.inbox.api.data('POST', _path, {...body, 'doctorId': doctor['id'], 'date': _dayText(_day), 'time': time});
      return 'حُجز الموعد';
    });
    if (saved) await load();
  }

  Future<void> _moveVisit(Record visit) async {
    final day = await _pickDay(_day);
    if (day == null || !mounted) return;
    await act(() async {
      final doctors = ((await _read(day))['doctors'] as List).cast<Record>();
      final free = {for (final doctor in doctors) for (final time in listOf(doctor['free'])) '${doctor['id']}|$time': '$time، ${doctor['name']}'};
      if (!mounted) return null;
      if (free.isEmpty) return 'لا يوجد وقت متاح في ${_dayText(day)}';
      final picked = await pickOne(context, 'الوقت الجديد في ${_dayText(day)}', free, '');
      if (picked == null) return null;
      final cut = picked.lastIndexOf('|');
      await widget.inbox.api.data('PATCH', _path, {'id': visit['id'], 'doctorId': picked.substring(0, cut), 'date': _dayText(day), 'time': picked.substring(cut + 1)});
      return 'نُقل الموعد';
    });
  }

  void _markVisit(Record visit, String status, {String? ask}) => act(() async {
        await _mark(widget.inbox, _path, visit, status);
        return null;
      }, done: 'تم الحفظ', ask: ask, button: 'إلغاء الموعد');

  @override
  Widget build(BuildContext context) => DetailFrame(title: 'مواعيد العيادة', onRefresh: load, children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(spacing: 8, children: [
            for (var index = 0; index < 8; index++)
              if (DateTime(_today().year, _today().month, _today().day + index) case final day)
                ChoiceChip(label: Text(index == 0 ? 'اليوم' : index == 1 ? 'غدًا' : '${day.day}/${day.month}'), selected: DateUtils.isSameDay(day, _day), onSelected: (_) => _show(day)),
            ActionChip(label: const Text('تاريخ آخر'), onPressed: () async {
              final day = await _pickDay(_day);
              if (day != null && mounted) _show(day);
            }),
          ]),
        ),
        const SizedBox(height: 8),
        ...bodyOr(() => [
              if (_doctors.isEmpty) const Empty('أضف الأطباء ودوامهم من لوحة التحكم لتظهر المواعيد هنا'),
              for (final doctor in _doctors) ...[
                InfoPanel(textOf(doctor['name']), about: [doctor['specialty'], doctor['branchName']].map(textOf).where((part) => part.isNotEmpty).join('، '), pills: [
                  if (doctor['away'] == true) badPill('إجازة') else plainPill('${listOf(doctor['free']).length} وقت متاح'),
                ], actions: [if (listOf(doctor['free']).isNotEmpty) ('حجز موعد', Icons.add, busy ? null : () => _book(doctor))]),
                for (final visit in _visits)
                  if (visit['doctorId'] == doctor['id'])
                    Padding(
                      padding: const EdgeInsetsDirectional.only(start: 16),
                      child: InfoPanel('${visit['time']}  ${visit['customerName']}', about: [visit['customerPhone'], visit['notes']].map(textOf).where((part) => part.isNotEmpty).join('، '), pills: [_visitPill(visit)], actions: [
                        if (visit['status'] == 'محجوز') ...[
                          ('حضر', Icons.check, busy ? null : () => _markVisit(visit, 'تم الحضور')),
                          ('لم يحضر', Icons.person_off_outlined, busy ? null : () => _markVisit(visit, 'لم يحضر')),
                          ('نقل الموعد', Icons.event_outlined, busy ? null : () => _moveVisit(visit)),
                          ('إلغاء', Icons.block, busy ? null : () => _markVisit(visit, 'ملغي', ask: 'إلغاء موعد «${visit['customerName']}»؟')),
                        ],
                      ]),
                    ),
              ],
            ]),
      ]);
}
