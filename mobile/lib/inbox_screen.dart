import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'account_screen.dart';
import 'api.dart';
import 'chat_screen.dart';
import 'conversation_actions.dart';
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'records.dart' show MenuButton, SearchField;
import 'theme.dart';

/// The dashboard's inbox (app/dashboard/views/InboxView.tsx) as it looks at phone width.
class InboxScreen extends StatefulWidget {
  const InboxScreen({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  State<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends State<InboxScreen> {
  late InboxFilter _filter = InboxFilter.shownTo(widget.inbox.user).first;
  InboxSort _sort = InboxSort.newest;

  /// What the list is narrowed to besides its state; null is everything.
  static const _everything = (channel: null, assignee: null, tag: null);
  ({String? channel, String? assignee, String? tag}) _by = _everything;
  final _search = TextEditingController();

  @override
  void initState() {
    super.initState();
    widget.inbox.openRequest.addListener(_openRequested);
    WidgetsBinding.instance.addPostFrameCallback((_) => _openRequested());
  }

  @override
  void dispose() {
    widget.inbox.openRequest.removeListener(_openRequested);
    _search.dispose();
    super.dispose();
  }

  void _openRequested() {
    final id = widget.inbox.openRequest.value;
    if (id == null || !mounted) return;
    widget.inbox.openRequest.value = null;
    Navigator.of(context).popUntil((route) => route.isFirst);
    _open(id);
    // A tapped notification is about a message the list may not have yet.
    widget.inbox.refresh();
  }

  Future<void> _open(String id) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ChatScreen(inbox: widget.inbox, conversationId: id)));
    if (mounted) setState(() {}); // It may have left a draft.
  }

