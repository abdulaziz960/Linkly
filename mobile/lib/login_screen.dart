import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'models.dart';
import 'theme.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onSignedIn});

  final Api api;
  final void Function(User user) onSignedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  bool _hidden = true;
  bool _busy = false;
  String? _error;

  /// Set once the password was right and the account asks for a code.
  String? _pendingToken;

  /// Asking for a new password: only the email is needed, then the server's answer is shown.
  bool _forgot = false;
  String? _sent;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on ApiException catch (error) {
      _error = error.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  void _toLogin() => setState(() {
        _pendingToken = null;
        _forgot = false;
        _sent = null;
        _error = null;
        _code.clear();
      });

  Future<void> _sendLink() => _run(() async {
        if (_email.text.trim().isEmpty) throw ApiException('اكتب البريد الإلكتروني.');
        _sent = await widget.api.forgotPassword(_email.text.trim());
      });

  Future<void> _submit() => _run(() async {
        final token = _pendingToken;
        if (token == null && (_email.text.trim().isEmpty || _password.text.isEmpty)) throw ApiException('اكتب البريد الإلكتروني وكلمة السر.');
        if (token != null && _code.text.trim().isEmpty) throw ApiException('اكتب رمز التحقق.');
        final result = token == null ? await widget.api.login(_email.text.trim(), _password.text) : await widget.api.verifyCode(token, _code.text.trim());
        switch (result) {
          case LoggedIn(:final user):
            TextInput.finishAutofillContext();
            widget.onSignedIn(user);
          case NeedsCode(:final pendingToken):
            _pendingToken = pendingToken;
        }
      });

  Future<void> _resend() => _run(() async {
        await widget.api.resendCode(_pendingToken!);
        if (mounted) showMessage(context, 'أرسلنا رمزًا جديدًا إلى بريدك.');
      });

  @override
  Widget build(BuildContext context) {
    final askingCode = _pendingToken != null;
    final onDark = TextButton.styleFrom(foregroundColor: Colors.white);
    return PopScope(
      canPop: !askingCode && !_forgot,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && !_busy) _toLogin();
      },
      child: AnnotatedRegion(
        value: SystemUiOverlayStyle.light,
        child: Scaffold(
          backgroundColor: Brand.dark,
          // Labels stay inside the white field: on its edge they would fall on the dark background.
          body: Theme(
            data: Theme.of(context).copyWith(
              inputDecorationTheme: InputDecorationTheme(
                filled: true,
                fillColor: Colors.white,
                labelStyle: const TextStyle(color: Brand.muted),
                border: UnderlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                focusedBorder: UnderlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.focusOnDark, width: 4)),
              ),
            ),
            child: SafeArea(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 420),
                    child: AutofillGroup(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 16, children: [
                        // The picture's own background is Brand.dark, so only the mark shows; it runs off the screen's edge.
                        SizedBox(
                          height: 210,
                          child: OverflowBox(
                            maxWidth: 430,
                            maxHeight: 430,
                            child: Transform.translate(offset: const Offset(-96, -10), child: Image.asset('assets/icon.png', semanticLabel: 'Linkly')),
                          ),
                        ),
                        Text(askingCode ? 'رمز التحقق' : _forgot ? 'نسيت كلمة السر' : 'ادخل إلى Linkly', style: const TextStyle(color: Colors.white, fontSize: 32, height: 1.3, fontWeight: FontWeight.bold)),
                        if (askingCode) ...[
                          const Text('أرسلنا رمزًا إلى بريدك الإلكتروني.', style: TextStyle(color: Color(0xFFB9D3CF), fontSize: 16)),
                          TextField(
                            controller: _code,
                            autofocus: true,
                            style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
                            keyboardType: TextInputType.number,
                            textDirection: TextDirection.ltr,
                            textAlign: TextAlign.center,
                            autofillHints: const [AutofillHints.oneTimeCode],
                            decoration: const InputDecoration(labelText: 'الرمز'),
                            onSubmitted: (_) => _submit(),
                          ),
                        ] else if (_sent != null)
                          Semantics(liveRegion: true, child: Text(_sent!, style: const TextStyle(color: Colors.white, fontSize: 16, height: 1.6)))
                        else ...[
                          if (_forgot) const Text('اكتب بريدك، ونرسل لك رابطًا لتعيين كلمة سر جديدة.', style: TextStyle(color: Color(0xFFB9D3CF), fontSize: 16)),
                          TextField(
                            controller: _email,
                            keyboardType: TextInputType.emailAddress,
                            textDirection: TextDirection.ltr,
                            textInputAction: _forgot ? TextInputAction.send : TextInputAction.next,
                            onSubmitted: _forgot ? (_) => _sendLink() : null,
                            autocorrect: false,
                            autofillHints: const [AutofillHints.username, AutofillHints.email],
                            decoration: const InputDecoration(labelText: 'البريد الإلكتروني'),
                          ),
                          if (!_forgot) TextField(
                            controller: _password,
                            obscureText: _hidden,
                            textDirection: TextDirection.ltr,
                            autofillHints: const [AutofillHints.password],
                            decoration: InputDecoration(
                              labelText: 'كلمة السر',
                              suffixIcon: IconButton(
                                tooltip: _hidden ? 'إظهار كلمة السر' : 'إخفاء كلمة السر',
                                icon: Icon(_hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                                onPressed: () => setState(() => _hidden = !_hidden),
                              ),
                            ),
                            onSubmitted: (_) => _submit(),
                          ),
                        ],
                        if (_error != null) Semantics(liveRegion: true, child: Text(_error!, style: const TextStyle(color: Color(0xFFFFB4AB), fontSize: 16))),
                        if (_sent == null) FilledButton(
                          style: FilledButton.styleFrom(backgroundColor: Brand.main, textStyle: const TextStyle(fontFamily: 'Thmanyah Sans', fontSize: 18, fontWeight: FontWeight.bold)),
                          onPressed: _busy ? null : (_forgot ? _sendLink : _submit),
                          child: _busy ? const SizedBox.square(dimension: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(askingCode ? 'تأكيد' : _forgot ? 'إرسال الرابط' : 'دخول'),
                        ),
                        if (askingCode)
                          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                            TextButton(style: onDark, onPressed: _busy ? null : _resend, child: const Text('إرسال رمز جديد')),
                            TextButton(
                              style: onDark,
                              onPressed: _busy ? null : _toLogin,
                              child: const Text('رجوع'),
                            ),
                          ])
                        else if (_forgot)
                          TextButton(style: onDark, onPressed: _busy ? null : _toLogin, child: const Text('رجوع لتسجيل الدخول'))
                        else ...[
                          TextButton(
                            style: onDark,
                            onPressed: _busy
                                ? null
                                : () => setState(() {
                                      _forgot = true;
                                      _error = null;
                                    }),
                            child: const Text('نسيت كلمة السر؟'),
                          ),
                          TextButton(
                            style: onDark,
                            onPressed: () => launchUrl(Uri.parse('$apiBase/privacy'), mode: LaunchMode.externalApplication),
                            child: const Text('سياسة الخصوصية'),
                          ),
                        ],
                      ]),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
