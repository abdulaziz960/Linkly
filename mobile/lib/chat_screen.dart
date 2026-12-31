import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'ad_source.dart';
import 'conversation_actions.dart';
import 'conversation_summary.dart';
import 'emoji_panel.dart';
import 'inbox_screen.dart' show Outlined, Pill, clock, dayTitle;
import 'inbox_store.dart';
import 'leads_screen.dart' show askStageNote, loadStages, pickStage, stageOf, stagePill;
import 'models.dart';
import 'records.dart' show ActionRow, PanelAction, confirm;
import 'theme.dart';
import 'voice_recorder.dart';

const _mb = 1024 * 1024;

/// What the assistant can do with the conversation or the draft (aiOperations at the root); the summary has its own card.
const _aiHelp = [
  ('reply', 'اقتراح رد', Icons.auto_awesome),
  ('rewrite', 'إعادة صياغة المسودة', Icons.edit_note),
  ('correct', 'تصحيح المسودة', Icons.spellcheck),
  ('translate', 'ترجمة المسودة للإنجليزية', Icons.translate),
  ('next_step', 'الخطوة التالية', Icons.trending_flat),
  ('sentiment', 'تحليل المشاعر', Icons.sentiment_satisfied_alt),
];
const _onDraft = {'rewrite', 'correct', 'translate'};

String _aiProblem(Object? reason) => switch (reason) {
      'usage_limit' => 'انتهى رصيد طلبات الذكاء. راجع مالك الحساب.',
      'budget_limit' => 'وصل المساعد لحد ميزانية هذا الشهر. راجع مالك الحساب.',
      'draft_too_long' => 'المسودة طويلة على المساعد. اختصرها أو قسّمها.',
      'disabled' => 'المساعد معطّل. يفعّله مالك الحساب من إعدادات الذكاء.',
      'plan_upgrade_required' => 'المساعد غير مشمول في باقة الحساب. راجع مالك الحساب.',
      'not_configured' || 'managed_not_ready' || 'key_unavailable' => 'اتصال المساعد غير مكتمل. راجع مالك الحساب.',
      _ => 'المساعد غير متاح الآن. حاول مرة أخرى.',
    };