  Future<void> _change(Future<void> Function() change, {String? done}) async {
    try {
      await change();
      if (mounted && done != null) showMessage(context, done);
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
    await widget.inbox.refreshAfterChange();
  }

  Future<void> _menuFor(Conversation item) async {
    final picked = await showModalBottomSheet<VoidCallback>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => SafeArea(
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            for (final (label, icon, run) in conversationActions(context, widget.inbox, item, _change)) ListTile(leading: Icon(icon), title: Text(label), onTap: () => Navigator.pop(sheet, run)),
          ]),
        ),
      ),
    );
    picked?.call();
  }

  bool _narrowed(Conversation item) => (_by.channel == null || item.channel == _by.channel) && (_by.assignee == null || (item.isAssigned ? item.assignee : unassignedName) == _by.assignee) && (_by.tag == null || item.tags.contains(_by.tag));

  Future<void> _narrow() async {
    final all = widget.inbox.conversations;
    var (:channel, :assignee, :tag) = _by;
    Widget choice(String label, String? value, Map<String, String> options, ValueChanged<String?> pick) => Padding(
          padding: const EdgeInsets.only(bottom: 14),
          child: DropdownButtonFormField<String?>(
            initialValue: value,
            isExpanded: true,
            decoration: InputDecoration(labelText: label),
            items: [const DropdownMenuItem(child: Text('الكل')), for (final MapEntry(:key, value: name) in {if (value != null && !options.containsKey(value)) value: value, ...options}.entries) DropdownMenuItem(value: key, child: Text(name, overflow: TextOverflow.ellipsis))],
            onChanged: pick,
          ),
        );
    final show = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            choice('القناة', channel, {for (final item in all) item.channel: channelNames[item.channel] ?? item.channel}, (value) => channel = value),
            if (widget.inbox.user.canReopen) choice('الموظف', assignee, {unassignedName: unassignedName, for (final item in all) if (item.isAssigned) item.assignee: item.assignee}, (value) => assignee = value),
            choice('الوسم', tag, {for (final item in all) for (final name in item.tags) name: name}, (value) => tag = value),
            FilledButton(onPressed: () => Navigator.pop(sheet, true), child: const Text('عرض المحادثات')),
            TextButton(onPressed: () => Navigator.pop(sheet, false), child: const Text('إلغاء التصفية')),
          ]),
        ),
      ),
    );
    if (show != null && mounted) setState(() => _by = show ? (channel: channel, assignee: assignee, tag: tag) : _everything);
  }

  Future<void> _newConversation() async {
    final id = await showDialog<String>(context: context, builder: (_) => NewConversationDialog(api: widget.inbox.api));
    if (id == null || !mounted) return;
    await widget.inbox.refreshAfterChange();
    if (mounted) _open(id);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: widget.inbox,
        builder: (context, _) {
          final inbox = widget.inbox;
          return AnnotatedRegion(
            value: SystemUiOverlayStyle.dark,
            child: Scaffold(
              backgroundColor: Colors.white,
              drawer: inbox.user.views.length > 1 ? SectionsDrawer(inbox: inbox, current: 'inbox') : null,
              floatingActionButton: FloatingActionButton.extended(
                heroTag: null, // With one, it would fly above the closing menu when the section changes.
                onPressed: _newConversation,
                icon: const Icon(Icons.add_comment_outlined, size: 20),
                label: const Text('محادثة جديدة'),
              ),
              body: Column(children: [
                _topBar(inbox.user, inbox.conversations.where((item) => item.waitedFor(DateTime.now()) != null).length),
                Expanded(
                  child: SafeArea(
                    top: false,
                    bottom: false,
                    child: RefreshIndicator(
                      onRefresh: inbox.refresh,
                      child: CustomScrollView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        slivers: [SliverToBoxAdapter(child: _tools(inbox)), ..._list(inbox, DateTime.now())],
                      ),
                    ),
                  ),
                ),
              ]),
            ),
          );
        },
      );

  Widget _topBar(User user, int waiting) => Container(
        decoration: const BoxDecoration(color: Colors.white, border: Border(bottom: BorderSide(color: Brand.line))),
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            child: Row(children: [
              if (user.views.length > 1) ...const [MenuButton(), SizedBox(width: 12)],
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Semantics(header: true, child: const Text('المحادثات', style: TextStyle(fontSize: 20, height: 1.4, fontWeight: FontWeight.bold))),
                  if (waiting > 0) Text('بانتظار الرد: $waiting', style: const TextStyle(fontSize: 13, height: 1.4, color: Brand.muted)),
                ]),
              ),
              Outlined(
                border: const Color(0xFFC4D0CD),
                tap: (content) => InkWell(onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => AccountPage(inbox: widget.inbox))), child: content),
                child: const Text('حسابي', style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold)),
              ),
            ]),
          ),
        ),
      );

  Widget _tools(InboxStore inbox) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
          child: SearchField(controller: _search, hint: 'ابحث بالاسم أو الجوال أو الرسالة', onChanged: () => setState(() {})),
        ),
        _tabs(inbox),
        Wrap(alignment: WrapAlignment.spaceBetween, children: [
          PopupMenuButton<InboxSort>(
            tooltip: 'ترتيب المحادثات',
            initialValue: _sort,
            onSelected: (sort) => setState(() => _sort = sort),
            itemBuilder: (_) => [for (final sort in InboxSort.values) PopupMenuItem(value: sort, child: Text(sort.label))],
            child: Container(
              constraints: const BoxConstraints(minHeight: 48),
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
                const Icon(Icons.swap_vert, size: 18, color: Brand.actionText),
                Flexible(child: Text(_sort.label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Brand.actionText))),
                const Icon(Icons.keyboard_arrow_down, size: 18, color: Brand.actionText),
              ]),
            ),
          ),
          TextButton.icon(
            style: TextButton.styleFrom(minimumSize: const Size(48, 48), textStyle: const TextStyle(fontFamily: 'Thmanyah Sans', fontSize: 14, fontWeight: FontWeight.bold)),
            icon: const Icon(Icons.filter_list, size: 18),
            label: Text(switch ([_by.channel, _by.assignee, _by.tag].nonNulls.length) { 0 => 'تصفية', final count => 'تصفية ($count)' }),
            onPressed: inbox.loaded ? _narrow : null,
          ),
        ]),
        if (inbox.error != null && inbox.loaded) Container(color: Brand.warnBack, padding: const EdgeInsets.all(10), child: Text(inbox.error!, style: const TextStyle(color: Brand.noteText))),
      ]);

  Widget _tabs(InboxStore inbox) {
    int count(InboxFilter filter) => inbox.conversations.where((item) => filter.matches(item, inbox.user)).length;
    final more = InboxFilter.moreFor(inbox.user);
    return Container(
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.card))),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(8, 8, 8, 6),
        child: Row(spacing: 4, children: [
          for (final filter in [...InboxFilter.shownTo(inbox.user), if (more.contains(_filter)) _filter])
            _FilterPill(filter: filter, count: inbox.loaded ? count(filter) : null, active: _filter == filter, onTap: () => setState(() => _filter = filter)),
          if (more.isNotEmpty)
            Outlined(
              border: Brand.card,
              radius: 99,
              padding: 6,
              tap: (content) => PopupMenuButton<InboxFilter>(
                tooltip: 'عرض بقية الحالات',
                onSelected: (filter) => setState(() => _filter = filter),
                itemBuilder: (_) => [
                  for (final filter in more)
                    PopupMenuItem(value: filter, child: Row(children: [Expanded(child: Text(filter.label)), Text('${count(filter)}', style: const TextStyle(fontWeight: FontWeight.bold))])),
                ],
                child: content,
              ),
              child: const Icon(Icons.keyboard_arrow_down, size: 18),
            ),
        ]),
      ),
    );
  }

  List<Widget> _list(InboxStore inbox, DateTime now) {
    if (!inbox.loaded) {
      if (inbox.error == null) return const [_LoadingRows()];
      return [_message(inbox.error!, '', 'إعادة المحاولة', inbox.refresh)];
    }
    final shown = _sort.apply(inbox.conversations.where((item) => _filter.matches(item, inbox.user) && _narrowed(item) && matchesSearch(item, _search.text)), now);
    if (inbox.conversations.isEmpty) return [_message('لا توجد محادثات بعد', 'تصل هنا رسائل عملائك من واتساب وبقية القنوات.', null, null)];
    if (shown.isEmpty) {
      return [
        _message(
          'لا توجد نتائج مطابقة',
          'غيّر كلمات البحث أو أعد تعيين الفلاتر.',
          'إعادة تعيين الفلاتر',
          () => setState(() {
            _filter = InboxFilter.shownTo(inbox.user).first;
            _by = _everything;
            _search.clear();
          }),
        ),
      ];
    }
    return [
      SliverList.builder(itemCount: shown.length, itemBuilder: (_, index) => ConversationCard(item: shown[index], user: inbox.user, now: now, draft: inbox.drafts[shown[index].id]?.text, onLongPress: () => _menuFor(shown[index]), onTap: () => _open(shown[index].id))),
      SliverToBoxAdapter(child: SizedBox(height: 88 + MediaQuery.paddingOf(context).bottom)),
    ];
  }

  Widget _message(String title, String detail, String? action, VoidCallback? onTap) => SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 60, 24, 24),
          child: Column(spacing: 8, children: [
            Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            if (detail.isNotEmpty) Text(detail, textAlign: TextAlign.center, style: const TextStyle(fontSize: 14, color: Brand.muted)),
            if (action != null) TextButton(onPressed: onTap, child: Text(action)),
          ]),
        ),
      );
}

