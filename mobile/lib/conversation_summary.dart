import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_screen.dart' show Pill;
import 'theme.dart';

/// The AI summary of the open conversation, above the composer. It is written only when asked (each time is one AI request); a saved one opens
/// folded, and can be rewritten only once newer messages have arrived.
class ConversationSummaryCard extends StatefulWidget {
  const ConversationSummaryCard({super.key, required this.api, required this.conversationId, required this.lastMessageId, required this.hidden});

  final Api api;
  final String conversationId;
  final String lastMessageId;

  /// While something else needs the room.
  final bool hidden;

  @override
  State<ConversationSummaryCard> createState() => _ConversationSummaryCardState();
}

class _ConversationSummaryCardState extends State<ConversationSummaryCard> with WidgetsBindingObserver {
  Map<String, dynamic>? _summary;
  bool _available = false;
  bool _busy = false;
  bool _open = false;
  bool _keyboard = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void didUpdateWidget(ConversationSummaryCard old) {
    super.didUpdateWidget(old);
    if (old.lastMessageId != widget.lastMessageId) _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeMetrics() {
    final keyboard = View.of(context).viewInsets.bottom > 0;
    if (keyboard != _keyboard) setState(() => _keyboard = keyboard);
  }

  Future<void> _load() async {
    try {
      final data = await widget.api.summary(widget.conversationId);
      // One being written now is newer than this answer.
      if (mounted && !_busy) setState(() => _show(data));
    } on ApiException {
      // Without it the conversation works as before; the next message asks again.
    }
  }

  void _show(Map<String, dynamic> data) {
    _summary = data['summary'] as Map<String, dynamic>?;
    _available = data['available'] == true;
  }

  Future<void> _summarize() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final data = await widget.api.summarize(widget.conversationId);
      if (!mounted) return;
      _show({...data, 'available': true});
      _open = true;
    } on ApiException catch (error) {
      _error = error.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final summary = _summary;
    if (widget.hidden || _keyboard || (summary == null && !_available)) return const SizedBox.shrink();
    return Container(
      width: double.infinity,
      decoration: const BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: Brand.row))),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (summary == null)
          _action(_busy ? 'جارٍ التلخيص…' : 'لخّص المحادثة')
        else ...[
          Semantics(
            expanded: _open,
            child: InkWell(
              onTap: () => setState(() => _open = !_open),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Row(spacing: 8, children: [
                  const Icon(Icons.auto_awesome, size: 18, color: Brand.link),
                  const Expanded(child: Text('ملخص المحادثة', style: TextStyle(fontWeight: FontWeight.bold, color: Brand.link))),
                  _feeling('${summary['sentiment']}'),
                  Icon(_open ? Icons.expand_more : Icons.expand_less, color: Brand.muted),
                ]),
              ),
            ),
          ),
          if (_open)
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 150),
              child: SingleChildScrollView(
                padding: const EdgeInsets.only(bottom: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
                  if ('${summary['topic'] ?? ''}'.isNotEmpty) Text('${summary['topic']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                  Text('${summary['summary']}', style: const TextStyle(height: 1.6)),
                ]),
              ),
            ),
          if (_available && summary['stale'] == true) _action(_busy ? 'جارٍ التلخيص…' : 'تحديث: وصلت رسائل جديدة'),
        ],
        if (_error != null) Semantics(liveRegion: true, child: Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_error!, style: const TextStyle(color: Brand.danger)))),
      ]),
    );
  }

  Widget _action(String label) => TextButton.icon(
        style: TextButton.styleFrom(foregroundColor: Brand.link, padding: EdgeInsets.zero, minimumSize: const Size(48, 48)),
        icon: _busy ? const SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.auto_awesome, size: 18),
        label: Text(label),
        onPressed: _busy ? null : _summarize,
      );

  static Widget _feeling(String sentiment) => switch (sentiment) {
        'positive' => const Pill('راضٍ', back: Brand.soft, color: Brand.link),
        'negative' => const Pill('منزعج', back: Brand.dangerBack, color: Brand.dangerText),
        _ => const Pill('محايد', back: Brand.chatBar, color: Brand.muted),
      };
}