/// What the send route accepts (app/api/conversations/[id]/messages/route.ts).
const _documentTypes = {
  'pdf': 'application/pdf',
  'txt': 'text/plain',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const _imageTypes = {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp'};

String _extension(String name) => name.split('.').last.toLowerCase();

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.inbox, required this.conversationId});

  final InboxStore inbox;
  final String conversationId;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _text = TextEditingController();
  final _focus = FocusNode();
  bool _emoji = false;
  bool _note = false;
  bool _customerFile = false;
  bool _busy = false;
  Message? _replyTo;

  /// The whole conversation when it is longer than what the inbox brings, and the inbox item it was loaded for.
  List<Message> _thread = const [];
  Conversation? _threadOf;

  Api get _api => widget.inbox.api;
  Conversation? get _conversation => widget.inbox.byId(widget.conversationId);

  @override
  void initState() {
    super.initState();
    if (widget.inbox.drafts[widget.conversationId] case final draft?) {
      _text.text = draft.text;
      _note = draft.note;
    }
    _text.addListener(_keepDraft);
    widget.inbox.addListener(_markRead);
    widget.inbox.addListener(_loadThread);
    _loadThread();
    widget.inbox.loadQuickReplies();
    WidgetsBinding.instance.addPostFrameCallback((_) => _markRead());
  }

  @override
  void dispose() {
    widget.inbox.removeListener(_markRead);
    widget.inbox.removeListener(_loadThread);
    _text.dispose();
    _focus.dispose();
    super.dispose();
  }

  /// Again with every new inbox, so an older message that was deleted shows as deleted.
  Future<void> _loadThread() async {
    final item = _conversation;
    if (item == null || identical(item, _threadOf) || item.messages.length < recentMessages) return;
    _threadOf = item;
    try {
      final thread = await _api.thread(item.id);
      if (mounted && identical(item, _threadOf)) setState(() => _thread = thread);
    } on ApiException {
      // The latest messages stay on screen; the next inbox tries again.
    }
  }

  void _keepDraft() {
    final drafts = widget.inbox.drafts;
    _text.text.trim().isEmpty ? drafts.remove(widget.conversationId) : drafts[widget.conversationId] = (text: _text.text, note: _note);
  }

  Future<void> _recordVoice(Conversation item) async {
    final sent = await showModalBottomSheet<bool>(
      context: context,
      isDismissible: false,
      enableDrag: false,
      isScrollControlled: true,
      builder: (_) => VoiceSheet(customer: item.customer, send: (bytes) => _api.sendFile(item.id, type: 'audio', name: 'voice.m4a', mimeType: 'audio/mp4', bytes: bytes)),
    );
    if (sent == true) widget.inbox.refreshAfterChange();
  }

  void _toggleEmoji() {
    setState(() => _emoji = !_emoji);
    _emoji ? _focus.unfocus() : _focus.requestFocus();
  }

  void _addEmoji(String emoji) {
    final value = _text.value;
    final at = value.selection.isValid ? value.selection : TextSelection.collapsed(offset: value.text.length);
    _text.value = TextEditingValue(text: value.text.replaceRange(at.start, at.end, emoji), selection: TextSelection.collapsed(offset: at.start + emoji.length));
  }

  void _markRead() {
    final item = _conversation;
    // Only while this is the screen being looked at.
    if (item != null && mounted && WidgetsBinding.instance.lifecycleState != AppLifecycleState.paused) widget.inbox.markRead(item);
  }

  /// Runs one change at a time, shows its error, and reloads. True when it went through.
  Future<bool> _run(Future<void> Function() action) async {
    if (_busy) return false;
    setState(() => _busy = true);
    var done = false;
    try {
      await action();
      done = true;
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
    if (mounted) setState(() => _busy = false);
    widget.inbox.refreshAfterChange();
    return done;
  }

  Future<void> _changeStage(Conversation item) async {
    var stages = const <String>[];
    if (!await _run(() async => stages = await loadStages(_api)) || !mounted) return;
    final stage = await pickStage(context, stages, stageOf(item), widget.inbox.user);
    if (stage == null || !mounted) return;
    if (!await _run(() => _api.setStage(item.id, stage)) || !mounted) return;
    if (await askStageNote(context, _api, item.id, stage, widget.inbox.user)) widget.inbox.refreshAfterChange();
  }

  Future<void> _send(Conversation item) async {
    final text = _text.text.trim();
    if (text.isEmpty) return;
    final reply = _replyTo;
    final comment = reply != null && item.isComment(reply) && !_note;
    final sent = await _run(() => _api.sendText(item.id, text, note: _note, replyToCommentId: comment ? reply.id : null, replyToMessageId: comment ? null : reply?.id));
    if (!sent || !mounted) return;
    setState(() {
      // Keeps a next message, or a new reply target, that was started while this one was being sent.
      if (_text.text.trim() == text) _text.clear();
      if (_replyTo == reply) _replyTo = null;
    });
  }

  Future<void> _sendFile(Conversation item, String type, String mimeType, String name, Uint8List bytes) async {
    final limit = type == 'image' ? 5 : 20;
    if (bytes.length > limit * _mb) return showMessage(context, 'حجم المرفق أكبر من الحد المسموح ($limit ميجابايت).');
    final preview = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(type == 'image' ? 'إرسال الصورة؟' : 'إرسال الملف؟'),
        content: type == 'image' ? Image.memory(bytes, height: 280, fit: BoxFit.contain, semanticLabel: name) : Text(name),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('إرسال')),
        ],
      ),
    );
    if (preview == true) await _run(() => _api.sendFile(item.id, type: type, name: name, mimeType: mimeType, bytes: bytes));
  }

  Future<void> _pickImage(Conversation item, ImageSource source) async {
    try {
      final file = await ImagePicker().pickImage(source: source, maxWidth: 2048, maxHeight: 2048, imageQuality: 85);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      final mimeType = _imageTypes[_extension(file.name)];
      if (mimeType == null) return showMessage(context, 'نوع الصورة غير مدعوم. استخدم JPG أو PNG.');
      await _sendFile(item, 'image', mimeType, file.name, bytes);
    } on PlatformException {
      if (mounted) showMessage(context, 'تعذر فتح الصور أو الكاميرا.');
    }
  }

  Future<void> _pickDocument(Conversation item) async {
    try {
      final file = await FilePicker.pickFile(type: FileType.custom, allowedExtensions: _documentTypes.keys.toList());
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      final mimeType = _documentTypes[_extension(file.name)];
      if (mimeType == null) return showMessage(context, 'نوع الملف غير مدعوم. استخدم PDF أو DOCX أو TXT.');
      await _sendFile(item, 'document', mimeType, file.name, bytes);
    } on PlatformException {
      if (mounted) showMessage(context, 'تعذر فتح الملفات.');
    }
  }

  Future<T?> _sheet<T>(List<Widget> children) => showModalBottomSheet<T>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => SafeArea(child: ConstrainedBox(constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .7), child: ListView(shrinkWrap: true, children: children))),
      );

  Future<void> _attach(Conversation item) async {
    final choice = await _sheet<VoidCallback>([
      for (final (icon, label, action) in [
        (Icons.photo_outlined, 'صورة من المعرض', () => _pickImage(item, ImageSource.gallery)),
        (Icons.photo_camera_outlined, 'التقاط صورة', () => _pickImage(item, ImageSource.camera)),
        (Icons.description_outlined, 'ملف (PDF أو DOCX أو TXT)', () => _pickDocument(item)),
        if (item.channel == 'whatsapp') (Icons.article_outlined, 'إرسال قالب', () => _pickTemplate(item)),
      ])
        ListTile(leading: Icon(icon), title: Text(label), onTap: () => Navigator.pop(context, action)),
    ]);
    choice?.call();
  }

  Future<void> _assign(Conversation item) async {
    var names = <String>[];
    if (!await _run(() async => names = await _api.employeeNames()) || !mounted) return;
    final picked = await _sheet<String>([
      for (final name in [unassignedName, ...names])
        ListTile(
          title: Text(name),
          trailing: name == item.assignee ? const Icon(Icons.check, color: Brand.main) : null,
          onTap: () => Navigator.pop(context, name),
        ),
    ]);
    if (picked == null || picked == item.assignee) return;
    await _run(() => _api.updateConversation(item.id, {
          'assignee': picked,
          if (!item.isClosed) 'status': picked == unassignedName ? 'unassigned' : 'assigned',
        }));
  }

  Future<void> _pickTemplate(Conversation item) async {
    var templates = <Template>[];
    if (!await _run(() async => templates = await _api.approvedTemplates()) || !mounted) return;
    if (templates.isEmpty) return showMessage(context, 'لا توجد قوالب معتمدة.');
    final picked = await _sheet<Template>([
      const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 8), child: Text('اختر قالبًا لإرساله', style: TextStyle(fontWeight: FontWeight.bold))),
      for (final template in templates)
        ListTile(title: Text(template.message, maxLines: 4, overflow: TextOverflow.ellipsis), subtitle: Text(template.name, textDirection: TextDirection.ltr), onTap: () => Navigator.pop(context, template)),
    ]);
    if (picked == null || !mounted) return;
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('إرسال القالب؟'),
        content: SingleChildScrollView(child: Text(picked.message)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('إرسال')),
        ],
      ),
    );
    if (sure == true) await _run(() => _api.sendTemplate(item.id, picked));
  }

  Future<void> _close(Conversation item) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('إغلاق المحادثة؟'),
        content: const Text('قد يصل للعميل طلب تقييم أو رسالة تلقائية حسب إعداداتكم.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('إغلاق المحادثة')),
        ],
      ),
    );
    if (sure == true) await _run(() => _api.updateConversation(item.id, {'status': 'closed'}));
  }

  Future<void> _askAi(Conversation item) async {
    final draft = _text.text.trim();
    final picked = await _sheet<String>([
      for (final (operation, label, icon) in _aiHelp)
        if (draft.isNotEmpty || !_onDraft.contains(operation)) ListTile(leading: Icon(icon), title: Text(label), onTap: () => Navigator.pop(context, operation)),
      if (draft.isEmpty) const Padding(padding: EdgeInsets.fromLTRB(16, 4, 16, 12), child: Text('اكتب مسودة أولًا لتظهر الصياغة والتصحيح والترجمة.', style: TextStyle(color: Brand.muted))),
    ]);
    if (picked == null || !mounted) return;
    Map<String, dynamic> answer = const {};
    if (!await _run(() async => answer = await _api.suggest(item.id, picked, draft)) || !mounted) return;
    final text = answer['suggestion'] as String? ?? '';
    if (text.isEmpty) return showMessage(context, _aiProblem(answer['reason']));
    if (picked == 'next_step' || picked == 'sentiment') {
      return showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(_aiHelp.firstWhere((help) => help.$1 == picked).$2),
          content: SingleChildScrollView(child: Text(text)),
          actions: [FilledButton(onPressed: () => Navigator.pop(context), child: const Text('تم'))],
        ),
      );
    }
    // Typed on while waiting: what the person wrote wins.
    if (_text.text.trim() != draft) return showMessage(context, 'غيّرت النص أثناء الانتظار، فلم نستبدله. اطلب المساعد مرة أخرى.');
    _text.value = TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
  }

  Future<void> _delete(Conversation item) async {
    if (!await confirm(context, 'حذف محادثة «${item.customer}» وكل رسائلها؟ لا يمكن التراجع عن الحذف.', 'حذف المحادثة') || !mounted) return;
    if (await _run(() => _api.deleteConversation(item.id)) && mounted) Navigator.of(context).pop();
  }

  Future<void> _editTags(Conversation item) async {
    var names = <String>[];
    if (!await _run(() async => names = [for (final row in await _api.data('GET', '/api/tags') as List) (row as Map)['name'] as String]) || !mounted) return;
    if (names.isEmpty) return showMessage(context, 'لا توجد وسوم. أضفها من صفحة الوسوم.');
    final chosen = {...item.tags};
    final save = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(
        builder: (context, redraw) => SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .7),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Flexible(
                child: ListView(shrinkWrap: true, children: [
                  for (final name in names) CheckboxListTile(title: Text(name), value: chosen.contains(name), onChanged: (on) => redraw(() => on! ? chosen.add(name) : chosen.remove(name))),
                ]),
              ),
              Padding(padding: const EdgeInsets.all(16), child: SizedBox(width: double.infinity, child: FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('حفظ الوسوم')))),
            ]),
          ),
        ),
      ),
    );
    if (save == true) await _run(() => _api.updateConversation(item.id, {'tags': chosen.toList()}));
  }

  Future<void> _messageMenu(Conversation item, Message message) async {
    final user = widget.inbox.user;
    final choice = await _sheet<VoidCallback>([
      if (!message.isNote) ListTile(leading: const Icon(Icons.reply), title: const Text('رد'), onTap: () => Navigator.pop(context, () => setState(() => _replyTo = message))),
      ListTile(leading: const Icon(Icons.copy), title: const Text('نسخ النص'), onTap: () => Navigator.pop(context, () => Clipboard.setData(ClipboardData(text: message.text)))),
      if (message.isOut && message.deliveryStatus == 'failed' && message.hasOwnText && !item.isClosed)
        ListTile(
          leading: const Icon(Icons.edit_outlined),
          title: const Text('إعادة النص لخانة الكتابة'),
          onTap: () => Navigator.pop(context, () {
            setState(() => _note = false);
            _text.text = _text.text.trim().isEmpty ? message.text : '${_text.text.trimRight()}\n${message.text}';
          }),
        ),
      if (message.attachment?.type == 'audio' && message.transcript.isEmpty && item.aiAllowed)
        ListTile(leading: const Icon(Icons.subtitles_outlined), title: const Text('تفريغ الصوت إلى نص'), onTap: () => Navigator.pop(context, () => _changeMessage(() => _api.transcribe(item.id, message.id)))),
      if (message.isOut && (user.isOwner || message.author == user.name))
        ListTile(
          leading: const Icon(Icons.delete_outline, color: Brand.dangerText),
          title: const Text('حذف من لنكلي', style: TextStyle(color: Brand.dangerText)),
          onTap: () => Navigator.pop(context, () async {
            if (await confirm(context, 'حذف الرسالة من لنكلي؟ تبقى ظاهرة عند العميل.', 'حذف')) await _changeMessage(() => _api.deleteMessage(item.id, message.id));
          }),
        ),
    ]);
    choice?.call();
  }

  /// The message may be older than what the inbox brings, so the whole conversation is read again.
  Future<void> _changeMessage(Future<void> Function() action) async {
    if (!await _run(action) || !mounted) return;
    _threadOf = null;
    await _loadThread();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: widget.inbox,
        builder: (context, _) {
          final item = _conversation;
          if (item == null) {
            return Scaffold(
              appBar: AppBar(),
              body: Center(child: widget.inbox.loaded ? const Text('المحادثة غير متاحة لك أو حُذفت.') : const CircularProgressIndicator()),
            );
          }
          final user = widget.inbox.user;
          return PopScope(
            canPop: !_emoji,
            onPopInvokedWithResult: (popped, _) {
              if (!popped) setState(() => _emoji = false);
            },
            child: AnnotatedRegion(
              value: SystemUiOverlayStyle.dark,
              child: Scaffold(
                backgroundColor: _customerFile ? Colors.white : Brand.chatPaper,
                body: Column(children: [
                  Container(
                    decoration: const BoxDecoration(color: Brand.chatBar, border: Border(bottom: BorderSide(color: Brand.row))),
                    child: SafeArea(bottom: false, child: _head(item, user)),
                  ),
                  Container(
                    color: const Color(0xFFF1F5F7),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
                    child: Row(spacing: 6, children: [_tab('المحادثة', Icons.chat_bubble_outline, false), _tab('ملف العميل', Icons.person_outline, true)]),
                  ),
                  // The bar lies over the content: in the column it would push the messages down and back.
                  Expanded(
                    child: Stack(children: [
                      Positioned.fill(child: _customerFile ? CustomerFile(item: item, user: user, onStage: _busy ? null : () => _changeStage(item), onTags: _busy ? null : () => _editTags(item), onDelete: _busy ? null : () => _delete(item), api: _api, escalation: _busy ? const [] : escalationActions(context, widget.inbox, item, (change, {done}) async {
                        if (await _run(change) && done != null && context.mounted) showMessage(context, done);
                      })) : _messages(item)),
                      if (_busy) const Positioned(top: 0, left: 0, right: 0, child: LinearProgressIndicator(minHeight: 2)),
                    ]),
                  ),
                  if (!_customerFile) ...[
                    ConversationSummaryCard(api: _api, conversationId: item.id, lastMessageId: item.messages.lastOrNull?.id ?? '', hidden: _emoji),
                    _composer(item, user),
                  ],
                ]),
              ),
            ),
          );
        },
      );

  Widget _head(Conversation item, User user) {
    final (label, back, color) = item.isClosed
        ? ('مغلقة', Brand.line, Brand.controlText)
        : item.isAssigned
            ? ('مسندة', const Color(0xFFE3F6EC), const Color(0xFF0B7A43))
            : ('غير مسندة', Brand.warnBack, Brand.noteText);
    // Enlarged text leaves no room for the name beside the controls: they get a line of their own.
    final large = MediaQuery.textScalerOf(context).scale(1) > 1.2;
    final assign = !user.isOwner
        ? null
        : Tooltip(
          message: 'إسناد لموظف',
          child: Outlined(
            border: const Color(0xFFE3EAED),
            radius: 14,
            tap: (content) => InkWell(onTap: _busy ? null : () => _assign(item), child: content),
            child: Row(children: [
              Expanded(child: Text(item.isAssigned ? item.assignee : unassignedName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold))),
              const Icon(Icons.keyboard_arrow_down, size: 18, color: Brand.muted),
            ]),
          ),
          );
    final finish = item.isClosed && !user.canReopen
        ? null
        : Outlined(
            border: Brand.card,
            tap: (content) => InkWell(onTap: _busy ? null : () => item.isClosed ? _reopen(item) : _close(item), child: content),
            child: Text(item.isClosed ? 'فتح المحادثة' : 'إنهاء', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
          );
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      child: Column(spacing: 6, children: [
        Row(spacing: 8, children: [
          IconButton.outlined(
            tooltip: 'رجوع',
            style: IconButton.styleFrom(backgroundColor: Colors.white, foregroundColor: Colors.black, fixedSize: const Size.square(44), side: const BorderSide(color: Brand.card)),
            icon: const Icon(Icons.arrow_back, size: 20),
            onPressed: () => Navigator.pop(context),
          ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
              Text(item.customer, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, height: 1.35, fontWeight: FontWeight.bold, color: Color(0xFF0F1F1C))),
              Pill(label, back: back, color: color, size: 12, icon: item.isAssigned || item.isClosed ? Icons.check_circle_outline : null),
            ]),
          ),
          if (!large) ...[if (assign != null) SizedBox(width: 112, child: assign), ?finish],
        ]),
        if (large && (assign != null || finish != null)) Row(spacing: 8, children: [assign == null ? const Spacer() : Expanded(child: assign), ?finish]),
      ]),
    );
  }

  Widget _tab(String label, IconData icon, bool file) {
    final active = _customerFile == file;
    final color = active ? Colors.white : const Color(0xFF1F332E);
    return Semantics(
      button: true,
      selected: active,
      child: Material(
        color: active ? const Color(0xFF0F766E) : Colors.white,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => setState(() {
            _customerFile = file;
            _emoji = false;
          }),
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(mainAxisSize: MainAxisSize.min, spacing: 8, children: [
              Icon(icon, size: 20, color: color),
              Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: color)),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _messages(Conversation item) {
    final messages = item.withThread(_thread);
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: Brand.chatPaper,
        image: DecorationImage(image: ExactAssetImage('assets/chat-background.png', scale: 3), repeat: ImageRepeat.repeat, alignment: Alignment.topLeft),
      ),
      child: messages.isEmpty
          ? const Center(child: Text('لا توجد رسائل بعد', style: TextStyle(color: Brand.chatMeta)))
          // A short conversation starts at the top, as on the dashboard; a long one opens at its end.
          : Align(
              alignment: Alignment.topCenter,
              child: ListView.builder(
                reverse: true,
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                itemCount: messages.length,
                itemBuilder: (_, position) {
                  final index = messages.length - 1 - position;
                  final message = messages[index];
                  final before = index == 0 ? null : messages[index - 1];
                  final at = message.createdAt;
                  final newDay = at != null && (before == null || before.createdAt == null || !DateUtils.isSameDay(at, before.createdAt));
                  return Column(key: ValueKey(message.id), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (newDay) Center(child: _DayChip(dayTitle(at, DateTime.now()))),
                    if (message.isSystem)
                      _SystemLine(message.text)
                    else
                      MessageBubble(message: message, grouped: message.continues(before), api: _api, onLongPress: message.isDeleted ? null : () => _messageMenu(item, message)),
                  ]);
                },
              ),
            ),
    );
  }

  Future<bool> _reopen(Conversation item) => _run(() => _api.updateConversation(item.id, {'status': item.isAssigned ? 'assigned' : 'unassigned'}));

  Widget _composer(Conversation item, User user) {
    // Before the closed line, as on the dashboard: a template can still be sent.
    if (item.windowExpired && !_note) return _windowNotice(item);
    if (item.isClosed) {
      return Container(
        width: double.infinity,
        color: Brand.chatBar,
        padding: const EdgeInsets.all(16),
        child: const SafeArea(top: false, child: Text('المحادثة مغلقة', textAlign: TextAlign.center, style: TextStyle(color: Brand.chatMeta))),
      );
    }
    return Container(
      decoration: const BoxDecoration(
        color: Brand.chatBar,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        border: Border.fromBorderSide(BorderSide(color: Color(0xFFE3EAED))),
      ),
      padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
      child: SafeArea(
        top: false,
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
          Wrap(spacing: 6, children: [_mode('إضافة رد', Icons.undo, false), _mode('كتابة ملاحظة خاصة', Icons.description_outlined, true),
            if (item.aiAllowed && !_note)
              TextButton.icon(
                style: TextButton.styleFrom(foregroundColor: Brand.chatMeta, minimumSize: const Size(44, 44), padding: const EdgeInsets.symmetric(horizontal: 12), textStyle: const TextStyle(fontFamily: 'Thmanyah Sans', fontSize: 12, fontWeight: FontWeight.bold)),
                icon: const Icon(Icons.auto_awesome, size: 20),
                label: const Text('مساعد الذكاء'),
                onPressed: _busy ? null : () => _askAi(item),
              ),
          ]),
          if (_replyTo != null)
            Row(children: [
              const Icon(Icons.reply, size: 18, color: Brand.main),
              const SizedBox(width: 6),
              Expanded(child: Text(_replyTo!.text, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.chatMeta))),
              IconButton(tooltip: 'إلغاء الرد', icon: const Icon(Icons.close, size: 18), onPressed: () => setState(() => _replyTo = null)),
            ]),
          ListenableBuilder(listenable: Listenable.merge([_text, widget.inbox.quickReplies]), builder: (_, _) => _quickReplies()),
          Row(crossAxisAlignment: CrossAxisAlignment.end, spacing: 10, children: [
            if (item.canAttach && !_note)
              IconButton(tooltip: 'إرفاق', constraints: const BoxConstraints.tightFor(width: 44, height: 44), icon: const Icon(Icons.add, size: 26, color: Brand.chatMeta), onPressed: _busy ? null : () => _attach(item)),
            Expanded(
              child: TextField(
                controller: _text,
                focusNode: _focus,
                onTap: () => setState(() => _emoji = false),
                minLines: 1,
                maxLines: 5,
                maxLength: 4000,
                buildCounter: (_, {required currentLength, required isFocused, required maxLength}) => null,
                textCapitalization: TextCapitalization.sentences,
                style: const TextStyle(fontSize: 16, height: 1.6),
                decoration: InputDecoration(
                  hintText: _note ? 'ملاحظة يراها فريقك فقط' : 'اكتب رسالتك هنا',
                  fillColor: _note ? Brand.privateNote : Colors.white,
                  isDense: true,
                  prefixIcon: IconButton(tooltip: _emoji ? 'لوحة المفاتيح' : 'إيموجي', icon: Icon(_emoji ? Icons.keyboard_outlined : Icons.emoji_emotions_outlined, color: Brand.chatMeta), onPressed: _toggleEmoji),
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
                  focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: const BorderSide(color: Brand.send, width: 1.5)),
                ),
              ),
            ),
            ListenableBuilder(listenable: _text, builder: (_, _) {
              final voice = item.canAttach && !_note && _text.text.trim().isEmpty;
              return IconButton.filled(
              tooltip: voice ? 'تسجيل رسالة صوتية' : _note ? 'حفظ الملاحظة' : 'إرسال',
              style: IconButton.styleFrom(backgroundColor: Brand.send, foregroundColor: Colors.white, fixedSize: const Size.square(44)),
              icon: Icon(voice ? Icons.mic : _note ? Icons.check : Icons.send, size: 20),
              onPressed: _busy ? null : () => voice ? _recordVoice(item) : _send(item),
            );
            }),
          ]),
          if (_emoji) EmojiPanel(onPick: _addEmoji),
        ]),
      ),
    );
  }

  /// Appears while the message ends in "/", as on the dashboard.
  Widget _quickReplies() {
    final replies = matchingReplies(widget.inbox.quickReplies.value, _text.text);
    if (replies.isEmpty) return const SizedBox.shrink();
    return Semantics(
      container: true,
      label: 'الردود السريعة',
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Brand.card)),
        clipBehavior: Clip.antiAlias,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 240),
          child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(6), children: [
            for (final reply in replies)
              InkWell(
                onTap: () {
                  final text = withReply(_text.text, reply);
                  _text.value = TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
                  _api.usedQuickReply(reply.id).ignore();
                },
                child: Padding(
                  padding: const EdgeInsets.all(10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
                    Text(reply.shortcut, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold)),
                    Text(reply.text, maxLines: 3, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, height: 1.6, color: Brand.muted)),
                  ]),
                ),
              ),
          ]),
        ),
      ),
    );
  }

  Widget _mode(String label, IconData icon, bool note) {
    final active = _note == note;
    final color = !active ? Brand.chatMeta : note ? Brand.noteText : const Color(0xFF0F766E);
    return Semantics(
      button: true,
      selected: active,
      child: Material(
        // The note's own yellow, here and behind the text, so it is never mistaken for a reply to the customer.
        color: active && note ? Brand.privateNote : Colors.transparent,
        shape: const StadiumBorder(),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () {
            setState(() => _note = note);
            _keepDraft();
          },
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(mainAxisSize: MainAxisSize.min, spacing: 8, children: [
              Icon(icon, size: 20, color: color, textDirection: TextDirection.ltr),
              Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: color)),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _windowNotice(Conversation item) {
    DateTime? last;
    Message? failed;
    for (final message in item.withThread(_thread)) {
      if (message.direction == 'in') last = message.createdAt ?? last;
      if (message.isOut && message.deliveryStatus == 'failed') failed = message;
    }
    const small = TextStyle(fontFamily: 'Thmanyah Sans', fontSize: 13);
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.all(12),
      child: SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(color: Brand.noteBubble, border: Border.all(color: const Color(0xFFFDBA74)), borderRadius: BorderRadius.circular(14)),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
            Row(spacing: 8, children: [
              const Icon(Icons.timer_outlined, size: 18, color: Brand.noteText),
              const Expanded(child: Text('انتهت نافذة الرد (24 ساعة)', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Brand.noteText))),
              if (last != null) Pill('مرّت ${DateTime.now().difference(last).inHours} ساعة', back: Colors.white, color: Brand.noteText, size: 12),
            ]),
            if (failed != null)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(color: const Color(0xFFFFF1F2), border: Border.all(color: const Color(0xFFFECDD3)), borderRadius: BorderRadius.circular(12)),
                child: Text(
                  'تعذر تسليم آخر رسالة: ${failed.deliveryError.isEmpty ? 'رفضت القناة الرسالة' : failed.deliveryError}.',
                  style: const TextStyle(fontSize: 12, height: 1.7, fontWeight: FontWeight.bold, color: Brand.danger),
                ),
              ),
            Wrap(spacing: 8, runSpacing: 8, children: [
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: Brand.action, minimumSize: const Size(0, 44), padding: const EdgeInsets.symmetric(horizontal: 16), textStyle: small),
                onPressed: _busy ? null : () => _pickTemplate(item),
                child: const Text('إرسال قالب'),
              ),
              if (!item.isClosed) OutlinedButton(
                style: OutlinedButton.styleFrom(
                  backgroundColor: Brand.control,
                  foregroundColor: Brand.controlText,
                  minimumSize: const Size(0, 44),
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  side: const BorderSide(color: Brand.card),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  textStyle: small,
                ),
                onPressed: () => setState(() => _note = true),
                child: const Text('ملاحظة خاصة'),
              ),
            ]),
          ]),
        ),
      ),
    );
  }
}