/// The dashboard's white control with a thin border. Its white is the surface the press ripple is
/// drawn on, so [tap] goes inside it: around it, the white would cover the ripple.
class Outlined extends StatelessWidget {
  const Outlined({super.key, required this.border, required this.tap, required this.child, this.radius = 12, this.padding = 10});

  final Color border;
  final double radius;
  final double padding;

  /// Wraps the content in what answers the press: an [InkWell] or a [PopupMenuButton].
  final Widget Function(Widget content) tap;
  final Widget child;

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius), side: BorderSide(color: border)),
        clipBehavior: Clip.antiAlias,
        child: tap(Container(
          constraints: const BoxConstraints(minHeight: 44),
          // The border's own pixel is part of the padding.
          padding: EdgeInsets.symmetric(horizontal: padding + 1, vertical: 1),
          child: Align(widthFactor: 1, heightFactor: 1, child: child),
        )),
      );
}

class _FilterPill extends StatelessWidget {
  const _FilterPill({required this.filter, required this.count, required this.active, required this.onTap});

  final InboxFilter filter;

  /// Null until the conversations arrive.
  final int? count;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (back, text) = active
        ? (Brand.action, Colors.white)
        : filter == InboxFilter.escalated
            ? (Brand.dangerBack, Brand.dangerText)
            : (const Color(0xFFEAF0F3), Brand.ink);
    return Semantics(
      button: true,
      selected: active,
      child: Material(
        color: active ? Brand.soft : Colors.white,
        shape: StadiumBorder(side: BorderSide(color: active ? Brand.main : Brand.card)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Row(spacing: 4, children: [
              Text(filter.label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: active ? Brand.actionText : Brand.ink)),
              if (count != null) Container(
                constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
                padding: const EdgeInsets.symmetric(horizontal: 5),
                decoration: BoxDecoration(color: back, borderRadius: BorderRadius.circular(99)),
                child: Align(widthFactor: 1, heightFactor: 1, child: Text('$count', style: TextStyle(fontSize: 12, height: 1.4, fontWeight: FontWeight.bold, color: text))),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// A small rounded label: who has the conversation, how urgent it is, a tag.
class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, required this.back, required this.color, this.size = 12, this.icon, this.label});

  final String text;
  final Color back;
  final Color color;
  final double size;
  final IconData? icon;
  final String? label;

  @override
  Widget build(BuildContext context) => Container(
        padding: EdgeInsets.symmetric(horizontal: size > 13 ? 12 : 8, vertical: size > 13 ? 4 : 2),
        decoration: BoxDecoration(color: back, borderRadius: BorderRadius.circular(99)),
        child: Row(mainAxisSize: MainAxisSize.min, spacing: 4, children: [
          if (icon != null) Icon(icon, size: size, color: color),
          Flexible(child: Text(text, semanticsLabel: label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: size, height: 1.7, fontWeight: FontWeight.bold, color: color))),
        ]),
      );
}

class ConversationCard extends StatelessWidget {
  const ConversationCard({super.key, required this.item, required this.user, required this.now, required this.onTap, this.onLongPress, this.draft});

  final Conversation item;
  final User user;
  final DateTime now;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;

  /// Typed and not sent; shown in place of the last message.
  final String? draft;

  @override
  Widget build(BuildContext context) {
    final wait = item.waitedFor(now);
    final priority = item.priority(now);
    final (urgentBack, urgentText) = priority == Priority.urgent ? (Brand.dangerBack, Brand.dangerText) : (Brand.warnBack, Brand.noteText);
    final colleague = user.canReopen && item.isAssigned && item.assignee != user.name;
    return MergeSemantics(
      child: Semantics(
        button: true,
        child: InkWell(
          onTap: onTap,
          onLongPress: onLongPress,
          child: Container(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.row))),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
              customerAvatar(item),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(item.customer, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, height: 1.6, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 2),
                  Text(draft == null ? item.preview : 'مسودة: ${draft!.replaceAll('\n', ' ')}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, height: 1.55, color: draft == null ? Brand.muted : Brand.dangerText)),
                  if (colleague || priority != Priority.normal || item.tags.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Wrap(spacing: 5, runSpacing: 3, crossAxisAlignment: WrapCrossAlignment.center, children: [
                        if (colleague) Pill(item.assignee, back: const Color(0xFFE8EEF5), color: const Color(0xFF3B4A5E)),
                        if (priority != Priority.normal) Pill(priority == Priority.urgent ? 'عاجلة' : 'مرتفعة', back: urgentBack, color: urgentText, size: 13),
                        for (final tag in item.tags.take(2)) Pill(tag, back: const Color(0xFFDFF3E8), color: const Color(0xFF1F7A4D)),
                      ]),
                    ),
                ]),
              ),
              Column(crossAxisAlignment: CrossAxisAlignment.end, spacing: 6, children: [
                if (item.unread > 0)
                  Container(
                    constraints: const BoxConstraints(minWidth: 20, minHeight: 20),
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    decoration: BoxDecoration(color: Brand.send, borderRadius: BorderRadius.circular(99)),
                    child: Align(widthFactor: 1, heightFactor: 1, child: Text('${item.unread}', semanticsLabel: '${item.unread} غير مقروء', style: const TextStyle(fontSize: 12, height: 1.4, fontWeight: FontWeight.bold, color: Colors.white))),
                  ),
                if (wait != null)
                  Pill(
                    waitText(wait),
                    label: 'بانتظار الرد منذ ${waitText(wait)}',
                    icon: Icons.schedule,
                    size: 13,
                    back: wait.inMinutes >= 120 ? Brand.dangerBack : wait.inMinutes >= 15 ? Brand.warnBack : const Color(0xFFDBEAFE),
                    color: wait.inMinutes >= 120 ? Brand.dangerText : wait.inMinutes >= 15 ? Brand.noteText : const Color(0xFF1E40AF),
                  )
                else
                  Text(listTime(item.lastMessageAt, now), style: const TextStyle(fontSize: 13, height: 1.6, color: Brand.muted)),
              ]),
            ]),
          ),
        ),
      ),
    );
  }
}

