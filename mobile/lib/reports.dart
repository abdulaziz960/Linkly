import 'models.dart';

/// The dashboard's figures (app/dashboard/views/ReportsView.tsx and lib/operations-metrics.ts), from the same conversations.
const slaMinutes = 15;
const _longestWait = Duration(days: 30);

double? average(Iterable<double?> values) {
  final valid = values.nonNulls.toList();
  return valid.isEmpty ? null : valid.reduce((a, b) => a + b) / valid.length;
}

int? percent(int part, int total) => total == 0 ? null : (part / total * 100).round();

String durationText(double? minutes) {
  if (minutes == null) return 'غير متاح';
  if (minutes < 1) return 'أقل من دقيقة';
  final total = minutes.round();
  if (total < 60) return '$total د';
  return '${total ~/ 60} س${total % 60 == 0 ? '' : ' ${total % 60} د'}';
}

/// A conversation with only the messages of the period.
class Active {
  Active(this.item, this.messages);

  final Conversation item;
  final List<Message> messages;

  double? get firstReply {
    final asked = messages.where((message) => message.direction == 'in' && message.createdAt != null).firstOrNull?.createdAt;
    if (asked == null) return null;
    final answered = messages.where((message) => message.isOut && (message.createdAt?.isAfter(asked) ?? false)).firstOrNull?.createdAt;
    return answered == null ? null : answered.difference(asked).inMilliseconds / 60000;
  }

  double? get resolution {
    final times = messages.map((message) => message.createdAt).nonNulls.toList()..sort();
    return !item.isClosed || times.length < 2 ? null : times.last.difference(times.first).inMilliseconds / 60000;
  }
}

DateTime periodStart(int days, DateTime now) => DateTime(now.year, now.month, now.day - days + 1);

/// A conversation's messages with the older ones of the period before those the inbox brought.
Iterable<Message> _all(Conversation item, List<Message> older) {
  final first = item.messages.firstOrNull?.createdAt;
  return first == null ? item.messages : older.where((message) => message.createdAt!.isBefore(first)).followedBy(item.messages);
}

/// The last [days] days, today included; [now] is a parameter for the tests.
List<Active> activeIn(List<Conversation> items, int days, DateTime now, [Map<String, List<Message>> older = const {}]) {
  final from = periodStart(days, now);
  final to = DateTime(now.year, now.month, now.day + 1);
  return [
    for (final item in items)
      if (_all(item, older[item.id] ?? const []).where((message) => message.createdAt != null && !message.createdAt!.isBefore(from) && message.createdAt!.isBefore(to)).toList() case final messages when messages.isNotEmpty)
        Active(item, messages),
  ];
}

class Report {
  Report(this.rows)
      : firstReply = average(rows.map((row) => row.firstReply)),
        resolution = average(rows.map((row) => row.resolution));

  final List<Active> rows;
  final double? firstReply;
  final double? resolution;

  int _count(bool Function(Active row) test) => rows.where(test).length;

  int get total => rows.length;
  int get incoming => _count((row) => row.messages.any((message) => message.direction == 'in'));
  int get closed => _count((row) => row.item.isClosed);
  int get open => total - closed;
  int get unassigned => _count((row) => row.item.status == 'unassigned' || row.item.assignee == unassignedName);
  int get replied => _count((row) => row.messages.any((message) => message.isOut));
  int get unanswered => _count((row) => row.messages.last.direction == 'in');
  int get answered => _count((row) => row.firstReply != null);
  int get late => _count((row) => (row.firstReply ?? 0) > slaMinutes);
  int? get withinSla => percent(answered - late, answered);

  Report where(bool Function(Active row) test) => Report(rows.where(test).toList());
  Report of(String employee) => where((row) => row.item.assignee == employee);

  /// The average rating the customers gave this employee, with how many gave one.
  (double, int)? rating(String employee) {
    final given = [for (final row in rows) if (row.item.ratingEmployee == employee && row.item.rating > 0) row.item.rating];
    return given.isEmpty ? null : ((given.reduce((a, b) => a + b) / given.length * 10).round() / 10, given.length);
  }
}

/// Who waits for an answer now, longest first. A wait of over a month is an abandoned conversation, not a customer waiting.
List<(Conversation, Duration)> waitingNow(List<Conversation> items, DateTime now) => [
      for (final item in items)
        if (item.waitedFor(now) case final wait? when wait <= _longestWait) (item, wait),
    ]..sort((a, b) => b.$2.compareTo(a.$2));

int messagesToday(List<Conversation> items, DateTime now) {
  final start = DateTime(now.year, now.month, now.day);
  return items.fold(0, (sum, item) => sum + item.messages.where((message) => !message.isNote && message.createdAt != null && !message.createdAt!.isBefore(start) && !message.createdAt!.isAfter(now)).length);
}