const _paperShadow = [BoxShadow(color: Color(0x210B141A), offset: Offset(0, 1), blurRadius: .5)];

class _DayChip extends StatelessWidget {
  const _DayChip(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 12, bottom: 4),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8), boxShadow: _paperShadow),
        child: Text(text, style: const TextStyle(fontSize: 13, height: 1.7, fontWeight: FontWeight.bold, color: Brand.chatMeta)),
      );
}

class _SystemLine extends StatelessWidget {
  const _SystemLine(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.fromLTRB(19, 8, 19, 0),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
        decoration: BoxDecoration(color: const Color(0xFFFFF5D6), borderRadius: BorderRadius.circular(12), boxShadow: _paperShadow),
        child: Text(text, textAlign: TextAlign.center, style: const TextStyle(fontSize: 13, height: 1.6, fontWeight: FontWeight.w500, color: Color(0xFF54503A))),
      );
}

/// The small corner that ties a bubble to its side.
class _Tail extends CustomPainter {
  const _Tail(this.color, {required this.right});

  final Color color;
  final bool right;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
        Path()
          ..moveTo(0, 0)
          ..lineTo(size.width, 0)
          ..lineTo(right ? 0 : size.width, size.height)
          ..close(),
        Paint()..color = color,
      );

  @override
  bool shouldRepaint(_Tail old) => old.color != color || old.right != right;
}

