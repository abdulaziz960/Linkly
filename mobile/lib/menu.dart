import 'package:material_ui/material_ui.dart';

import 'account_screen.dart';
import 'channels_screen.dart';
import 'inbox_screen.dart';
import 'inbox_store.dart';
import 'integrations_screen.dart';
import 'leads_screen.dart';
import 'models.dart';
import 'records.dart';
import 'reports_screen.dart';
import 'sections.dart';
import 'settings_screens.dart';
import 'theme.dart';

/// A page of the dashboard. [view] is the server's name for it, which the permissions use.
class AppSection {
  const AppSection(this.view, this.label, this.icon, {this.about = '', this.inside = false});

  final String view;
  final String label;
  final IconData icon;
  final String about;

  /// Opened from another section, so it goes back to it instead of showing the menu.
  final bool inside;
}

const _inbox = AppSection('inbox', 'المحادثات', Icons.chat_outlined);

/// The dashboard's own groups and order (app/dashboard/components/DashboardSidebar.tsx).
const sectionGroups = <(String, List<AppSection>)>[
  ('العمل اليومي', [
    _inbox,
    AppSection('quickReplies', 'الردود السريعة', Icons.bolt_outlined, about: 'احفظ ردودك الجاهزة واكتب / داخل المحادثة لاستخدامها فورًا.'),
    AppSection('contacts', 'العملاء', Icons.person_outline),
    AppSection('tags', 'الوسوم', Icons.sell_outlined, about: 'صنّف المحادثات حسب حالتها مثل شحن أو شكوى أو متابعة.'),
    AppSection('pipeline', 'العملاء المحتملون', Icons.view_kanban_outlined),
    AppSection('catalog', 'الكتالوج', Icons.inventory_2_outlined),
    AppSection('branches', 'الفروع', Icons.place_outlined),
  ]),
  ('التسويق', [
    AppSection('campaigns', 'الحملات', Icons.campaign_outlined),
    AppSection('segments', 'تقسيم العملاء', Icons.donut_small_outlined, about: 'مجموعات من عملائك حسب الوسوم أو مدة عدم التفاعل، تُستخدم جمهورًا للحملات.'),
    AppSection('emailPromotions', 'العروض البريدية', Icons.mail_outline),
    AppSection('adLinks', 'روابط الإعلانات', Icons.link, about: 'رابط واتساب لكل إعلان، ليظهر مصدر العميل فوق محادثته.'),
    AppSection('templates', 'القوالب', Icons.article_outlined),
  ]),
  ('الأتمتة والذكاء', [
    AppSection('bot', 'الرد الآلي', Icons.smart_toy_outlined),
    AppSection('automations', 'الأتمتة', Icons.auto_mode_outlined),
    AppSection('ai', 'إعدادات مساعد AI', Icons.psychology_outlined, about: 'اقتراح الردود والتصحيح والترجمة والتلخيص، والرد على عملائك.'),
    AppSection('knowledgeBase', 'قاعدة المعرفة', Icons.menu_book_outlined, about: 'المعلومات التي يجيب منها مساعد الذكاء الاصطناعي.'),
  ]),
  ('الإدارة', [
    AppSection('reports', 'التقارير', Icons.bar_chart),
    AppSection('analytics', 'تحليلات المحادثات', Icons.auto_awesome_outlined, about: 'مواضيع محادثات عملائك ورضاهم كما لخصها الذكاء الاصطناعي.'),
    AppSection('operations', 'مركز العمليات', Icons.monitor_heart_outlined, about: 'ما يحدث الآن: من ينتظر الرد ومنذ متى.'),
    AppSection('settings', 'القنوات', Icons.hub_outlined, about: 'القنوات التي يراسلك منها عملاؤك.'),
    AppSection('integrations', 'التكاملات', Icons.extension_outlined, about: 'منصات الإعلانات والمتاجر المربوطة بمحادثاتك.'),
    AppSection('developers', 'المطورون', Icons.code, about: 'مفاتيح API وWebhook وربط نظام CRM.'),
    AppSection('employees', 'الموظفين والصلاحيات', Icons.badge_outlined),
    AppSection('teams', 'الفرق', Icons.groups_outlined),
    AppSection('workHours', 'ساعات العمل', Icons.schedule),
    AppSection('branding', 'العلامة التجارية', Icons.palette_outlined, about: 'خصّص الاسم والشعار واللون اللي يظهر لفريقك ولعملائك بدل Linkly.'),
  ]),
];

