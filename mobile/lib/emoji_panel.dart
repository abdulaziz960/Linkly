import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// The same groups as the dashboard's picker (app/dashboard/views/InboxView.tsx). The first holds the ones used last.
const _groups = [
  ('المستخدمة مؤخرًا', Icons.schedule, '👍 😀 😂 ❤️ 🙏 🎉 😊 🔥 👏 ✨ ✅ 😍'),
  ('الوجوه والأشخاص', Icons.emoji_emotions_outlined, '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😍 🥰 😘 😋 😎 🤩 🥳 😢 😭 😤 😡 🤔 🙄 😴 🤗 🤭 🤫 🤝 👍 👎 👏 🙌 🙏 💪 👌'),
  ('الحيوانات والطبيعة', Icons.pets, '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦋 🌸 🌹 🌿 🌴 🌞'),
  ('الطعام والشراب', Icons.fastfood_outlined, '🍏 🍎 🍋 🍉 🍇 🍓 🥭 🍔 🍟 🍕 🌭 🍗 🍣 🍩 🍪 🎂 🍫 ☕ 🧃 🥤 🍽️ 🥄 🥳 🎁'),
  ('السفر والأماكن', Icons.directions_car_outlined, '🚗 🚕 🚌 🚚 🚑 ✈️ 🚀 🚢 🏠 🏢 🏨 🏖️ 🏝️ 🗺️ ⏰ 📍 🧭 🌍'),
  ('الأدوات والأشياء', Icons.lightbulb_outline, '📱 💻 ⌚ 📞 💬 📧 📌 📎 📁 📝 📊 📈 💳 🧾 💰 💡 🔑 🔔 🎯 ✅ ⭐ ❤️ 🔥 ✨'),
  ('الرموز', Icons.flag_outlined, '✅ ❌ ⚠️ ❗ ❓ 💯 🔴 🟠 🟢 🔵 ⬆️ ⬇️ ↗️ ✔️ ➕ ➖ 🔒 ♻️'),
];

// shortcut: the last used ones are forgotten when the app closes, keep them on the device if employees ask for it.
List<String> _recent = _groups.first.$3.split(' ');

/// Takes the keyboard's place under the message field.
class EmojiPanel extends StatefulWidget {
  const EmojiPanel({super.key, required this.onPick});

  final void Function(String emoji) onPick;

  @override
  State<EmojiPanel> createState() => _EmojiPanelState();
}

class _EmojiPanelState extends State<EmojiPanel> {
  int _group = 1;

  void _pick(String emoji) {
    // Not redrawn: under the finger the "last used" group would change places.
    _recent = [emoji, ..._recent.where((other) => other != emoji)].take(24).toList();
    widget.onPick(emoji);
  }

  @override
  Widget build(BuildContext context) {
    final emojis = _group == 0 ? _recent : _groups[_group].$3.split(' ');
    return SizedBox(
      height: 250,
      child: Column(children: [
        Row(children: [
          for (final (index, (name, icon, _)) in _groups.indexed)
            Expanded(
              child: IconButton(
                tooltip: name,
                isSelected: index == _group,
                constraints: const BoxConstraints(minHeight: 48),
                padding: EdgeInsets.zero,
                icon: Icon(icon, size: 22, color: index == _group ? Brand.send : Brand.chatMeta),
                onPressed: () => setState(() => _group = index),
              ),
            ),
        ]),
        Expanded(
          child: GridView.extent(
            key: ValueKey(_group),
            maxCrossAxisExtent: 52,
            children: [
              for (final emoji in emojis)
                InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => _pick(emoji),
                  child: Center(child: Text(emoji, textScaler: TextScaler.noScaling, style: const TextStyle(fontSize: 28, height: 1.2))),
                ),
            ],
          ),
        ),
      ]),
    );
  }
}