/// The dashboard's customer panel, with what the app knows. The phone number is copied with a tap.
class CustomerFile extends StatelessWidget {
  const CustomerFile({super.key, required this.item, required this.user, required this.api, this.onStage, this.onTags, this.onDelete, this.escalation = const []});

  final Conversation item;
  final User user;

  /// Changes the customer's stage; null while something else is being saved.
  final VoidCallback? onStage;
  final VoidCallback? onTags;
  final Api api;

  /// Empty unless the conversation is escalated and this person manages that.
  final List<PanelAction> escalation;
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    Widget line(String label, String value, {VoidCallback? onTap}) => InkWell(
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 52),
            decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.card))),
            child: Row(spacing: 12, children: [
              Text(label, style: const TextStyle(fontSize: 15, color: Brand.controlText)),
              Expanded(child: Text(value, textAlign: TextAlign.left, textDirection: onTap == null ? null : TextDirection.ltr, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold))),
              if (onTap != null) const Icon(Icons.copy, size: 16, color: Brand.muted, semanticLabel: 'نسخ'),
            ]),
          ),
        );
    return ListView(padding: const EdgeInsets.all(20), children: [
      Center(
        child: Container(
          width: 56,
          height: 56,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: const Color(0xFFDCEFEC), borderRadius: BorderRadius.circular(14)),
          child: ExcludeSemantics(child: Text(item.initial, textScaler: TextScaler.noScaling, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF0F5F5A)))),
        ),
      ),
      const SizedBox(height: 10),
      Text(item.customer, textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      Center(child: Pill(channelNames[item.channel] ?? item.channel, back: const Color(0xFFE3F6EC), color: const Color(0xFF0B7A43), size: 13)),
      const SizedBox(height: 14),
      if (escalation.isNotEmpty) ...[const Text('محادثة مصعّدة: العميل ينتظر الرد.', style: TextStyle(fontWeight: FontWeight.bold, color: Brand.dangerText)), ActionRow(escalation), const SizedBox(height: 14)],
      AdSourceCard(api: api, conversationId: item.id),
      if (item.phone.isNotEmpty)
        line('الجوال', item.phone, onTap: () {
          Clipboard.setData(ClipboardData(text: item.phone));
          showMessage(context, 'نُسخ رقم العميل');
        }),
      line('المسؤول', item.isAssigned ? item.assignee : unassignedName),
      // Someone who commented on LinkedIn is never a lead (lib/linkedin-data.ts at the root).
      if (item.channel != 'linkedin')
        Semantics(
          button: true,
          child: InkWell(
            onTap: onStage,
            child: Container(
              constraints: const BoxConstraints(minHeight: 52),
              decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.card))),
              child: Row(spacing: 6, children: [
                const Text('الحالة', style: TextStyle(fontSize: 15, color: Brand.controlText)),
                Expanded(child: Align(alignment: AlignmentDirectional.centerEnd, child: stagePill(stageOf(item), user, size: 13))),
                const SizedBox(width: 4),
                const Text('تغيير', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Brand.actionText)),
                const Icon(Icons.keyboard_arrow_down, size: 18, color: Brand.actionText),
              ]),
            ),
          ),
        ),
      const SizedBox(height: 10),
      Row(children: [
        const Expanded(child: Text('الوسوم', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
        TextButton(onPressed: onTags, child: Text(item.tags.isEmpty ? 'إضافة وسم' : 'تعديل الوسوم')),
      ]),
      if (item.tags.isNotEmpty) Wrap(spacing: 6, runSpacing: 6, children: [for (final tag in item.tags) Pill(tag, back: const Color(0xFFDFF3E8), color: const Color(0xFF1F7A4D), size: 12)]),
      if (user.canDeleteConversations) ...[
        const SizedBox(height: 24),
        TextButton.icon(style: TextButton.styleFrom(foregroundColor: Brand.dangerText), icon: const Icon(Icons.delete_outline), label: const Text('حذف المحادثة'), onPressed: onDelete),
      ],
    ]);
  }
}

