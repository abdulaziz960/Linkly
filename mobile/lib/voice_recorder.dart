import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';

import 'api.dart';
import 'theme.dart';

/// Tests put their own here: there is no microphone where they run.
@visibleForTesting
AudioRecorder Function() newRecorder = AudioRecorder.new;

/// Records a voice message in a sheet and hands it to [send]. It stays open when sending fails, so the recording is not lost.
class VoiceSheet extends StatefulWidget {
  const VoiceSheet({super.key, required this.customer, required this.send});

  final String customer;
  final Future<void> Function(Uint8List bytes) send;

  @override
  State<VoiceSheet> createState() => _VoiceSheetState();
}

class _VoiceSheetState extends State<VoiceSheet> {
  final _recorder = newRecorder();
  final _time = Stopwatch();
  Timer? _tick;
  Uint8List? _bytes;
  String? _path;
  String? _error;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void dispose() {
    _tick?.cancel();
    _forget();
    super.dispose();
  }

  Future<void> _forget() async {
    await _recorder.dispose();
    final path = _path;
    if (path != null) File(path).delete().ignore();
  }

  Future<void> _start() async {
    try {
      if (!await _recorder.hasPermission()) return _fail('اسمح لتطبيق Linkly باستخدام الميكروفون من إعدادات الجوال، ثم حاول مرة أخرى.');
      if (!mounted) return;
      final path = '${(await getTemporaryDirectory()).path}/voice-${DateTime.now().millisecondsSinceEpoch}.m4a';
      if (!mounted) return;
      _path = path;
      await _recorder.start(const RecordConfig(bitRate: 64000, numChannels: 1), path: path);
      if (!mounted) return;
      _time.start();
      _tick = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
      setState(() {});
    } catch (_) {
      _fail('تعذر تشغيل الميكروفون. أغلق أي تطبيق يستخدمه وحاول مرة أخرى.');
    }
  }

  void _fail(String text) {
    if (mounted) setState(() => (_error = text, _sending = false));
  }

  Future<void> _send() async {
    if (_sending) return;
    setState(() => (_sending = true, _error = null));
    _time.stop();
    _tick?.cancel();
    try {
      if (_bytes == null) {
        final path = await _recorder.stop();
        if (path == null) return _fail('لم يُحفظ التسجيل. ألغه وسجّل مرة أخرى.');
        _bytes = await File(path).readAsBytes();
      }
      if (_bytes!.length > 16 * 1024 * 1024) return _fail('التسجيل أطول من الحد المسموح (16 ميجابايت).');
      await widget.send(_bytes!);
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      _fail(error.message);
    } catch (_) {
      _fail('تعذر تجهيز التسجيل الصوتي.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final seconds = _time.elapsed.inSeconds;
    return PopScope(
      canPop: !_sending,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
          child: Column(mainAxisSize: MainAxisSize.min, spacing: 16, children: [
            Text(_time.isRunning ? 'يسجّل الآن رسالة إلى ${widget.customer}' : 'رسالة صوتية إلى ${widget.customer}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            Row(mainAxisAlignment: MainAxisAlignment.center, spacing: 10, children: [
              Icon(Icons.mic, color: _time.isRunning ? Brand.danger : Brand.muted),
              Text('${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.bold, fontFeatures: [FontFeature.tabularFigures()])),
            ]),
            if (_error != null) Semantics(liveRegion: true, child: Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Brand.danger))),
            Row(spacing: 12, children: [
              Expanded(child: OutlinedButton(onPressed: _sending ? null : () => Navigator.pop(context, false), child: const Text('إلغاء'))),
              Expanded(child: FilledButton(onPressed: _sending || (!_time.isRunning && _bytes == null) ? null : _send, child: Text(_sending ? 'جارٍ الإرسال' : _bytes == null ? 'إرسال' : 'إعادة الإرسال'))),
            ]),
          ]),
        ),
      ),
    );
  }
}
