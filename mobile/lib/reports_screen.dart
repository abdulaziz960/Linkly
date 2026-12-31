import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_screen.dart' show waitText;
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart';
import 'reports.dart';
import 'theme.dart';

class _Figures extends StatelessWidget {
  const _Figures(this.items);

  final List<(String, String)> items;

  @override
  Widget build(BuildContext context) => Panel(
        child: Column(spacing: 12, children: [
          for (final (label, value) in items)
            MergeSemantics(
              child: Row(spacing: 12, children: [
                Expanded(child: Text(label, style: const TextStyle(fontSize: 15, color: Brand.muted))),
                // A missing number must not shout like a number.
                Text(value, style: value == 'غير متاح' ? const TextStyle(fontSize: 15, color: Brand.muted) : const TextStyle(fontSize: 20, height: 1.3, fontWeight: FontWeight.bold)),
              ]),
            ),
        ]),
      );
}

/// A share of a whole, drawn; the words beside it say the same.
class _Bar extends StatelessWidget {
  const _Bar(this.percent, {this.height = 10, this.rest = Brand.line});

  final int percent;
  final double height;
  final Color rest;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: SizedBox(
            height: height,
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (percent > 0) Expanded(flex: percent, child: const ColoredBox(color: Brand.action)),
              if (percent < 100) Expanded(flex: 100 - percent, child: ColoredBox(color: rest)),
            ]),
          ),
        ),
      );
}

const _openShare = Color(0xFF9FD3CC);
const _lead = TextStyle(fontSize: 36, height: 1.25, fontWeight: FontWeight.w900);
const _second = TextStyle(fontSize: 24, height: 1.3, fontWeight: FontWeight.bold);
const _question = TextStyle(fontSize: 15, fontWeight: FontWeight.w500);

/// What the owner opens the page for: how fast customers are answered.
class _Speed extends StatelessWidget {
  const _Speed(this.report);

  final Report report;

  @override
  Widget build(BuildContext context) {
    final within = report.withinSla;
    return Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        MergeSemantics(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('متوسط أول رد', style: _question), Text(durationText(report.firstReply), style: _lead)])),
        if (within != null) ...[
          const SizedBox(height: 10),
          _Bar(within),
          const SizedBox(height: 8),
          Text('$within% من أول الردود خلال $slaMinutes دقيقة${report.late > 0 ? '، وتأخر ${report.late}' : ''}', style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.muted)),
        ],
      ]),
    );
  }
}

class _Volume extends StatelessWidget {
  const _Volume(this.report);

  final Report report;

  Widget _part(Color color, String text) => Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
        Container(width: 10, height: 10, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
        Text(text, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
      ]);

  @override
  Widget build(BuildContext context) => Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          MergeSemantics(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('إجمالي المحادثات', style: _question), Text('${report.total}', style: _second)])),
          if (report.total > 0) ...[
            const SizedBox(height: 10),
            _Bar(percent(report.closed, report.total)!, rest: _openShare),
            const SizedBox(height: 8),
            Wrap(spacing: 18, runSpacing: 4, children: [_part(Brand.action, 'المغلقة ${report.closed}'), _part(_openShare, 'المفتوحة ${report.open}')]),
          ],
        ]),
      );
}

class _Title extends StatelessWidget {
  const _Title(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.fromLTRB(2, 18, 2, 6), child: Semantics(header: true, child: Text(text, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold))));
}

class _Periods extends StatelessWidget {
  const _Periods({required this.options, required this.days, required this.onChanged});

  final Map<int, String> options;
  final int days;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) => Wrap(spacing: 8, children: [for (final MapEntry(key: value, value: label) in options.entries) ChoiceChip(label: Text(label), selected: value == days, onSelected: (_) => onChanged(value))]);
}

class ReportsPage extends StatefulWidget {
  const ReportsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<ReportsPage> createState() => _ReportsPageState();
}

class _ReportsPageState extends State<ReportsPage> {
  int _days = 7;
  List<String> _employees = const [];

  /// Team name: the names of its members.
  Map<String, Set<String>> _teams = const {};

