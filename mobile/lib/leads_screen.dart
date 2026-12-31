import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_screen.dart' show Pill, customerAvatar, listTime;
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'sections.dart' show adPlatforms;
import 'stages.dart';
import 'theme.dart';
import 'visits.dart';

const _stageNames = {'فاز': 'تم البيع', 'خسر': 'غير مهتم'};
const _clinicNames = {'مؤهل': 'بانتظار تحديد موعد', 'تم الحجز': 'حجز موعدًا', 'فاز': 'تمت الزيارة'};
const _closing = {'فاز', 'خسر'};

/// The stage as people read it (app/dashboard/stage-labels.ts).
String stageName(String stage, User user) => (user.clinic ? _clinicNames[stage] : null) ?? _stageNames[stage] ?? stage;
String stageOf(Conversation item) => item.stage.isEmpty ? 'جديد' : item.stage;

/// A stage in the dashboard's colours (STAGE_COLORS in app/dashboard/components/LeadDetailDrawer.tsx).
Pill stagePill(String stage, User user, {double size = 12}) {
  final (back, color) = switch (stage) {
    'جديد' => (const Color(0xFFDBEAFE), const Color(0xFF1E40AF)),
    'مهتم' => (const Color(0xFFDCFCE7), const Color(0xFF166534)),
    'مؤهل' => (const Color(0xFFCCFBF1), const Color(0xFF115E59)),
    'عرض سعر' => (const Color(0xFFFEF3C7), const Color(0xFF92400E)),
    'تم الحجز' => (const Color(0xFFEDE9FE), const Color(0xFF5B21B6)),
    'فاز' => (const Color(0xFFBBF7D0), const Color(0xFF14532D)),
    'خسر' => (Brand.dangerBack, Brand.dangerText),
    _ => (const Color(0xFFE2E8F0), const Color(0xFF334155)),
  };
  return Pill(stageName(stage, user), back: back, color: color, size: size);
}

/// Moves a lead. Winning or losing one also closes the conversation, as on the dashboard, so it is asked about first.
Future<bool> _move(BuildContext context, InboxStore inbox, Conversation item, String stage) async {
  final closing = _closing.contains(stage);
  if (closing && !await confirm(context, 'نقل ${item.customer} إلى «${stageName(stage, inbox.user)}»؟ ستُغلق المحادثة، وقد تصله رسالة التقييم إذا كانت مفعّلة.', 'نقل')) return false;
  try {
    await inbox.api.updateConversation(item.id, {'pipelineStage': stage, if (closing) 'status': 'closed'});
    await inbox.refreshAfterChange();
    return true;
  } on ApiException catch (error) {
    if (context.mounted) showMessage(context, error.message);
    return false;
  }
}

/// Asks which stage to move to; null when none, or the one it is in, is chosen.
Future<String?> pickStage(BuildContext context, List<String> stages, String current, User user) async {
  final stage = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .7),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 12), child: Semantics(header: true, child: const Text('اختر حالة العميل', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)))),
          Flexible(
            child: ListView(shrinkWrap: true, padding: const EdgeInsets.only(bottom: 12), children: [
              for (final stage in stages)
                ListTile(
                  contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                  title: Align(alignment: AlignmentDirectional.centerStart, child: stagePill(stage, user, size: 16)),
                  trailing: stage == current ? const Icon(Icons.check, color: Brand.actionText) : null,
                  selected: stage == current,
                  selectedTileColor: Brand.soft,
                  onTap: () => Navigator.pop(context, stage),
                ),
            ]),
          ),
        ]),
      ),
    ),
  );
  return stage == current ? null : stage;
}

/// After a stage change, which is already saved: an optional note about it. True when one was written.
Future<bool> askStageNote(BuildContext context, Api api, String id, String stage, User user) async {
  final saved = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        // Dragging the sheet away would skip the question about an unsaved note.
        enableDrag: false,
        builder: (_) => _StageNote(api: api, id: id, stage: stage, user: user),
      ) ??
      false;
  if (saved && context.mounted) showMessage(context, 'تم حفظ الملاحظة');
  return saved;
}

class _StageNote extends StatefulWidget {
  const _StageNote({required this.api, required this.id, required this.stage, required this.user});

  final Api api;
  final String id;
  final String stage;
  final User user;

  @override
  State<_StageNote> createState() => _StageNoteState();
}