class MessageBubble extends StatelessWidget {
  const MessageBubble({super.key, required this.message, required this.api, this.grouped = false, this.onLongPress});

  final Message message;
  final Api api;

  /// Follows another message from the same person, so it has no corner and no name of its own.
  final bool grouped;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) {
    final attachment = message.isDeleted ? null : message.attachment;
    final (color, side) = message.isNote ? (Brand.privateNote, AlignmentDirectional.center) : message.isOut ? (Brand.outBubble, AlignmentDirectional.centerEnd) : (Colors.white, AlignmentDirectional.centerStart);
    final failed = message.deliveryStatus == 'failed';
    final tail = !grouped && !message.isNote;
    final right = message.isOut == (Directionality.of(context) == TextDirection.ltr);
    final corner = Radius.circular(tail ? 0 : 8);
    final shape = BorderRadius.only(
      topLeft: right ? const Radius.circular(8) : corner,
      topRight: right ? corner : const Radius.circular(8),
      bottomLeft: const Radius.circular(8),
      bottomRight: const Radius.circular(8),
    );
    final body = IntrinsicWidth(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        if (message.isNote)
          Text('ملاحظة خاصة${message.author.isEmpty ? '' : '، ${message.author}'}', style: const TextStyle(fontSize: 13, height: 1.6, fontWeight: FontWeight.bold, color: Brand.chatInk))
        else if (message.isOut && !grouped && message.author.isNotEmpty)
          Text(message.author, style: const TextStyle(fontSize: 13, height: 1.3, fontWeight: FontWeight.bold, color: Brand.send)),
        if (message.replyText.isNotEmpty)
          Container(
            margin: const EdgeInsets.symmetric(vertical: 4),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: const BoxDecoration(color: Color(0x0D0B141A), border: BorderDirectional(start: BorderSide(color: Brand.send, width: 3))),
            child: Text(message.replyText, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.chatMeta, fontSize: 13)),
          ),
        if (attachment != null) Align(alignment: AlignmentDirectional.centerStart, child: AttachmentView(attachment: attachment, api: api)),
        if (attachment == null || message.hasOwnText) LinkedText(message.text),
        if (!message.isDeleted && message.source != null) _SourceLine(message.source!),
        if (attachment != null && message.transcript.isNotEmpty) Text(message.transcript, style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.chatInk)),
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Row(mainAxisSize: MainAxisSize.min, spacing: 4, children: [
            Text(message.createdAt == null ? message.time : clock(message.createdAt!), style: const TextStyle(fontSize: 12, height: 1.6, color: Brand.chatMeta)),
            if (message.isOut && !failed && message.deliveryStatus.isNotEmpty)
              Icon(
                message.deliveryStatus == 'sent' ? Icons.done : Icons.done_all,
                size: 15,
                color: message.deliveryStatus == 'read' ? const Color(0xFF027EB5) : Brand.chatMeta,
                semanticLabel: switch (message.deliveryStatus) { 'read' => 'قُرئت', 'delivered' => 'وصلت', _ => 'أُرسلت' },
              ),
          ]),
        ),
        if (failed) ...[
          const Text('✗ فشل التسليم', style: TextStyle(fontSize: 12, height: 1.6, fontWeight: FontWeight.bold, color: Brand.chatInk)),
          if (message.deliveryError.isNotEmpty) Text(message.deliveryError, style: const TextStyle(fontSize: 12, color: Brand.danger)),
        ],
      ]),
    );
    return Padding(
      padding: EdgeInsets.only(top: grouped ? 3 : 8),
      child: Align(
        alignment: side,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .8),
          child: Stack(clipBehavior: Clip.none, children: [
            if (tail) Positioned(top: 0, left: right ? null : -8, right: right ? -8 : null, child: CustomPaint(size: const Size(9, 13), painter: _Tail(color, right: right))),
            DecoratedBox(
              decoration: BoxDecoration(color: color, borderRadius: shape, boxShadow: _paperShadow),
              child: Material(
                type: MaterialType.transparency,
                child: InkWell(
                  borderRadius: shape,
                  onLongPress: onLongPress,
                  child: Padding(padding: const EdgeInsets.fromLTRB(9, 6, 9, 4), child: body),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// The post a comment was written under, or the ad form a lead came from.
class _SourceLine extends StatelessWidget {
  const _SourceLine(this.source);

  final Map<String, dynamic> source;

  @override
  Widget build(BuildContext context) {
    final form = source['type'] == 'lead_form';
    final label = source['label'] as String? ?? '';
    final url = Uri.tryParse(source['url'] as String? ?? '');
    final opens = !form && url != null && (url.isScheme('https') || url.isScheme('http'));
    final line = Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
      Icon(form ? Icons.assignment_outlined : Icons.article_outlined, size: 16, color: Brand.chatMeta),
      Flexible(child: Text(label.isNotEmpty ? label : form ? 'نموذج إعلان' : 'البوست المرتبط بالتعليق', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: Brand.chatMeta, decoration: opens ? TextDecoration.underline : null))),
    ]);
    if (!opens) return Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: line);
    return Semantics(link: true, child: InkWell(onTap: () => launchUrl(url, mode: LaunchMode.externalApplication), child: ConstrainedBox(constraints: const BoxConstraints(minHeight: 44), child: Align(widthFactor: 1, alignment: AlignmentDirectional.centerStart, child: line))));
  }
}

final _linkPattern = RegExp(r'https?://[^\s<>"]+');

/// Message text whose web links open in the browser.
class LinkedText extends StatelessWidget {
  const LinkedText(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final spans = <InlineSpan>[];
    text.splitMapJoin(
      _linkPattern,
      onMatch: (match) {
        final link = match[0]!;
        spans.add(WidgetSpan(
          alignment: PlaceholderAlignment.baseline,
          baseline: TextBaseline.alphabetic,
          child: Semantics(
            link: true,
            child: GestureDetector(
              onTap: () => launchUrl(Uri.parse(link), mode: LaunchMode.externalApplication),
              // The surrounding text already applies the phone's text size.
              child: Text(link, textScaler: TextScaler.noScaling, textDirection: TextDirection.ltr, style: const TextStyle(color: Brand.chatInk, decoration: TextDecoration.underline)),
            ),
          ),
        ));
        return '';
      },
      onNonMatch: (plain) {
        spans.add(TextSpan(text: plain));
        return '';
      },
    );
    return Text.rich(TextSpan(children: spans), style: const TextStyle(fontSize: 15, height: 1.65, color: Brand.chatInk));
  }
}

class AttachmentView extends StatelessWidget {
  const AttachmentView({super.key, required this.attachment, required this.api});

  final Attachment attachment;
  final Api api;

  @override
  Widget build(BuildContext context) => switch (attachment.type) {
        'image' || 'sticker' => GestureDetector(
            onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
              builder: (_) => Scaffold(
                backgroundColor: Colors.black,
                appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white),
                body: Center(child: InteractiveViewer(maxScale: 5, child: _image(BoxFit.contain))),
              ),
            )),
            child: ClipRRect(borderRadius: BorderRadius.circular(10), child: SizedBox(width: 240, height: attachment.type == 'sticker' ? 140 : 220, child: _image(attachment.type == 'sticker' ? BoxFit.contain : BoxFit.cover))),
          ),
        'audio' => AudioAttachment(attachment: attachment, api: api),
        _ => FileAttachment(attachment: attachment, api: api),
      };

  Widget _image(BoxFit fit) => Image.network(
        Api.fileUrl(attachment.url),
        headers: api.fileHeaders(attachment.url),
        fit: fit,
        semanticLabel: 'صورة',
        loadingBuilder: (_, child, progress) => progress == null ? child : const Center(child: CircularProgressIndicator()),
        errorBuilder: (_, _, _) => const Center(child: Text('تعذر تحميل الصورة', style: TextStyle(color: Brand.muted))),
      );
}