  /// The messages of the period that are older than the ones the inbox brings.
  Map<String, List<Message>> _older = const {};

  @override
  void initState() {
    super.initState();
    _loadOlder();
    if (!widget.inbox.user.basicReports) _loadTeam();
  }

  Future<void> _loadOlder() async {
    final days = _days;
    try {
      final older = await widget.inbox.api.activity(periodStart(days, DateTime.now()));
      if (mounted && days == _days) setState(() => _older = older);
    } on ApiException {
      if (mounted) showMessage(context, 'تعذر تحميل كل رسائل الفترة، فقد تكون الأرقام ناقصة.');
    }
  }

  Future<void> _loadTeam() async {
    final api = widget.inbox.api;
    try {
      final rows = [for (final row in (await api.data('GET', '/api/employees') as List).cast<Record>()) if (row['status'] != 'مُزال') row];
      if (!mounted) return;
      setState(() => _employees = [for (final row in rows) textOf(row['name'])]);
      if (!widget.inbox.user.views.contains('teams')) return;
      final names = {for (final row in rows) textOf(row['id']): textOf(row['name'])};
      final teams = (await api.data('GET', '/api/teams') as List).cast<Record>();
      if (mounted) setState(() => _teams = {for (final team in teams) textOf(team['name']): {for (final id in listOf(team['memberIds'])) ?names[id]}});
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: widget.inbox,
        builder: (context, _) {
          final inbox = widget.inbox;
          final report = Report(activeIn(inbox.conversations, _days, DateTime.now(), _older));
          String rate(int? value) => value == null ? 'غير متاح' : '$value%';
          return SectionFrame(
            section: widget.section,
            inbox: inbox,
            header: _Periods(options: const {1: 'اليوم', 7: '7 أيام', 30: '30 يومًا', 90: '90 يومًا'}, days: _days, onChanged: (days) {
              setState(() => _days = days);
              _loadOlder();
            }),
            children: [
              if (!inbox.loaded) inbox.error == null ? const Loading() : Problem(text: inbox.error!, onRetry: inbox.refresh),
              if (inbox.loaded) ...[
                _Speed(report),
                _Volume(report),
                _Figures([
                  ('متوسط الحل', durationText(report.resolution)),
                  ('غير المسندة', '${report.unassigned}'),
                  ('المحادثات الواردة', '${report.incoming}'),
                ]),
                if (_employees.isNotEmpty) const _Title('أداء الموظفين'),
                for (final name in _employees) _performance(name, report.of(name), rate, report.rating(name)),
                if (_teams.isNotEmpty) const _Title('أداء الفرق'),
                for (final MapEntry(key: name, value: members) in _teams.entries) _performance(name, report.where((row) => members.contains(row.item.assignee)), rate),
              ],
            ],
          );
        },
      );

  Widget _performance(String name, Report own, String Function(int?) rate, [(double, int)? rating]) => Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 2, children: [
          Text(name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
          Fact('متوسط أول رد', durationText(own.firstReply)),
          Fact('الرد خلال $slaMinutes دقيقة', rate(own.withinSla)),
          if (own.withinSla case final within?) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: _Bar(within, height: 6)),
          Fact('المحادثات', '${own.total} (${own.replied} رُدّ عليها، ${own.closed} مغلقة، ${own.unanswered} دون رد)'),
          Fact('متوسط الحل', durationText(own.resolution)),
          if (rating != null) Fact('التقييم', '${rating.$1} من 5 (${rating.$2})'),
        ]),
      );
}

