const unassignedName = 'بدون موظف';
const _deletedText = 'تم حذف هذه الرسالة';

class User {
  User.fromJson(Map<String, dynamic> json)
      : name = json['name'] as String? ?? '',
        email = json['email'] as String? ?? '',
        role = json['role'] as String? ?? '',
        subscriptionExpired = json['subscriptionExpired'] == true,
        views = {...?((json['access'] as Map<String, dynamic>?)?['views'] as List?)?.cast<String>()},
        basicReports = (json['access'] as Map<String, dynamic>?)?['basicReports'] == true,
        clinic = (json['access'] as Map<String, dynamic>?)?['clinic'] == true,
        channels = _names(json, 'channels'),
        adPlatforms = _names(json, 'adPlatforms'),
        stores = _names(json, 'stores'),
        previewChannels = _names(json, 'previewChannels') ?? const {};

  static Set<String>? _names(Map<String, dynamic> json, String key) => switch ((json['access'] as Map<String, dynamic>?)?[key]) {
        final List<dynamic> names => {...names.cast<String>()},
        _ => null,
      };

  final String name;
  final String email;
  final String role;

  final bool subscriptionExpired;

  /// The sections this person may open; empty from a server that does not say, which means the conversations alone.
  final Set<String> views;

  /// The package has the summary of the reports only.
  final bool basicReports;
  final bool clinic;

  /// What the package includes; null means all of them (the server refuses what it does not).
  final Set<String>? channels;
  final Set<String>? adPlatforms;
  final Set<String>? stores;

  /// "Coming soon" channels this account may already use.
  final Set<String> previewChannels;

  bool get isOwner => role == 'مالك الحساب';
  bool get canReopen => isOwner || role == 'مشرف';
  bool get canDeleteConversations => canReopen;
}

class Attachment {
  Attachment.fromJson(Map<String, dynamic> json)
      : type = json['type'] as String? ?? 'document',
        url = json['url'] as String? ?? '',
        name = json['name'] as String? ?? '';

  /// image, audio, video, sticker or document.
  final String type;
  final String url;
  final String name;
}

const _systemNotes = {'system_assignment', 'system_escalation', 'system_escalation_dismissed', 'system_nudge'};

class Message {
  Message.fromJson(Map<String, dynamic> json)
      : id = json['id'] as String,
        direction = json['direction'] as String? ?? 'in',
        text = json['text'] as String? ?? '',
        createdAt = DateTime.tryParse(json['createdAt'] as String? ?? '')?.toLocal(),
        time = json['time'] as String? ?? '',
        author = json['author'] as String? ?? '',
        attachment = json['attachment'] == null ? null : Attachment.fromJson(json['attachment'] as Map<String, dynamic>),
        source = switch (json['source']) {
          final Map<String, dynamic> source when source['type'] != 'x_dm' && !_systemNotes.contains(source['type']) => source,
          _ => null,
        },
        isSystem = _systemNotes.contains((json['source'] as Map<String, dynamic>?)?['type']),
        replyText = (json['replyTo'] as Map<String, dynamic>?)?['text'] as String? ?? '',
        transcript = json['transcript'] as String? ?? '',
        deliveryStatus = json['deliveryStatus'] as String? ?? '',
        deliveryError = json['deliveryError'] as String? ?? '';

  final String id;

  /// in, out or note (seen by the team only).
  final String direction;
  final String text;
  final DateTime? createdAt;
  final String time;
  final String author;
  final Attachment? attachment;
  final String replyText;

  /// What a voice message says, once someone asked for it.
  final String transcript;

  /// The post or the ad form the message is about: {type, label, url}.
  final Map<String, dynamic>? source;

  /// A line the system wrote, such as who the conversation was assigned to.
  final bool isSystem;
  final String deliveryStatus;
  final String deliveryError;

  bool get isDeleted => text == _deletedText;
  bool get isOut => direction == 'out';
  bool get isNote => direction == 'note';

  /// Sent by the same person within five minutes of the one before it, so it is drawn as part of it.
  bool continues(Message? before) {
    final from = before?.createdAt, to = createdAt;
    if (before == null || from == null || to == null || isSystem || before.isSystem) return false;
    if (before.direction != direction || before.author != author) return false;
    final gap = to.difference(from);
    return !gap.isNegative && gap <= const Duration(minutes: 5) && from.day == to.day;
  }

  /// The server fills in a stand-in text for a file sent without words.
  bool get hasOwnText => attachment == null || !{'صورة', 'فيديو وارد', 'ملصق وارد', 'مستند', 'تسجيل صوتي', attachment!.name}.contains(text);
}

