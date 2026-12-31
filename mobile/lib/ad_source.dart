import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'inbox_screen.dart' show Pill;
import 'records.dart' show Panel;
import 'theme.dart';

/// Which ad opened the conversation (the dashboard's AdSourceBanner); nothing when it did not come from one.
class AdSourceCard extends StatefulWidget {
  const AdSourceCard({super.key, required this.api, required this.conversationId});

  final Api api;
  final String conversationId;

  @override
  State<AdSourceCard> createState() => _AdSourceCardState();
}

class _AdSourceCardState extends State<AdSourceCard> {
  late final _source = _load();

  Future<Map<String, dynamic>?> _load() async {
    try {
      final data = await widget.api.data('GET', '/api/conversations/${Uri.encodeComponent(widget.conversationId)}/ad-source');
      return data is Map<String, dynamic> ? data : null;
    } on ApiException {
      return null; // An extra: the customer's file is complete without it.
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: _source,
        builder: (_, state) {
          final source = state.data;
          if (source == null) return const SizedBox.shrink();
          String text(String key) => source[key] as String? ?? '';
          final platform = const {'tiktok': 'TikTok', 'snapchat': 'Snapchat', 'google': 'Google', 'meta': 'Meta'}[source['platform']] ?? 'إعلان';
          final link = Uri.tryParse(text('sourceUrl'));
          final canOpen = link != null && (link.isScheme('https') || link.isScheme('http'));
          final picture = text('thumbnailUrl');
          return Panel(
            onTap: canOpen ? () => launchUrl(link, mode: LaunchMode.externalApplication) : null,
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
              if (picture.isNotEmpty)
                ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(Api.fileUrl(picture), headers: widget.api.fileHeaders(picture), width: 72, height: 72, fit: BoxFit.cover, semanticLabel: 'صورة الإعلان', errorBuilder: (_, _, _) => const SizedBox.shrink())),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [
                  Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    Pill(platform, back: Brand.action, color: Colors.white, size: 12),
                    Text(source['fromForm'] == true ? 'جاءت من نموذج إعلان' : 'جاءت من إعلان', style: const TextStyle(fontWeight: FontWeight.bold)),
                  ]),
                  if (text('headline').isNotEmpty) Text(text('headline')),
                  if (text('adGroupName').isNotEmpty) Text('المجموعة الإعلانية: ${text('adGroupName')}', style: const TextStyle(fontSize: 13, color: Brand.muted)),
                  if (canOpen) const Text('فتح الإعلان', style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Brand.actionText)),
                ]),
              ),
            ]),
          );
        },
      );
}