class OperationsPage extends StatelessWidget {
  const OperationsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: inbox,
        builder: (context, _) {
          final now = DateTime.now();
          final waiting = waitingNow(inbox.conversations, now);
          final open = inbox.conversations.where((item) => !item.isClosed);
          return SectionFrame(section: section, inbox: inbox, children: [
            if (!inbox.loaded) inbox.error == null ? const Loading() : Problem(text: inbox.error!, onRetry: inbox.refresh),
            if (inbox.loaded) ...[
              _Figures([
                ('المحادثات المفتوحة', '${open.length}'),
                ('بانتظار الرد', '${waiting.length}'),
                ('تجاوزت $slaMinutes دقيقة', '${waiting.where((row) => row.$2.inSeconds > slaMinutes * 60).length}'),
                ('غير المسندة', '${open.where((item) => item.status == 'unassigned' || item.assignee == unassignedName).length}'),
                ('رسائل اليوم', '${messagesToday(inbox.conversations, now)}'),
              ]),
              const _Title('الأطول انتظارًا'),
              if (waiting.isEmpty) const Empty('لا أحد ينتظر الرد الآن'),
              for (final (item, wait) in waiting.take(50))
                Panel(
                  onTap: () => openConversation(inbox, item.id),
                  child: Row(spacing: 10, children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(item.customer, style: const TextStyle(fontWeight: FontWeight.bold)),
                        Text('${channelNames[item.channel] ?? item.channel}، ${item.isAssigned ? item.assignee : unassignedName}', style: const TextStyle(fontSize: 13, color: Brand.muted)),
                      ]),
                    ),
                    wait.inSeconds > slaMinutes * 60 ? badPill(waitText(wait)) : warnPill(waitText(wait)),
                  ]),
                ),
            ],
          ]);
        },
      );
}

const _healthNames = {'attention': 'يحتاج تدخلك', 'watch': 'راقبه', 'good': 'جيد'};
const _sentiments = {'positive': 'راضٍ', 'neutral': 'محايد', 'negative': 'منزعج'};

class AnalyticsPage extends StatefulWidget {
  const AnalyticsPage({super.key, required this.section, required this.inbox});

  final AppSection section;
  final InboxStore inbox;

  @override
  State<AnalyticsPage> createState() => _AnalyticsPageState();
}

class _AnalyticsPageState extends State<AnalyticsPage> {
  int _days = 30;
  Record? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final days = _days;
    try {
      final data = await widget.inbox.api.data('GET', '/api/analytics/topics?days=$days') as Record;
      if (mounted && days == _days) setState(() => (_data = data, _error = null));
    } on ApiException catch (error) {
      if (mounted && days == _days) setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final feelings = (data?['sentiments'] as Map?) ?? const {};
    final topics = ((data?['topics'] as List?) ?? const []).cast<Record>();
    return SectionFrame(
      section: widget.section,
      inbox: widget.inbox,
      onRefresh: _load,
      header: _Periods(
        options: const {7: '7 أيام', 30: '30 يومًا', 90: '90 يومًا'},
        days: _days,
        onChanged: (days) {
          setState(() => (_days = days, _data = null, _error = null));
          _load();
        },
      ),
      children: [
        if (_error != null) Problem(text: _error!, onRetry: _load),
        if (data == null && _error == null) const Loading(),
        if (data != null) ...[
          _Figures([('المحادثات', '${data['total']}'), ('حُلّلت', '${data['analyzed']}'), for (final entry in _sentiments.entries) (entry.value, '${feelings[entry.key] ?? 0}')]),
          const _Title('المواضيع'),
          if (topics.isEmpty) const Empty('لا توجد مواضيع في هذه الفترة. شغّل التحليل من لوحة التحكم.'),
          for (final topic in topics) _topic(topic),
        ],
      ],
    );
  }

  Widget _topic(Record topic) {
    final items = (topic['conversations'] as List).cast<Record>();
    final health = textOf(topic['health']);
    final label = _healthNames[health] ?? health;
    return Panel(
      child: ExpansionTile(
        tilePadding: EdgeInsets.zero,
        shape: const Border(),
        title: Text(textOf(topic['name']), style: const TextStyle(fontWeight: FontWeight.bold)),
        subtitle: Text('${items.length} محادثة'),
        trailing: health == 'attention' ? badPill(label) : health == 'good' ? goodPill(label) : warnPill(label),
        children: [
          for (final item in items.take(50))
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(textOf(item['customer'])),
              subtitle: Text('${textOf(item['summary'])}\n${_sentiments[item['sentiment']] ?? ''}'),
              onTap: () => openConversation(widget.inbox, textOf(item['id'])),
            ),
        ],
      ),
    );
  }
}