/// Who sent an outbound message that no one on the team wrote (the dashboard's lib/reply-status.ts).
const _automaticAuthors = {'الرد الآلي', 'رد آلي - خارج أوقات الدوام', 'الأتمتة', 'نظام', 'نظام التقييم', 'Linkly', 'Google Business'};

/// At least this many of a conversation's latest messages come with the inbox (lib/conversation-window.ts).
const recentMessages = 50;

List<Message> messagesFrom(Object? rows) => [for (final row in rows as List? ?? const []) Message.fromJson(row as Map<String, dynamic>)];

enum Priority { normal, high, urgent }

class Conversation {
  Conversation.fromJson(Map<String, dynamic> json)
      : id = json['id'] as String,
        channel = json['channel'] as String? ?? 'whatsapp',
        customer = json['customer'] as String? ?? '',
        phone = json['phone'] as String? ?? '',
        initial = json['initial'] as String? ?? '',
        lastMessage = json['lastMessage'] as String? ?? '',
        lastIsOut = json['lastMessageDirection'] == 'out',
        lastMessageAt = DateTime.tryParse(json['lastMessageAt'] as String? ?? '')?.toLocal(),
        status = json['status'] as String? ?? 'unassigned',
        assignee = json['assignee'] as String? ?? '',
        isEscalated = json['isEscalated'] == true,
        tags = [...?(json['tags'] as List?)?.cast<String>()],
        stage = json['pipelineStage'] as String? ?? '',
        dealValue = json['dealValue'] as num? ?? 0,
        adPlatform = json['adPlatform'] as String? ?? '',
        rating = json['rating'] as num? ?? 0,
        ratingEmployee = json['ratingEmployee'] as String? ?? '',
        unread = (json['unread'] as num?)?.toInt() ?? 0,
        windowExpired = json['windowExpired'] == true,
        messages = messagesFrom(json['messages']);

  final String id;
  final String channel;
  final String customer;
  final String phone;
  final String initial;
  final String lastMessage;
  final bool lastIsOut;
  final DateTime? lastMessageAt;
  final String status;
  final String assignee;
  final bool isEscalated;
  final List<String> tags;
  final String stage;
  final num dealValue;

  /// The ad platform the customer came from; empty when none.
  final String adPlatform;
  final num rating;
  final String ratingEmployee;
  int unread;
  final bool windowExpired;
  final List<Message> messages;

  /// The whole [thread], once loaded, before the latest messages the inbox keeps fresh.
  List<Message> withThread(List<Message> thread) {
    final recent = {for (final message in messages) message.id};
    return [...thread.takeWhile((message) => !recent.contains(message.id)), ...messages];
  }

  /// How long the customer has waited since their last message, or null when no one on the team owes them an answer.
  Duration? waitedFor(DateTime now) {
    if (isClosed) return null;
    for (final message in messages.reversed) {
      if (message.isOut && message.deliveryStatus != 'failed' && !_automaticAuthors.contains(message.author.trim())) return null;
      if (message.direction != 'in') continue;
      final at = message.createdAt;
      if (at == null) return null;
      final wait = now.difference(at);
      return wait.isNegative ? Duration.zero : wait;
    }
    return null;
  }

  bool get isClosed => status == 'closed';
  bool get isAssigned => assignee.isNotEmpty && assignee != unassignedName;

  /// The dashboard's rule: two hours of waiting is urgent; fifteen minutes, or three unread messages, is high.
  Priority priority(DateTime now) {
    final minutes = waitedFor(now)?.inMinutes ?? 0;
    if (minutes >= 120) return Priority.urgent;
    return minutes >= 15 || unread >= 3 ? Priority.high : Priority.normal;
  }

  /// The last message as the list shows it: links, addresses and phone numbers are masked, as in the dashboard.
  String get preview {
    final text = lastMessage
        .replaceAll(RegExp(r'https?://\S+', caseSensitive: false), '[رابط]')
        .replaceAllMapped(RegExp(r'[\w.+-]+@([\w.-]+\.[a-z]{2,})', caseSensitive: false), (match) => '•••@${match[1]}')
        .replaceAllMapped(RegExp(r'\+?\d[\d\s()-]{7,}\d'), (match) => '${match[0]!.substring(0, 2)}••••${match[0]!.substring(match[0]!.length - 2)}')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    return '${lastIsOut ? 'أنت: ' : ''}${text.isEmpty ? 'رسالة بدون معاينة' : text}';
  }

  /// Sending files is available on WhatsApp only (the send route refuses it elsewhere).
  bool get canAttach => channel == 'whatsapp';

  /// Channels whose messages may not be shown to an AI (lib/google-ai-channel.ts).
  bool get aiAllowed => !const {'email', 'gmail', 'youtube', 'google_maps', 'linkedin'}.contains(channel);