class _StageNoteState extends State<_StageNote> {
  final _text = TextEditingController();
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final text = _text.text.trim();
    if (text.isEmpty) return setState(() => _error = 'اكتب الملاحظة أولًا.');
    setState(() => (_saving = true, _error = null));
    try {
      await widget.api.addNote(widget.id, text);
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      // The sheet stays open, so what was written is not lost.
      if (mounted) setState(() => (_saving = false, _error = error.message));
    }
  }

  /// Back, or a tap outside: what was written is not thrown away without asking.
  Future<void> _leave() async {
    if (_saving) return;
    if (_text.text.trim().isNotEmpty && !await confirm(context, 'تتجاهل الملاحظة اللي كتبتها؟', 'تجاهل')) return;
    if (mounted) Navigator.pop(context, false);
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: false,
        onPopInvokedWithResult: (popped, _) {
          if (!popped) _leave();
        },
        child: SafeArea(
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(20, 24, 20, 12 + MediaQuery.viewInsetsOf(context).bottom),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                const Icon(Icons.check_circle, size: 22, color: Brand.action),
                const Text('تغيّرت الحالة إلى', style: TextStyle(fontSize: 16)),
                stagePill(widget.stage, widget.user, size: 15),
              ]),
              const SizedBox(height: 20),
              Semantics(header: true, child: const Text('أضف ملاحظة لفريقك', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold))),
              const SizedBox(height: 4),
              const Text('اختيارية، وما توصل للعميل', style: TextStyle(fontSize: 14, color: Brand.muted)),
              const SizedBox(height: 12),
              TextField(
                controller: _text,
                autofocus: true,
                readOnly: _saving,
                minLines: 3,
                maxLines: 5,
                maxLength: 2000,
                decoration: InputDecoration(hintText: 'مثال: يبي نتواصل معه بعد الراتب', errorText: _error, errorMaxLines: 3, counterText: ''),
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _saving ? null : _save,
                child: Text(_saving ? 'جارٍ الحفظ…' : 'حفظ الملاحظة'),
              ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: _saving ? null : _leave,
                child: const Text('بدون ملاحظة'),
              ),
            ]),
          ),
        ),
      );
}

Future<List<String>> loadStages(Api api) async => listOf((await api.data('GET', '/api/pipeline/stages') as Map)['stages']);

class LeadsPage extends StatefulWidget {
  const LeadsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<LeadsPage> createState() => _LeadsPageState();
}

class _LeadsPageState extends State<LeadsPage> {
  final _search = TextEditingController();
  List<String> _stageList = const [];
  String? _error;
  String? _stage;

  /// Only a car showroom may read its requests, and the app is not told which workspaces are one.
  bool _cars = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    widget.inbox.refresh();
    try {
      final stages = await loadStages(widget.inbox.api);
      if (!mounted) return;
      setState(() {
        _stageList = stages;
        _error = null;
        // The stage that was shown may have been deleted.
        if (!stages.contains(_stage)) _stage = null;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
    if (_cars) return;
    try {
      await widget.inbox.api.data('GET', '/api/car-orders');
      if (mounted) setState(() => _cars = true);
    } on ApiException {
      // Not a showroom.
    }
  }

  Future<void> _manageStages() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => StagesPage(inbox: widget.inbox)));
    if (mounted) await _load();
  }

  void _open(Widget page) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: widget.inbox,
        builder: (context, _) {
          final inbox = widget.inbox;
          final found = inbox.conversations.where((item) => matchesSearch(item, _search.text)).toList();
          final shown = _stage == null ? found : found.where((item) => stageOf(item) == _stage).toList();
          return SectionFrame(
            section: widget.section,
            inbox: inbox,
            onRefresh: _load,
            header: Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 10, children: [
              SearchField(controller: _search, hint: 'ابحث بالاسم أو الجوال', onChanged: () => setState(() {})),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(spacing: 8, children: [
                  ChoiceChip(label: Text('الكل (${found.length})'), selected: _stage == null, onSelected: (_) => setState(() => _stage = null)),
                  for (final stage in _stageList)
                    ChoiceChip(label: Text('${stageName(stage, inbox.user)} (${found.where((item) => stageOf(item) == stage).length})'), selected: _stage == stage, onSelected: (_) => setState(() => _stage = stage)),
                ]),
              ),
            ]),
            children: [
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: ActionRow([
                  inbox.user.clinic
                      ? ('مواعيد العيادة', Icons.event_outlined, () => _open(ClinicDayPage(inbox: inbox)))
                      : ('الزيارات', Icons.event_outlined, () => _open(RecordPage(section: const AppSection('pipeline', 'الزيارات', Icons.event_outlined, inside: true), spec: visitsSpec(), inbox: inbox))),
                  if (_cars) ('طلبات السيارات', Icons.directions_car_outlined, () => _open(RecordPage(section: const AppSection('pipeline', 'طلبات السيارات', Icons.directions_car_outlined, inside: true), spec: carsSpec, inbox: inbox))),
                  if (inbox.user.isOwner) ('إدارة المراحل', Icons.tune, _manageStages),
                ]),
              ),
              if (_error != null) Problem(text: _error!, onRetry: _load),
              if (!inbox.loaded) inbox.error == null ? const Loading() : Problem(text: inbox.error!, onRetry: inbox.refresh),
              if (inbox.loaded && shown.isEmpty) const Empty('لا يوجد عملاء في هذه المرحلة'),
              for (final (index, item) in shown.indexed)
                _LeadRow(
                  item: item,
                  user: inbox.user,
                  first: index == 0,
                  last: index == shown.length - 1,
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LeadPage(inbox: inbox, id: item.id, stages: _stageList))),
                ),
            ],
          );
        },
      );
}