class AudioAttachment extends StatefulWidget {
  const AudioAttachment({super.key, required this.attachment, required this.api});

  final Attachment attachment;
  final Api api;

  @override
  State<AudioAttachment> createState() => _AudioAttachmentState();
}

class _AudioAttachmentState extends State<AudioAttachment> {
  AudioPlayer? _player;
  bool _loading = false;

  @override
  void dispose() {
    _player?.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    final ready = _player;
    if (ready != null) {
      return ready.state == PlayerState.playing ? ready.pause() : ready.resume();
    }
    setState(() => _loading = true);
    try {
      final file = await _saveTemporarily(widget.api, widget.attachment);
      if (!mounted) return;
      final player = AudioPlayer();
      await player.setReleaseMode(ReleaseMode.stop);
      _player = player;
      await player.play(DeviceFileSource(file.path));
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    } catch (_) {
      _player?.dispose();
      _player = null;
      if (mounted) showMessage(context, 'تعذر تشغيل التسجيل.');
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) => StreamBuilder<PlayerState>(
        stream: _player?.onPlayerStateChanged,
        initialData: _player?.state,
        builder: (_, state) {
          final playing = state.data == PlayerState.playing;
          return Row(mainAxisSize: MainAxisSize.min, children: [
            _loading
                ? const Padding(padding: EdgeInsets.all(14), child: SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2)))
                : IconButton(tooltip: playing ? 'إيقاف' : 'تشغيل', color: Brand.main, iconSize: 32, icon: Icon(playing ? Icons.pause_circle : Icons.play_circle), onPressed: _toggle),
            const Text('تسجيل صوتي'),
            const SizedBox(width: 8),
          ]);
        },
      );
}

