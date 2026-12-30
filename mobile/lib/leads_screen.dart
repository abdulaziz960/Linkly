import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_screen.dart' show Pill, customerAvatar, listTime;
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'sections.dart' show adPlatforms;
import 'theme.dart';

const _stageNames = {'فاز': 'تم البيع', 'خسر': 'غير مهتم'};
const _clinicNames = {'مؤهل': 'بانتظار تحديد موعد', 'تم الحجز': 'حجز موعدًا', 'فاز': 'تمت الزيارة'};
const _closing = {'فاز', 'خسر'};

/// The stage as people read it (app/dashboard/stage-labels.ts).
String stageName(String stage, User user) => (user.clinic ? _clinicNames[stage] : null) ?? _stageNames[stage] ?? stage;
String stageOf(Conversation item) => item.stage.isEmpty ? 'جديد' : item.stage;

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
    builder: (context) => SafeArea(
      child: ListView(shrinkWrap: true, children: [
        for (final stage in stages) ListTile(title: Text(stageName(stage, user)), selected: stage == current, onTap: () => Navigator.pop(context, stage)),
      ]),
    ),
  );
  return stage == current ? null : stage;
}

/// After a stage change, which is already saved: an optional note about it. True when one was written.
Future<bool> askStageNote(BuildContext context, Api api, String id) async => await showDialog<bool>(context: context, builder: (_) => _StageNote(api: api, id: id)) ?? false;

class _StageNote extends StatefulWidget {
  const _StageNote({required this.api, required this.id});

  final Api api;
  final String id;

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
      // The dialog stays open, so what was written is not lost.
      if (mounted) setState(() => (_saving = false, _error = error.message));
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('ملاحظة على تغيير الحالة'),
        content: TextField(
          controller: _text,
          autofocus: true,
          minLines: 2,
          maxLines: 5,
          maxLength: 2000,
          decoration: InputDecoration(hintText: 'اختيارية، يشوفها فريقك فقط', errorText: _error, counterText: ''),
        ),
        actions: [
          TextButton(onPressed: _saving ? null : () => Navigator.pop(context, false), child: const Text('بدون ملاحظة')),
          TextButton(onPressed: _saving ? null : _save, child: const Text('حفظ الملاحظة')),
        ],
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
      if (mounted) setState(() => (_stageList = stages, _error = null));
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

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
              TextField(controller: _search, onChanged: (_) => setState(() {}), decoration: const InputDecoration(hintText: 'ابحث بالاسم أو الجوال', isDense: true, suffixIcon: Icon(Icons.search, size: 20))),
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
    final stage = stageOf(item);
    final name = stageName(stage, user);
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
                    switch (stage) { 'فاز' => goodPill(name), 'خسر' => badPill(name), 'جديد' => plainPill(name), _ => Pill(name, back: Brand.soft, color: Brand.actionText, size: 12) },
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
    if (await askStageNote(context, widget.inbox.api, item.id) && mounted) await _load();
  }

  Future<void> _editValue(Conversation item) async {
    final text = TextEditingController(text: item.dealValue == 0 ? '' : '${item.dealValue}');
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('قيمة الصفقة'),
        content: TextField(controller: text, autofocus: true, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(suffixText: 'ر.س')),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('إلغاء')), TextButton(onPressed: () => Navigator.pop(context, text.text), child: const Text('حفظ'))],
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
            appBar: AppBar(title: Text(item?.customer ?? 'تفاصيل العميل', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
            body: item == null ? const Empty('العميل غير موجود') : SafeArea(child: ListView(padding: const EdgeInsets.all(14), children: [_actions(item), ..._facts(item)])),
          );
        },
      );

  Widget _actions(Conversation item) => Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
          goodPill(stageName(stageOf(item), widget.inbox.user)),
          Wrap(spacing: 6, children: [
            TextButton.icon(onPressed: _saving || widget.stages.isEmpty ? null : () => _pickStage(item), icon: const Icon(Icons.swap_horiz, size: 18), label: const Text('تغيير المرحلة')),
            TextButton.icon(onPressed: _saving ? null : () => _editValue(item), icon: const Icon(Icons.payments_outlined, size: 18), label: const Text('قيمة الصفقة')),
            if (widget.inbox.user.views.contains('inbox')) TextButton.icon(onPressed: () => openConversation(widget.inbox, item.id), icon: const Icon(Icons.chat_outlined, size: 18), label: const Text('فتح المحادثة')),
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
      ('قيمة الصفقة', item.dealValue > 0 ? '${money(item.dealValue)} ر.س' : ''),
      ('الوسوم', listOf(detail['tags']).join('، ')),
      (widget.inbox.user.clinic ? 'الموعد القادم' : 'الزيارة القادمة', visit == null ? '' : '${visit['date']} ${visit['time']}'),
      for (final answer in ((detail['answers'] as List?) ?? const []).cast<Map>()) (textOf(answer['question']), textOf(answer['answer'])),
    ];
    final timeline = ((detail['timeline'] as List?) ?? const []).cast<Record>();
    String entry(Record row) => row['kind'] == 'stage' ? 'من ${stageName(textOf(row['from']), widget.inbox.user)} إلى ${stageName(textOf(row['to']), widget.inbox.user)}' : textOf(row['text']);
    return [
      Panel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [for (final (label, value) in facts) if (value.isNotEmpty) Fact(label, value)])),
      if (timeline.isNotEmpty) Padding(padding: const EdgeInsets.fromLTRB(2, 14, 2, 4), child: Semantics(header: true, child: const Text('الخط الزمني', style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold)))),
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
