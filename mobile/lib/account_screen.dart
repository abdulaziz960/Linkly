import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'menu.dart' show LogoutScope;
import 'records.dart';
import 'support_screen.dart';
import 'theme.dart';

const employeeStates = {'متصل': 'متصل', 'مشغول': 'مشغول', 'غير متصل': 'غير متصل'};

/// The person's own account: the dashboard's profile panel.
class AccountPage extends StatefulWidget {
  const AccountPage({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  State<AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<AccountPage> with PageWork {
  List<Record> _companies = const [];
  bool _twoFactor = false;

  /// This person among the employees; null when they may not read the list, and then the server does not let them change their status.
  Record? _me;

  Api get _api => widget.inbox.api;

  @override
  Future<void> fetch() async {
    final user = widget.inbox.user;
    final answers = await Future.wait<dynamic>([
      _api.raw('GET', '/api/account/two-factor'),
      _api.data('GET', '/api/auth/my-workspaces'),
      if (user.views.contains('employees')) _api.data('GET', '/api/employees'),
    ]);
    _twoFactor = (answers[0] as Map)['enabled'] == true;
    _companies = (answers[1] as List).cast<Record>();
    if (answers.length > 2) _me = (answers[2] as List).cast<Record>().where((row) => textOf(row['email']).toLowerCase() == user.email.toLowerCase()).firstOrNull;
  }

  Future<void> _password() => openForm(
        context,
        _api,
        'تغيير كلمة السر',
        const [
          RecordField('current', 'كلمة السر الحالية', kind: FieldKind.secret, required: true),
          RecordField('next', 'كلمة السر الجديدة', kind: FieldKind.secret, required: true, hint: 'فيها حرف ورقم على الأقل'),
          RecordField('again', 'كلمة السر الجديدة مرة أخرى', kind: FieldKind.secret, required: true),
        ],
        (body) async {
          if (body['next'] != body['again']) throw FormRefusal('كلمتا السر الجديدتان غير متطابقتين.');
          await _api.changePassword(textOf(body['current']), textOf(body['next']));
          return 'تغيّرت كلمة السر، وخرج حسابك من الأجهزة الأخرى';
        },
        about: 'بعد التغيير يخرج حسابك من كل الأجهزة الأخرى، ويبقى دخولك هنا.',
      );

  Future<void> _status() async {
    final me = _me!;
    final picked = await pickOne(context, 'حالتي', employeeStates, textOf(me['status']));
    if (picked == null || picked == me['status']) return;
    await act(() async {
      await _api.data('PATCH', '/api/employees/${me['id']}', {for (final key in ['name', 'email', 'role', 'permissions']) key: me[key], 'status': picked});
      return null;
    }, done: 'تغيّرت حالتك');
  }

  Future<void> _switchCompany() async {
    final active = _companies.where((row) => row['active'] == true).firstOrNull;
    final picked = await pickOne(context, 'اختر الشركة', {for (final row in _companies) textOf(row['tenantId']): textOf(row['companyName'])}, textOf(active?['tenantId']));
    if (picked == null || picked == active?['tenantId'] || !mounted) return;
    await act(() async {
      await _api.data('POST', '/api/auth/switch-workspace', {'tenantId': picked});
      _api.onWorkspaceChanged?.call();
      return null;
    });
  }

  Future<void> _deleteAccount() => openForm(
        context,
        _api,
        'حذف الحساب نهائيًا',
        const [RecordField('confirmCompanyName', 'اسم الشركة بالضبط', required: true)],
        (body) async {
          if (!await confirm(context, 'حذف الحساب وكل بيانات الشركة الآن؟ لا يمكن التراجع عن هذا.', 'حذف نهائيًا')) throw FormRefusal('لم يُحذف شيء.');
          await _api.raw('POST', '/api/account/delete', body);
          _api.onExpired?.call();
          return 'حُذف الحساب';
        },
        about: 'يمسح كل بيانات الشركة: المحادثات والعملاء والحملات والموظفين وسجل الفواتير. لا يمكن التراجع عنه. للتأكيد اكتب اسم الشركة: ${textOf(_companies.where((row) => row['active'] == true).firstOrNull?['companyName'])}',
      );

  Future<void> _logout() async {
    if (await confirm(context, 'تسجيل الخروج؟ ينتهي دخولك في التطبيق وفي المتصفح، وتتوقف الإشعارات على هذا الجهاز.', 'تسجيل الخروج') && mounted) await context.getInheritedWidgetOfExactType<LogoutScope>()?.onLogout();
  }

  @override
  Widget build(BuildContext context) {
    final user = widget.inbox.user;
    return DetailFrame(title: 'حسابي', onRefresh: load, children: [
      InfoPanel(user.name, about: user.email, pills: [plainPill(user.role)]),
      ...bodyOr(() => [
            if (_me != null) InfoPanel('حالتي', pills: [_me!['status'] == 'متصل' ? goodPill('متصل') : plainPill(textOf(_me!['status']))], onTap: busy ? null : _status),
            if (_companies.length > 1) InfoPanel('تبديل الشركة', about: textOf(_companies.where((row) => row['active'] == true).firstOrNull?['companyName']), onTap: busy ? null : _switchCompany),
            InfoPanel('تغيير كلمة السر', onTap: _password),
            Panel(
              child: SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('التحقق بخطوتين', style: TextStyle(fontWeight: FontWeight.bold)),
                subtitle: const Text('رمز يصلك بالبريد عند كل دخول جديد'),
                value: _twoFactor,
                onChanged: busy
                    ? null
                    : (on) => act(() async {
                          await _api.raw('PATCH', '/api/account/two-factor', {'enabled': on});
                          return null;
                        }, done: on ? 'فُعّل التحقق بخطوتين' : 'توقف التحقق بخطوتين', ask: on ? null : 'إيقاف التحقق بخطوتين؟ تكفي كلمة السر وحدها للدخول إلى حسابك.', button: 'إيقاف'),
              ),
            ),
          ]),
      InfoPanel('الدعم الفني', about: 'افتح تذكرة وتابع ردود فريق لنكلي', onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TicketsPage(api: _api)))),
      InfoPanel('سياسة الخصوصية', onTap: () => launchUrl(Uri.parse('$apiBase/privacy'), mode: LaunchMode.externalApplication)),
      Panel(onTap: _logout, child: const Row(spacing: 10, children: [Icon(Icons.logout, size: 20), Text('تسجيل الخروج', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))])),
      if (user.isOwner && loaded)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton(style: TextButton.styleFrom(foregroundColor: Brand.dangerText), onPressed: _deleteAccount, child: const Text('حذف الحساب نهائيًا')),
        ),
    ]);
  }
}