String money(num value) => (value == value.roundToDouble() ? '${value.round()}' : '$value').replaceAllMapped(RegExp(r'(?<=\d)(?=(\d{3})+(?!\d))(?<!\.\d*)'), (_) => ',');

/// One line of the list: who, how far along, and what the deal is worth.
class _LeadRow extends StatelessWidget {
  const _LeadRow({required this.item, required this.user, required this.first, required this.last, required this.onTap});

  final Conversation item;
  final User user;
  final bool first;
  final bool last;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const corner = Radius.circular(14);
    return MergeSemantics(
      child: Material(
        color: Colors.white,
        clipBehavior: Clip.antiAlias,
        borderRadius: BorderRadius.vertical(top: first ? corner : Radius.zero, bottom: last ? corner : Radius.zero),
        child: InkWell(
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
            decoration: last ? null : const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.row))),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
              customerAvatar(item),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
                  Row(spacing: 8, children: [
                    Expanded(child: Text(item.customer, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
                    Text(listTime(item.lastMessageAt, DateTime.now()), style: const TextStyle(fontSize: 12, color: Brand.muted)),
                  ]),
                  Text(item.isAssigned ? item.assignee : unassignedName, style: const TextStyle(fontSize: 13, color: Brand.muted)),
                  Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    stagePill(stageOf(item), user),
                    if (item.adPlatform.isNotEmpty) plainPill('إعلان ${adPlatforms[item.adPlatform] ?? ''}'.trim()),
                    if (item.dealValue > 0) Text('${money(item.dealValue)} ر.س', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900)),
                  ]),
                ]),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

class LeadPage extends StatefulWidget {
  const LeadPage({super.key, required this.inbox, required this.id, required this.stages});

  final InboxStore inbox;
  final String id;
  final List<String> stages;

  @override
  State<LeadPage> createState() => _LeadPageState();
}

class _LeadPageState extends State<LeadPage> {
  Record? _detail;
  String? _error;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final detail = await widget.inbox.api.data('GET', '/api/crm/leads/${Uri.encodeComponent(widget.id)}') as Record;
      if (mounted) setState(() => (_detail = detail, _error = null));
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  Future<void> _change(Future<bool> Function() change) async {
    if (_saving) return;
    setState(() => _saving = true);
    final saved = await change();
    if (saved && mounted) {
      showMessage(context, 'تم الحفظ');
      await _load();
    }
    if (mounted) setState(() => _saving = false);
  }

  Future<void> _pickStage(Conversation item) async {
    final stage = await pickStage(context, widget.stages, stageOf(item), widget.inbox.user);
    if (stage == null || !mounted) return;
    var moved = false;
    await _change(() async => moved = await _move(context, widget.inbox, item, stage));
    if (!moved || !mounted) return;
    if (await askStageNote(context, widget.inbox.api, item.id, stage, widget.inbox.user) && mounted) await _load();
  }

  Map<String, String> get _units => {for (final unit in ((_detail?['projectUnits'] as List?) ?? const []).cast<Record>()) textOf(unit['id']): textOf(unit['name'])};

  Future<void> _addNote() async {
    final saved = await openForm(context, widget.inbox.api, 'ملاحظة على العميل', const [RecordField('text', 'الملاحظة', kind: FieldKind.lines, required: true)], (body) async {
      await widget.inbox.api.addNote(widget.id, textOf(body['text']));
      return 'حُفظت الملاحظة';
    });
    if (saved) await _load();
  }

  Future<void> _pickUnit() async {
    final current = textOf((_detail?['unit'] as Map?)?['id']);
    final picked = await pickOne(context, 'الوحدة المهتم بها', {'': 'بدون وحدة', ..._units}, current);
    if (picked == null || picked == current || !mounted) return;
    await _change(() async {
      try {
        await widget.inbox.api.data('PUT', '/api/crm/leads/${Uri.encodeComponent(widget.id)}/unit', {'unitId': picked.isEmpty ? null : picked});
        return true;
      } on ApiException catch (error) {
        if (mounted) showMessage(context, error.message);
        return false;
      }
    });
  }

