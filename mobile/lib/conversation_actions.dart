import 'package:material_ui/material_ui.dart';

import 'inbox_store.dart';
import 'models.dart';
import 'records.dart' show PanelAction, confirm;

const closeQuestion = 'إغلاق المحادثة؟ قد يصل للعميل طلب تقييم أو رسالة تلقائية حسب إعداداتكم.';

typedef RunChange = Future<void> Function(Future<void> Function() change, {String? done});

/// What the owner or a supervisor can do with an escalated conversation.
List<PanelAction> escalationActions(BuildContext context, InboxStore inbox, Conversation item, RunChange run) {
  final user = inbox.user;
  if (!item.isEscalated || !user.canReopen) return const [];
  return [
    if (item.isAssigned && item.assignee != user.name)
      ('تنبيه ${item.assignee} بالرد', Icons.notifications_active_outlined, () => run(() => inbox.api.data('POST', '/api/conversations/escalation/nudge', {'id': item.id}), done: 'أُرسل التنبيه')),
    ('إزالة من التصعيد', Icons.remove_circle_outline, () => run(() => inbox.api.data('DELETE', '/api/conversations/escalation', {'ids': [item.id]}), done: 'أُزيلت من التصعيد')),
  ];
}

/// What a long press on a conversation in the list offers.
List<PanelAction> conversationActions(BuildContext context, InboxStore inbox, Conversation item, RunChange run) => [
      if (item.unread == 0)
        ('تعليم كغير مقروءة', Icons.mark_chat_unread_outlined, () => run(() => inbox.api.updateConversation(item.id, {'unread': 1})))
      else
        ('تعليم كمقروءة', Icons.mark_chat_read_outlined, () => run(() => inbox.api.updateConversation(item.id, {'unread': 0}))),
      ...escalationActions(context, inbox, item, run),
      if (!item.isClosed)
        ('إغلاق المحادثة', Icons.check_circle_outline, () async {
          if (await confirm(context, closeQuestion, 'إغلاق المحادثة')) await run(() => inbox.api.updateConversation(item.id, {'status': 'closed'}));
        })
      else if (inbox.user.canReopen)
        ('فتح المحادثة من جديد', Icons.undo, () => run(() => inbox.api.updateConversation(item.id, {'status': item.isAssigned ? 'assigned' : 'unassigned'}))),
    ];