class FileAttachment extends StatefulWidget {
  const FileAttachment({super.key, required this.attachment, required this.api});

  final Attachment attachment;
  final Api api;

  @override
  State<FileAttachment> createState() => _FileAttachmentState();
}

class _FileAttachmentState extends State<FileAttachment> {
  bool _loading = false;

  Future<void> _open() async {
    setState(() => _loading = true);
    try {
      final file = await _saveTemporarily(widget.api, widget.attachment);
      final result = await OpenFilex.open(file.path);
      if (result.type != ResultType.done && mounted) showMessage(context, 'لا يوجد تطبيق يفتح هذا الملف.');
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final video = widget.attachment.type == 'video';
    return TextButton.icon(
      onPressed: _loading ? null : _open,
      icon: _loading ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(video ? Icons.play_circle_outline : Icons.description_outlined),
      label: Text(widget.attachment.name.isEmpty ? (video ? 'فيديو' : 'ملف') : widget.attachment.name, maxLines: 2, overflow: TextOverflow.ellipsis),
    );
  }
}

/// The name comes from the customer, so only its safe characters reach the file system.
Future<File> _saveTemporarily(Api api, Attachment attachment) async {
  final bytes = await api.download(attachment.url);
  final folder = await (await getTemporaryDirectory()).createTemp('attachment');
  return File('${folder.path}/${safeFileName(attachment.name)}').writeAsBytes(bytes);
}

String safeFileName(String name) {
  final clean = name.replaceAll(RegExp(r'[^\p{L}\p{N}._ -]', unicode: true), '_').replaceAll(RegExp(r'^\.+'), '').trim();
  if (clean.isEmpty) return 'attachment';
  return clean.length > 100 ? clean.substring(clean.length - 100) : clean;
}