  Future<void> _editValue(Conversation item) async {
    final text = TextEditingController(text: item.dealValue == 0 ? '' : '${item.dealValue}');
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('قيمة الصفقة'),
        content: TextField(controller: text, autofocus: true, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(suffixText: 'ر.س')),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('إلغاء')), FilledButton(onPressed: () => Navigator.pop(context, text.text), child: const Text('حفظ'))],
      ),
    );
    if (value == null || !mounted) return;
    final amount = value.trim().isEmpty ? 0 : num.tryParse(value.trim());
    if (amount == null || amount < 0) return showMessage(context, 'اكتب القيمة أرقامًا فقط');
    await _change(() async {
      try {
        await widget.inbox.api.updateConversation(item.id, {'dealValue': amount});
        await widget.inbox.refreshAfterChange();
        return true;
      } on ApiException catch (error) {
        if (mounted) showMessage(context, error.message);
        return false;
      }
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: widget.inbox,
        builder: (context, _) {
          final item = widget.inbox.byId(widget.id);
          return Scaffold(
            appBar: AppBar(title: Text(item?.customer ?? 'تفاصيل العميل')),
            body: item == null ? const Empty('العميل غير موجود') : SafeArea(child: ListView(padding: const EdgeInsets.all(14), children: [_actions(item), ..._facts(item)])),
          );
        },
      );

  Widget _actions(Conversation item) => Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
          Row(spacing: 8, children: [
            stagePill(stageOf(item), widget.inbox.user, size: 15),
            if (item.dealValue > 0) Expanded(child: Text('${money(item.dealValue)} ر.س', textAlign: TextAlign.end, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900))),
          ]),
          ActionRow([
            ('تغيير الحالة', Icons.swap_horiz, _saving || widget.stages.isEmpty ? null : () => _pickStage(item)),
            ('قيمة الصفقة', Icons.payments_outlined, _saving ? null : () => _editValue(item)),
            ('ملاحظة', Icons.sticky_note_2_outlined, _saving ? null : _addNote),
            if (_units.isNotEmpty) ('الوحدة', Icons.apartment, _saving ? null : _pickUnit),
            if (widget.inbox.user.views.contains('inbox')) ('فتح المحادثة', Icons.chat_outlined, () => openConversation(widget.inbox, item.id)),
          ]),
        ]),
      );

  List<Widget> _facts(Conversation item) {
    final detail = _detail;
    if (detail == null) return [_error == null ? const Loading() : Problem(text: _error!, onRetry: _load)];
    final customer = (detail['customer'] as Map?) ?? const {};
    final visit = detail['upcomingVisit'] as Map?;
    final facts = [
      ('الجوال', textOf(customer['phone'])),
      ('البريد', textOf(customer['email'])),
      ('الموظف', textOf(detail['assignee'])),
      ('مهتم بـ', textOf(detail['project'])),
      ('الوحدة', textOf((detail['unit'] as Map?)?['name'])),
      ('المصدر', textOf(detail['source'])),
      ('أول تواصل', dateOf(detail['firstContactAt'])),
      ('آخر نشاط', dateOf(detail['lastActivityAt'])),
      ('الوسوم', listOf(detail['tags']).join('، ')),
      (widget.inbox.user.clinic ? 'الموعد القادم' : 'الزيارة القادمة', visit == null ? '' : '${visit['date']} ${visit['time']}'),
      for (final answer in ((detail['answers'] as List?) ?? const []).cast<Map>()) (textOf(answer['question']), textOf(answer['answer'])),
    ];
    final timeline = ((detail['timeline'] as List?) ?? const []).cast<Record>();
    String entry(Record row) => row['kind'] == 'stage' ? 'من ${stageName(textOf(row['from']), widget.inbox.user)} إلى ${stageName(textOf(row['to']), widget.inbox.user)}' : textOf(row['text']);
    return [
      Panel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [for (final (label, value) in facts) if (value.isNotEmpty) Fact(label, value)])),
      if (timeline.isNotEmpty) Padding(padding: const EdgeInsets.fromLTRB(2, 14, 2, 4), child: Semantics(header: true, child: const Text('الخط الزمني', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)))),
      for (final row in timeline)
        Panel(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
            Text(entry(row)),
            Text([textOf(row['actor']), dateOf(row['at'])].where((part) => part.isNotEmpty).join('، '), style: const TextStyle(fontSize: 13, color: Brand.muted)),
          ]),
        ),
    ];
  }
}