  /// A comment is answered under the comment itself, not as a new message (same rule as the dashboard's inbox).
  bool isComment(Message message) =>
      const {'instagram', 'youtube', 'linkedin', 'tiktok'}.contains(channel) && message.direction == 'in' && message.text.startsWith('تعليق:');
}

class Template {
  Template.fromJson(Map<String, dynamic> json)
      : name = json['name'] as String,
        message = json['message'] as String? ?? '',
        language = json['language'] as String? ?? 'ar';

  final String name;
  final String message;
  final String language;
}

const channelNames = {
  'whatsapp': 'واتساب',
  'instagram': 'إنستقرام',
  'x': 'X',
  'facebook': 'فيسبوك',
  'google_maps': 'خرائط Google',
  'website': 'الموقع',
  'telegram': 'تيليجرام',
  'email': 'البريد',
  'tiktok': 'تيك توك',
  'sms': 'SMS',
  'youtube': 'يوتيوب',
  'linkedin': 'لينكد إن',
  'snapchat': 'سناب شات',
};

enum InboxFilter {
  all('الكل'),
  mine('محادثاتي'),
  escalated('تصعيد'),
  unread('غير مقروء'),
  unassigned('غير مسندة'),
  assigned('مسندة'),
  closed('مغلقة');

  const InboxFilter(this.label);
  final String label;

  /// The states each role sees, as in the dashboard. The owner's last three are behind the arrow.
  static List<InboxFilter> shownTo(User user) => user.isOwner
      ? const [all, mine, escalated, unread]
      : user.canReopen
          ? const [all, mine, escalated, unread, closed]
          : const [mine, unread, closed];
  static List<InboxFilter> moreFor(User user) => user.isOwner ? const [unassigned, assigned, closed] : const [];

  bool matches(Conversation item, User user) => switch (this) {
        all => true,
        mine => item.assignee == user.name && !item.isClosed,
        escalated => item.isEscalated,
        unread => item.unread > 0,
        _ => item.status == name,
      };
}

enum InboxSort {
  newest('الأحدث أولًا'),
  waiting('الأطول انتظارًا'),
  oldest('الأقدم أولًا'),
  priority('حسب الأولوية');

  const InboxSort(this.label);
  final String label;

  List<Conversation> apply(Iterable<Conversation> items, DateTime now) {
    int time(Conversation item) => item.lastMessageAt?.millisecondsSinceEpoch ?? 0;
    int newestFirst(Conversation a, Conversation b) => time(b).compareTo(time(a));
    int wait(Conversation item) => item.waitedFor(now)?.inMilliseconds ?? -1;
    return items.toList()
      ..sort((a, b) {
        final first = switch (this) {
          newest => 0,
          waiting => wait(b).compareTo(wait(a)),
          oldest => time(a).compareTo(time(b)),
          priority => b.priority(now).index.compareTo(a.priority(now).index),
        };
        return first != 0 ? first : newestFirst(a, b);
      });
  }
}

/// Arabic spellings that people type interchangeably count as the same letter.
String searchable(String text) => text
    .toLowerCase()
    .replaceAll(RegExp('[أإآ]'), 'ا')
    .replaceAll('ة', 'ه')
    .replaceAll('ى', 'ي')
    .replaceAll(RegExp('[\u064B-\u0652]'), '');

bool matchesSearch(Conversation item, String query) {
  final wanted = searchable(query.trim());
  return wanted.isEmpty || searchable(item.customer).contains(wanted) || item.phone.contains(wanted) || searchable(item.lastMessage).contains(wanted) ||
      searchable(item.assignee).contains(wanted) ||
      item.tags.any((tag) => searchable(tag).contains(wanted));
}

class QuickReply {
  QuickReply.fromJson(Map<String, dynamic> json)
      : id = json['id'] as String,
        shortcut = json['shortcut'] as String? ?? '',
        text = json['text'] as String? ?? '';

  final String id;
  final String shortcut;
  final String text;
}

final _slash = RegExp(r'(?:^|\s)(/\S*)$');

/// The replies for a message that ends in "/" and the start of a shortcut or a word of the reply.
List<QuickReply> matchingReplies(List<QuickReply> replies, String message) {
  final typed = _slash.firstMatch(message)?.group(1)?.toLowerCase();
  if (typed == null) return const [];
  return replies.where((reply) => reply.shortcut.toLowerCase().startsWith(typed) || reply.text.toLowerCase().contains(typed.substring(1))).take(6).toList();
}

/// The message with the reply in place of what was typed after the "/".
String withReply(String message, QuickReply reply) => message.replaceFirstMapped(_slash, (match) => '${match[0]!.startsWith('/') ? '' : match[0]![0]}${reply.text}');
