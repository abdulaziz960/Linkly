import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'leads_screen.dart' show loadStages, stageName, stagePill;
import 'records.dart';
import 'theme.dart';

/// The stages every company has (BUILT_IN_STAGES in lib/pipeline-stages.ts); only the ones it added can be deleted.
const _builtIn = {'جديد', 'مهتم', 'مؤهل', 'عرض سعر', 'تم الحجز', 'فاز', 'خسر'};
const _path = '/api/pipeline/stages';

/// Adding, deleting and ordering the stages of the leads. For the owner only.
class StagesPage extends StatefulWidget {
  const StagesPage({super.key, required this.inbox});

  final InboxStore inbox;

  @override
  State<StagesPage> createState() => _StagesPageState();
}

class _StagesPageState extends State<StagesPage> with PageWork {
  List<String> _stages = const [];

  @override
  Future<void> fetch() async => _stages = await loadStages(widget.inbox.api);

  Future<void> _move(int from, int to) async {
    if (busy || from == to) return;
    final before = _stages;
    // Shown at once; put back if it could not be saved.
    setState(() {
      busy = true;
      _stages = [...before]..removeAt(from)..insert(to, before[from]);
    });
    try {
      final saved = await widget.inbox.api.data('PUT', _path, {'order': _stages}) as Map;
      _stages = listOf(saved['stages']);
    } on ApiException catch (error) {
      _stages = before;
      if (mounted) showMessage(context, error.message);
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> _add() async {
    final saved = await openForm(
      context,
      widget.inbox.api,
      'إضافة مرحلة',
      const [RecordField('name', 'اسم المرحلة', required: true, hint: 'مثل: حضر الاجتماع، دفع العربون')],
      (body) async {
        await widget.inbox.api.data('POST', _path, body);
        return 'أُضيفت المرحلة';
      },
    );
    if (saved && mounted) await load();
  }

  Future<void> _delete(String stage) => act(() async {
        final answer = await widget.inbox.api.data('DELETE', _path, {'name': stage}) as Map;
        final moved = answer['moved'] as num? ?? 0;
        return moved > 0 ? 'حُذفت المرحلة، ونُقل $moved عميل إلى «جديد»' : 'حُذفت المرحلة';
      }, ask: 'حذف مرحلة «$stage»؟ ينتقل عملاؤها إلى «جديد».', button: 'حذف');

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('إدارة المراحل')),
        floatingActionButton: loaded ? FloatingActionButton.extended(heroTag: null, onPressed: _add, icon: const Icon(Icons.add, size: 20), label: const Text('إضافة مرحلة')) : null,
        body: SafeArea(
          top: false,
          child: !loaded || problem != null
              ? ListView(padding: const EdgeInsets.all(14), children: bodyOr(() => const []))
              : ReorderableListView.builder(
                  padding: const EdgeInsets.fromLTRB(14, 14, 14, 88),
                  buildDefaultDragHandles: false,
                  header: const Padding(
                    padding: EdgeInsets.only(bottom: 10),
                    child: Text('أضف مراحل خاصة بعملك، واسحب المرحلة من مقبضها لتغيير ترتيبها. يظهر الترتيب لكل الفريق.', style: TextStyle(fontSize: 14, height: 1.6, color: Brand.muted)),
                  ),
                  itemCount: _stages.length,
                  onReorderItem: _move,
                  itemBuilder: (context, index) {
                    final stage = _stages[index];
                    return Panel(
                      key: ValueKey(stage),
                      child: Row(children: [
                        ReorderableDragStartListener(
                          index: index,
                          enabled: !busy,
                          child: Padding(padding: const EdgeInsets.all(12), child: Icon(Icons.drag_indicator, color: Brand.muted, semanticLabel: 'اسحب لتغيير ترتيب ${stageName(stage, widget.inbox.user)}')),
                        ),
                        Expanded(child: Align(alignment: AlignmentDirectional.centerStart, child: stagePill(stage, widget.inbox.user, size: 15))),
                        if (_builtIn.contains(stage))
                          const Text('أساسية', style: TextStyle(fontSize: 13, color: Brand.muted))
                        else
                          IconButton(tooltip: 'حذف $stage', color: Brand.dangerText, icon: const Icon(Icons.delete_outline), onPressed: busy ? null : () => _delete(stage)),
                      ]),
                    );
                  },
                ),
        ),
      );
}