/// The sections this person may open: their role and permissions, within the workspace's package.
List<(String, List<AppSection>)> sectionsFor(User user) => [
      for (final (label, sections) in sectionGroups)
        if (sections.any((section) => user.views.contains(section.view))) (label, [for (final section in sections) if (user.views.contains(section.view)) section]),
    ];

Widget pageFor(AppSection section, InboxStore inbox) => switch (section.view) {
      'pipeline' => LeadsPage(section: section, inbox: inbox),
      'reports' => ReportsPage(section: section, inbox: inbox),
      'operations' => OperationsPage(section: section, inbox: inbox),
      'analytics' => AnalyticsPage(section: section, inbox: inbox),
      'bot' => BotPage(section: section, inbox: inbox),
      'catalog' => CatalogPage(section: section, inbox: inbox),
      'branding' => BrandingPage(section: section, inbox: inbox),
      'ai' => AiPage(section: section, inbox: inbox),
      'developers' => DevelopersPage(section: section, inbox: inbox),
      'settings' => ChannelsPage(section: section, inbox: inbox),
      'integrations' => IntegrationsPage(section: section, inbox: inbox),
      _ => RecordPage(section: section, spec: recordSpecs[section.view]!, inbox: inbox),
    };

/// The conversations, or for someone who may not open them the first section they may.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  Widget build(BuildContext context) {
    final allowed = sectionsFor(inbox.user);
    if (allowed.isEmpty || inbox.user.views.contains('inbox')) return InboxScreen(inbox: inbox);
    return pageFor(allowed.first.$2.first, inbox);
  }
}

/// Signing out, from any page.
class LogoutScope extends InheritedWidget {
  const LogoutScope({super.key, required this.onLogout, required super.child});

  final Future<void> Function() onLogout;

  @override
  bool updateShouldNotify(LogoutScope old) => onLogout != old.onLogout;
}

class SectionsDrawer extends StatelessWidget {
  const SectionsDrawer({super.key, required this.inbox, required this.current});

  final InboxStore inbox;
  final String current;

  void _open(BuildContext context, AppSection section) {
    final navigator = Navigator.of(context)..pop();
    if (section.view == current) return;
    final home = inbox.user.views.contains('inbox') ? 'inbox' : sectionsFor(inbox.user).first.$2.first.view;
    if (section.view == home) return navigator.popUntil((route) => route.isFirst);
    navigator.pushAndRemoveUntil(_sectionRoute(pageFor(section, inbox)), (route) => route.isFirst);
  }

  /// Sections are side by side, not one inside the other: the new one fades in over the closing menu, without sliding.
  static Route<void> _sectionRoute(Widget page) => PageRouteBuilder<void>(
        transitionDuration: const Duration(milliseconds: 200),
        reverseTransitionDuration: const Duration(milliseconds: 150),
        pageBuilder: (_, _, _) => page,
        transitionsBuilder: (_, animation, _, child) => FadeTransition(opacity: animation.drive(CurveTween(curve: Curves.ease)), child: child),
      );

  @override
  Widget build(BuildContext context) {
    // It is built only while open. Android is not told that an open menu takes "back", so on the first
    // page it would close the app; this tells it.
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Scaffold.of(context).closeDrawer();
      },
      child: Drawer(
        backgroundColor: Colors.white,
        child: SafeArea(
          child: ListView(padding: const EdgeInsets.symmetric(vertical: 12), children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Row(spacing: 12, children: [
                ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.asset('assets/icon.png', width: 44, height: 44, semanticLabel: 'Linkly')),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(inbox.user.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                    Text(inbox.user.role, style: const TextStyle(fontSize: 13, color: Brand.muted)),
                  ]),
                ),
              ]),
            ),
            for (final (label, sections) in sectionsFor(inbox.user)) ...[
              Padding(padding: const EdgeInsets.fromLTRB(20, 14, 20, 4), child: Semantics(header: true, child: Text(label, style: const TextStyle(fontSize: 13, color: Brand.muted)))),
              for (final section in sections)
                ListTile(
                  minTileHeight: 48,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                  leading: Icon(section.icon, size: 22),
                  title: Text(section.label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                  selected: section.view == current,
                  selectedColor: Brand.actionText,
                  selectedTileColor: Brand.soft,
                  onTap: () => _open(context, section),
                ),
            ],
            const Divider(height: 24),
            ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 20),
              leading: const Icon(Icons.account_circle_outlined, size: 22),
              title: const Text('حسابي والدعم', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
              onTap: () => (Navigator.of(context)..pop()).push(MaterialPageRoute<void>(builder: (_) => AccountPage(inbox: inbox))),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Opens a conversation from any page.
void openConversation(InboxStore inbox, String id) => inbox.openRequest.value = id;