/// The customer's letter with the channel they write from.
Widget customerAvatar(Conversation item) => SizedBox(
      width: 50,
      height: 50,
      child: Stack(children: [
        PositionedDirectional(
          start: 0,
          top: 0,
          child: CircleAvatar(
            radius: 22,
            backgroundColor: const Color(0xFFDCEFEC),
            child: ExcludeSemantics(child: Text(item.initial, textScaler: TextScaler.noScaling, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Color(0xFF0F5F5A)))),
          ),
        ),
        PositionedDirectional(
          end: 0,
          bottom: 0,
          child: Container(
            width: 20,
            height: 20,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: item.channel == 'instagram' ? const Color(0xFFFDEEF6) : Colors.white,
              border: Border.all(color: item.channel == 'instagram' ? const Color(0xFFF2B6D6) : Brand.card),
            ),
            child: Image.asset(
              'assets/channels/${item.channel}.png',
              width: 12,
              height: 12,
              semanticLabel: channelNames[item.channel] ?? item.channel,
              errorBuilder: (_, _, _) => const Icon(Icons.chat_bubble_outline, size: 12),
            ),
          ),
        ),
      ]),
    );

/// The list's own shape while it loads, so nothing moves when the conversations arrive.
class _LoadingRows extends StatelessWidget {
  const _LoadingRows();

  @override
  Widget build(BuildContext context) {
    Widget bar(double width, double height) => Container(width: width, height: height, margin: const EdgeInsets.symmetric(vertical: 6), color: Brand.row);
    return SliverToBoxAdapter(
      child: Semantics(
        label: 'جارٍ تحميل المحادثات',
        child: Column(children: [
          for (var row = 0; row < 7; row++)
            Container(
              padding: const EdgeInsets.all(10),
              decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.row))),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 14, children: [
                const CircleAvatar(radius: 22, backgroundColor: Brand.row),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [bar(120, 14), bar(190, 11)])),
                bar(44, 14),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// Opens a customer's WhatsApp conversation by phone number. Answers with the conversation's id.
class NewConversationDialog extends StatefulWidget {
  const NewConversationDialog({super.key, required this.api});

  final Api api;

  @override
  State<NewConversationDialog> createState() => _NewConversationDialogState();
}

class _NewConversationDialogState extends State<NewConversationDialog> {
  final _phone = TextEditingController();
  final _name = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _phone.dispose();
    _name.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    if (_phone.text.trim().isEmpty) return setState(() => _error = 'اكتب رقم الجوال.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final id = await widget.api.openByPhone(_phone.text.trim(), _name.text.trim());
      if (mounted) Navigator.pop(context, id);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = error.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('محادثة جديدة'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, spacing: 12, children: [
            const SizedBox.shrink(),
            TextField(controller: _phone, autofocus: true, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, decoration: InputDecoration(labelText: 'رقم الجوال', hintText: '966501112233', errorText: _error)),
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'الاسم (اختياري)'), onSubmitted: (_) => _submit()),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('إلغاء')),
          FilledButton(onPressed: _busy ? null : _submit, child: const Text('فتح المحادثة')),
        ],
      );
}

/// "42 د", "3 س", "يومان": the dashboard's waiting badge.
String waitText(Duration wait) {
  if (wait.inHours < 1) return '${wait.inMinutes} د';
  if (wait.inDays < 1) return '${wait.inHours} س';
  return switch (wait.inDays) { 1 => 'يوم', 2 => 'يومان', <= 10 => '${wait.inDays} أيام', _ => '${wait.inDays} يومًا' };
}

const _months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

int _daysBetween(DateTime at, DateTime now) => DateTime.utc(now.year, now.month, now.day).difference(DateTime.utc(at.year, at.month, at.day)).inDays;

/// "02:00 ص" today, then "أمس", "قبل 6 أيام", "قبل أسبوعين", as the dashboard writes it.
String listTime(DateTime? at, DateTime now) {
  if (at == null) return '';
  final days = _daysBetween(at, now);
  if (days <= 0) return clock(at);
  if (days >= 365) return '${at.day} ${_months[at.month - 1]}';
  return switch (days) {
    1 => 'أمس',
    2 => 'أول أمس',
    < 7 => 'قبل $days أيام',
    < 14 => 'الأسبوع الماضي',
    < 21 => 'قبل أسبوعين',
    < 30 => 'قبل ${days ~/ 7} أسابيع',
    < 60 => 'الشهر الماضي',
    < 90 => 'قبل شهرين',
    < 330 => 'قبل ${days ~/ 30} أشهر',
    _ => 'قبل ${days ~/ 30} شهرًا',
  };
}

/// "اليوم – 28 ديسمبر 2026": the line above each day's messages.
String dayTitle(DateTime at, DateTime now) {
  final date = '${at.day} ${_months[at.month - 1]} ${at.year}';
  return switch (_daysBetween(at, now)) { 0 => 'اليوم – $date', 1 => 'أمس – $date', _ => date };
}

String clock(DateTime at) => '${(at.hour % 12 == 0 ? 12 : at.hour % 12).toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')} ${at.hour < 12 ? 'ص' : 'م'}';
