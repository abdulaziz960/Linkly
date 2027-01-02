import 'dart:convert';
import 'dart:io' show IOException;

import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'excel.dart';
import 'inbox_screen.dart' show Outlined, Pill;
import 'inbox_store.dart';
import 'menu.dart';
import 'models.dart';
import 'theme.dart';

typedef Record = Map<String, dynamic>;

String textOf(Object? value) => value == null ? '' : '$value';
List<String> listOf(Object? value) => [...?(value as List?)?.map((item) => '$item')];

/// "2026-12-28T10:00:00Z" as 2026/12/28; anything else stays as the server wrote it.
String dateOf(Object? value) {
  final at = DateTime.tryParse(textOf(value))?.toLocal();
  return at == null ? textOf(value) : '${at.year}/${at.month}/${at.day}';
}

/// The same with the time of day.
String whenOf(Object? value) {
  final at = DateTime.tryParse(textOf(value))?.toLocal();
  return at == null ? textOf(value) : '${dateOf(value)} ${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
}

/// A form's own "no": the form stays open and shows it.
class FormRefusal extends ApiException {
  FormRefusal(super.message);
}

/// A picture from the phone, small enough for the server, as the text the API takes. Null when none was chosen.
Future<String?> pickPicture({double side = 640}) async {
  final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: side, maxHeight: side, imageQuality: 85);
  if (file == null) return null;
  final bytes = await file.readAsBytes();
  final type = bytes.length > 3 && bytes[0] == 0x89 && bytes[1] == 0x50 ? 'png' : bytes.length > 3 && bytes[0] == 0x52 && bytes[1] == 0x49 ? 'webp' : 'jpeg';
  return 'data:image/$type;base64,${base64Encode(bytes)}';
}

enum FieldKind { text, phone, email, number, lines, choice, multi, toggle, time, date, dateTime, image, color, secret, heading }

/// One field of a form. What it shows and what it sends may differ from what the row holds.
class RecordField {
  const RecordField(this.key, this.label, {this.kind = FieldKind.text, this.options = const {}, this.loadOptions, this.required = false, this.initial, this.hint, this.read, this.write, this.when, this.side = 1280});

  final String key;
  final String label;
  final FieldKind kind;

  /// value: label.
  final Map<String, String> options;
  final Future<Map<String, String>> Function(Api api)? loadOptions;
  final bool required;
  final Object? initial;
  final String? hint;
  final Object? Function(Object? stored)? read;
  final Object? Function(Object? shown)? write;

  /// Shown only while the other values say so; the value is sent either way.
  final bool Function(Map<String, Object?> values)? when;

  /// The longest side of a picture, in pixels.
  final double side;
}

class RecordAction {
  const RecordAction(this.label, this.icon, this.run, {this.confirm, this.done, this.opensInbox = false});

  final String label;
  final IconData icon;
  final Future<void> Function(BuildContext context, InboxStore inbox) run;

  /// Asked before running.
  final String? confirm;
  final String? done;

  /// Hidden from someone who may not open the conversations.
  final bool opensInbox;
}

/// A page of the dashboard that is a list of things: what the server calls it, how a row looks, what can be changed.
class RecordSpec {
  const RecordSpec({
    required this.path,
    required this.title,
    this.rows,
    this.subtitle,
    this.pills,
    this.details,
    this.fields = const [],
    this.keep = const [],
    this.canAdd = true,
    this.add,
    this.edit,
    this.picture,
    this.filters = const {},
    this.export = const {},
    this.tools,
    this.addLabel = 'إضافة',
    this.canEdit,
    this.actions,
    this.empty = 'لا يوجد شيء هنا بعد',
  });

  final String path;

  /// The rows inside the server's answer, when the answer is not the list itself.
  final List<dynamic> Function(dynamic data)? rows;
  final String Function(Record row) title;
  final String Function(Record row)? subtitle;
  final List<Widget> Function(Record row, InboxStore inbox)? pills;
  final List<(String, String)> Function(Record row, InboxStore inbox)? details;
  final List<RecordField> fields;

  /// Sent back unchanged: the server fills in a default when they are missing.
  final List<String> keep;
  final bool canAdd;

  /// Replaces the plain form, for a thing that is made another way. True when something was made.
  final Future<bool> Function(BuildContext context, InboxStore inbox)? add;

  /// The same for changing one.
  final Future<bool> Function(BuildContext context, InboxStore inbox, Record row)? edit;

  /// The address of a small picture beside the row.
  final String Function(Record row)? picture;

  /// What the list can be narrowed by, and what a row has of it.
  final Map<String, List<String> Function(Record row)> filters;

  /// The columns of the Excel file; none means the list is not exported.
  final Map<String, String Function(Record row)> export;

  /// What the page offers besides its rows.
  final List<RecordAction> Function(InboxStore inbox)? tools;
  final String addLabel;
  final bool Function(Record row, User user)? canEdit;
  final List<RecordAction> Function(Record row, dynamic data)? actions;
  final String empty;
}

class RecordPage extends StatefulWidget {
  const RecordPage({super.key, required this.section, required this.spec, required this.inbox});

  final AppSection section;
  final RecordSpec spec;
  final InboxStore inbox;

  @override
  State<RecordPage> createState() => _RecordPageState();
}

class _RecordPageState extends State<RecordPage> {
  final _search = TextEditingController();
  dynamic _data;
  List<Record>? _rows;
  String? _error;
  final _busy = <String>{};
  final _chosen = <String, String>{};

  RecordSpec get _spec => widget.spec;
  Api get _api => widget.inbox.api;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await _api.data('GET', _spec.path);
      if (!mounted) return;
      setState(() {
        _data = data;
        _rows = (_spec.rows?.call(data) ?? data as List).cast<Record>();
        _error = null;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  Future<void> _edit([Record? row]) async {
    if (row == null ? _spec.add != null : _spec.edit != null) {
      // Such a form may read something first: a second tap must not open it twice.
      if (!_busy.add('form')) return;
      try {
        if (await (row == null ? _spec.add!(context, widget.inbox) : _spec.edit!(context, widget.inbox, row)) && mounted) await _load();
      } on ApiException catch (error) {
        if (mounted) showMessage(context, error.message);
      } finally {
        _busy.remove('form');
      }
      return;
    }
    final saved = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => RecordForm(fields: _spec.fields, api: _api, row: row, title: row == null ? _spec.addLabel : 'تعديل: ${_spec.title(row)}', save: (body) => _save(row, body))));
    if (saved == null || !mounted) return;
    showMessage(context, saved);
    await _load();
  }

  Future<String?> _save(Record? row, Map<String, Object?> body) async {
    final base = _spec.path.split('?').first;
    await _api.data(row == null ? 'POST' : 'PATCH', row == null ? base : '$base/${Uri.encodeComponent(textOf(row['id']))}', {
      if (row != null) for (final key in _spec.keep) key: row[key],
      ...body,
    });
    return null;
  }

  Future<void> _run(Record row, RecordAction action) async {
    if (action.confirm != null && !await confirm(context, action.confirm!, action.label)) return;
    if (!mounted) return;
    final id = _idOf(row);
    if (!_busy.add(id)) return;
    setState(() {});
    try {
      await action.run(context, widget.inbox);
      if (mounted && action.done != null) showMessage(context, action.done!);
      if (mounted) await _load();
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      _busy.remove(id);
      if (mounted) setState(() {});
    }
  }

  Future<void> _pickFilter(String name, List<Record> rows) async {
    final counts = <String, int>{};
    for (final row in rows) {
      for (final value in _spec.filters[name]!(row).toSet()) {
        counts[value] = (counts[value] ?? 0) + 1;
      }
    }
    final names = counts.keys.toList()..sort((a, b) => counts[b]!.compareTo(counts[a]!));
    final picked = await pickOne(context, name, {'': 'الكل (${rows.length})', for (final value in names) value: '$value (${counts[value]})'}, _chosen[name] ?? '');
    if (picked != null && mounted) setState(() => _chosen[name] = picked);
  }

  Future<void> _export(List<Record> rows) async {
    final columns = _spec.export;
    try {
      if (!await openExcel(widget.section.label, [columns.keys.toList(), for (final row in rows) [for (final value in columns.values) value(row)]]) && mounted) showMessage(context, 'لا يوجد في الجهاز تطبيق يفتح ملفات Excel.');
    } on IOException {
      if (mounted) showMessage(context, 'تعذر حفظ الملف في الجهاز.');
    }
  }

  static String _idOf(Record row) => textOf(row['id'] ?? row['code'] ?? row['name']);

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    final tools = _spec.tools?.call(widget.inbox) ?? const <RecordAction>[];
    final query = searchable(_search.text.trim());
    final shown = rows?.where((row) => _chosen.entries.every((entry) => entry.value.isEmpty || _spec.filters[entry.key]!(row).contains(entry.value)) && (query.isEmpty || searchable('${_spec.title(row)} ${_spec.subtitle?.call(row) ?? ''} ${_details(row).map((item) => item.$2).join(' ')}').contains(query))).toList();
    return SectionFrame(
      section: widget.section,
      inbox: widget.inbox,
      onRefresh: _load,
      action: _spec.canAdd && (_spec.fields.isNotEmpty || _spec.add != null) ? (_spec.addLabel, _edit) : null,
      header: rows == null || rows.isEmpty
          ? null
          : Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
              SearchField(controller: _search, hint: 'ابحث في ${widget.section.label}', onChanged: () => setState(() {})),
              if (_spec.filters.isNotEmpty)
                Wrap(spacing: 8, runSpacing: 4, children: [
                  for (final name in _spec.filters.keys)
                    InputChip(
                      label: Text('$name: ${(_chosen[name] ?? '').isEmpty ? 'الكل' : _chosen[name]}'),
                      selected: (_chosen[name] ?? '').isNotEmpty,
                      showCheckmark: false,
                      onPressed: () => _pickFilter(name, rows),
                      onDeleted: (_chosen[name] ?? '').isEmpty ? null : () => setState(() => _chosen.remove(name)),
                      deleteButtonTooltipMessage: 'إلغاء التصفية',
                    ),
                ]),
            ]),
      children: [
        if (tools.isNotEmpty || (_spec.export.isNotEmpty && shown != null && shown.isNotEmpty))
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: ActionRow([
              for (final tool in tools) (tool.label, tool.icon, _busy.contains('') ? null : () => _run(const {}, tool)),
              if (_spec.export.isNotEmpty && shown != null && shown.isNotEmpty) ('تصدير Excel (${shown.length})', Icons.table_view_outlined, () => _export(shown)),
            ]),
          ),
        if (_error != null) Problem(text: _error!, onRetry: _load),
        if (rows == null && _error == null) const Loading(),
        if (rows != null && rows.isEmpty) Empty(_spec.empty),
        if (rows != null && rows.isNotEmpty && shown!.isEmpty) const Empty('لا توجد نتائج مطابقة'),
        for (final row in shown ?? const <Record>[]) _card(row),
      ],
    );
  }

  List<(String, String)> _details(Record row) => _spec.details?.call(row, widget.inbox) ?? const [];

  Widget _card(Record row) {
    final pills = _spec.pills?.call(row, widget.inbox) ?? const <Widget>[];
    final subtitle = _spec.subtitle?.call(row) ?? '';
    final busy = _busy.contains(_idOf(row));
    final picture = _spec.picture?.call(row) ?? '';
    final canEdit = (_spec.fields.isNotEmpty || _spec.edit != null) && (_spec.canEdit?.call(row, widget.inbox.user) ?? true);
    final mayChat = widget.inbox.user.views.contains('inbox');
    final actions = [for (final action in _spec.actions?.call(row, _data) ?? const <RecordAction>[]) if (mayChat || !action.opensInbox) action];
    final chat = actions.where((action) => action.opensInbox).firstOrNull;
    final more = [
      if (canEdit) ('تعديل', Icons.edit_outlined, () => _edit(row)),
      for (final action in actions) if (action != chat) (action.label, action.icon, () => _run(row, action)),
    ]..sort((a, b) => (_removes(a.$2) ? 1 : 0) - (_removes(b.$2) ? 1 : 0));
    final body = Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 6, children: [
        Text(_spec.title(row), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
        if (pills.isNotEmpty) Wrap(spacing: 6, runSpacing: 4, children: pills),
        if (subtitle.isNotEmpty) Text(subtitle, maxLines: 4, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.muted)),
        for (final (label, value) in _details(row)) if (value.isNotEmpty) Fact(label, value),
      ]);
    return Panel(
      onTap: canEdit && !busy ? () => _edit(row) : null,
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (picture.isNotEmpty) Padding(padding: const EdgeInsetsDirectional.only(end: 12), child: _Photo(picture, size: 56)),
        Expanded(child: body),
        if (chat != null) IconButton(tooltip: chat.label, color: Brand.actionText, icon: Icon(chat.icon), onPressed: busy ? null : () => _run(row, chat)),
        // Editing alone needs no menu: the whole card opens it.
        if (more.length == 1 && canEdit)
          const SizedBox(height: 48, child: Icon(Icons.chevron_right, color: Brand.muted, semanticLabel: 'تعديل'))
        else if (more.isNotEmpty)
          PopupMenuButton<VoidCallback>(
            tooltip: 'خيارات',
            enabled: !busy,
            icon: const Icon(Icons.more_vert, color: Brand.muted),
            onSelected: (run) => run(),
            itemBuilder: (_) => [
              for (final (label, icon, run) in more)
                PopupMenuItem(
                  value: run,
                  child: Row(spacing: 12, children: [
                    Icon(icon, size: 20, color: _removes(icon) ? Brand.dangerText : Brand.muted),
                    Flexible(child: Text(label, style: _removes(icon) ? const TextStyle(color: Brand.dangerText) : null)),
                  ]),
                ),
            ],
          )
        else if (chat != null)
          const SizedBox(width: 24), // The chat buttons stay in one line down the list.
      ]),
    );
  }
}

/// A picture chosen on the phone or one already on a server.
class _Photo extends StatelessWidget {
  const _Photo(this.address, {required this.size, this.label});

  final String address;
  final double size;
  final String? label;

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: address.startsWith('data:')
            ? Image.memory(UriData.parse(address).contentAsBytes(), width: size, height: size, fit: BoxFit.cover, gaplessPlayback: true, semanticLabel: label)
            : Image.network(
                address,
                width: size,
                height: size,
                cacheWidth: (size * MediaQuery.devicePixelRatioOf(context)).round(),
                fit: BoxFit.cover,
                semanticLabel: label,
                excludeFromSemantics: label == null,
                errorBuilder: (_, _, _) => Container(width: size, height: size, color: Brand.soft, child: const Icon(Icons.image_not_supported_outlined, color: Brand.muted)),
              ),
      );
}

/// Opens a form and says what was saved. True when something was.
Future<bool> openForm(BuildContext context, Api api, String title, List<RecordField> fields, Future<String?> Function(Map<String, Object?> body) save, {Record? row, String? about}) async {
  final saved = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => RecordForm(fields: fields, api: api, title: title, row: row, save: save, about: about)));
  if (saved != null && context.mounted) showMessage(context, saved);
  return saved != null;
}

/// Closes with the message to show once saved.
class RecordForm extends StatefulWidget {
  const RecordForm({super.key, required this.fields, required this.api, required this.title, required this.save, this.row, this.about});

  final List<RecordField> fields;

  /// Answers with a message of its own, or null for the usual one.
  final Future<String?> Function(Map<String, Object?> body) save;
  final String? about;
  final Api api;
  final String title;
  final Record? row;

  @override
  State<RecordForm> createState() => _RecordFormState();
}

class _RecordFormState extends State<RecordForm> {
  final _form = GlobalKey<FormState>();
  final _values = <String, Object?>{};
  final _loaded = <String, Map<String, String>>{};
  bool _ready = false;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    for (final field in widget.fields) {
      final stored = widget.row == null ? field.initial : widget.row![field.key];
      _values[field.key] = field.read == null || widget.row == null ? stored : field.read!(stored);
    }
    _loadOptions();
  }

  Future<void> _loadOptions() async {
    await Future.wait([
      for (final field in widget.fields)
        if (field.loadOptions != null)
          () async {
            try {
              _loaded[field.key] = await field.loadOptions!(widget.api);
            } on ApiException {
              // Not allowed to read that list: the field is typed instead.
              _loaded[field.key] = const {};
            }
          }(),
    ]);
    if (mounted) setState(() => _ready = true);
  }

  Future<void> _save() async {
    setState(() => _checked = true);
    final missing = widget.fields.any((field) => (field.kind == FieldKind.date || field.kind == FieldKind.dateTime) && field.required && (field.when?.call(_values) ?? true) && textOf(_values[field.key]).isEmpty);
    if (!_form.currentState!.validate() || missing || _saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = <String, Object?>{
      for (final field in widget.fields)
        if (field.kind != FieldKind.heading) field.key: field.write == null ? _values[field.key] : field.write!(_values[field.key]),
    };
    try {
      final message = await widget.save(body);
      if (mounted) Navigator.pop(context, message ?? 'تم الحفظ');
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: !_ready
            ? const Loading()
            : SafeArea(
                child: Form(
                  key: _form,
                  // Not a lazy list: every field must be there to be checked.
                  child: SingleChildScrollView(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (widget.about != null) Padding(padding: const EdgeInsets.only(bottom: 16), child: Text(widget.about!, style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.muted))),
                    for (final field in widget.fields) if (field.when?.call(_values) ?? true) Padding(key: ValueKey(field.key), padding: const EdgeInsets.only(bottom: 16), child: _field(field)),
                    if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Semantics(liveRegion: true, child: Text(_error!, style: const TextStyle(color: Brand.danger)))),
                    FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? 'جارٍ الحفظ' : 'حفظ')),
                  ])),
                ),
              ),
      );

  Future<void> _pickImage(RecordField field) async {
    try {
      final picture = await pickPicture(side: field.side);
      if (picture != null && mounted) _set(field, picture);
    } on PlatformException {
      if (mounted) showMessage(context, 'تعذر فتح الصور.');
    }
  }

  /// Fields that are not typed say what is missing once saving was tried.
  bool _checked = false;

  void _set(RecordField field, Object? value) => setState(() => _values[field.key] = value);

  Widget _field(RecordField field) {
    final value = _values[field.key];
    final options = {...field.options, ...?_loaded[field.key]};
    final decoration = InputDecoration(labelText: field.label, helperText: field.hint, helperMaxLines: 3);
    String? check(Object? given) => field.required && textOf(given).trim().isEmpty ? '${field.label} مطلوب' : null;
    switch (field.kind) {
      case FieldKind.choice when options.isNotEmpty:
        // A value that is no longer in the list stays selectable, so saving does not change it.
        final all = {if (!options.containsKey(textOf(value)) && textOf(value).isNotEmpty) textOf(value): textOf(value), ...options};
        return DropdownButtonFormField<String>(
          initialValue: all.containsKey(textOf(value)) ? textOf(value) : null,
          isExpanded: true,
          decoration: decoration,
          items: [for (final entry in all.entries) DropdownMenuItem(value: entry.key, child: Text(entry.value, overflow: TextOverflow.ellipsis))],
          onChanged: (picked) => _set(field, picked),
          validator: check,
        );
      case FieldKind.multi:
        final chosen = listOf(value);
        return _group(field, [
          for (final entry in {...options, for (final item in chosen) if (!options.containsKey(item)) item: item}.entries)
            FilterChip(
              label: Text(entry.value),
              selected: chosen.contains(entry.key),
              onSelected: (on) => _set(field, on ? [...chosen, entry.key] : [for (final item in chosen) if (item != entry.key) item]),
            ),
        ]);
      case FieldKind.color:
        return _group(field, [
          for (final color in {textOf(value).toLowerCase(), '#111827', '#178a82', '#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04', '#16a34a'})
            if (colorOf(color) != null)
              Semantics(
                button: true,
                selected: color == textOf(value).toLowerCase(),
                label: 'لون $color',
                child: InkResponse(
                  onTap: () => _set(field, color),
                  child: CircleAvatar(radius: 22, backgroundColor: colorOf(color), child: color == textOf(value).toLowerCase() ? const Icon(Icons.check, color: Colors.white) : null),
                ),
              ),
        ]);
      case FieldKind.heading:
        return Semantics(header: true, child: Text(field.label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)));
      case FieldKind.toggle:
        return SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(field.label), subtitle: field.hint == null ? null : Text(field.hint!), value: value == true, onChanged: (on) => _set(field, on));
      case FieldKind.date || FieldKind.dateTime:
        final withTime = field.kind == FieldKind.dateTime;
        return InkWell(
          onTap: () async {
            final now = DateTime.now();
            final shown = DateTime.tryParse(textOf(value)) ?? now;
            final day = await showDatePicker(context: context, initialDate: shown.isBefore(now) ? now : shown, firstDate: DateUtils.dateOnly(now), lastDate: now.add(const Duration(days: 730)));
            if (day == null || !mounted) return;
            final time = withTime ? await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(shown)) : null;
            if ((withTime && time == null) || !mounted) return;
            final text = day.toIso8601String().substring(0, 10);
            _set(field, time == null ? text : '${text}T${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}');
          },
          child: InputDecorator(
            decoration: decoration.copyWith(
              suffixIcon: textOf(value).isEmpty || field.required ? const Icon(Icons.calendar_today_outlined, size: 20) : IconButton(tooltip: 'مسح', icon: const Icon(Icons.close, size: 20), onPressed: () => _set(field, '')),
              errorText: _checked ? check(value) : null,
            ),
            isEmpty: textOf(value).isEmpty,
            child: textOf(value).isEmpty ? null : Text(textOf(value).replaceFirst('T', '  ')),
          ),
        );
      case FieldKind.image:
        final picture = textOf(value);
        return _group(field, [
          if (picture.startsWith('data:') || picture.startsWith('http')) _Photo(picture, size: 96, label: field.label),
          OutlinedButton.icon(onPressed: () => _pickImage(field), icon: const Icon(Icons.photo_outlined, size: 20), label: Text(picture.isEmpty ? 'اختيار صورة' : 'تغيير الصورة')),
          if (picture.isNotEmpty) TextButton(onPressed: () => _set(field, ''), child: const Text('إزالة')),
        ]);
      case FieldKind.time:
        return InkWell(
          onTap: () async {
            final parts = textOf(value).split(':').map(int.tryParse).toList();
            final now = parts.length == 2 && parts[0] != null && parts[1] != null ? TimeOfDay(hour: parts[0]!, minute: parts[1]!) : const TimeOfDay(hour: 9, minute: 0);
            final picked = await showTimePicker(context: context, initialTime: now);
            if (picked != null && mounted) _set(field, '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}');
          },
          child: InputDecorator(decoration: decoration, child: Text(textOf(value))),
        );
      default:
        return TextFormField(
          initialValue: textOf(value),
          decoration: decoration,
          obscureText: field.kind == FieldKind.secret,
          autocorrect: field.kind != FieldKind.secret,
          enableSuggestions: field.kind != FieldKind.secret,
          maxLines: field.kind == FieldKind.lines ? 5 : 1,
          minLines: field.kind == FieldKind.lines ? 3 : 1,
          keyboardType: switch (field.kind) {
            FieldKind.phone => TextInputType.phone,
            FieldKind.email => TextInputType.emailAddress,
            FieldKind.number => const TextInputType.numberWithOptions(decimal: true),
            FieldKind.lines => TextInputType.multiline,
            _ => TextInputType.text,
          },
          onChanged: (text) => _set(field, text), // Another field may depend on it.
          validator: check,
        );
    }
  }

  Widget _group(RecordField field, List<Widget> children) => Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 8, children: [
        Text(field.label, style: const TextStyle(fontWeight: FontWeight.bold)),
        if (field.hint != null) Text(field.hint!, style: const TextStyle(fontSize: 13, color: Brand.muted)),
        children.isEmpty ? const Text('لا توجد خيارات بعد', style: TextStyle(color: Brand.muted)) : Wrap(spacing: 8, runSpacing: 4, children: children),
      ]);
}

Color? colorOf(String hex) {
  final value = RegExp(r'^#[0-9a-f]{6}$', caseSensitive: false).hasMatch(hex) ? int.parse(hex.substring(1), radix: 16) : null;
  return value == null ? null : Color(0xFF000000 | value);
}

Future<bool> confirm(BuildContext context, String question, String action) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        content: Text(question),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(action)),
        ],
      ),
    ) ??
    false;

/// One of a list, from a sheet; null when it was closed. A long list can be searched.
Future<String?> pickOne(BuildContext context, String title, Map<String, String> options, String current) =>
    showModalBottomSheet<String>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => _Picker(title, options, current));

class _Picker extends StatefulWidget {
  const _Picker(this.title, this.options, this.current);

  final String title;
  final Map<String, String> options;
  final String current;

  @override
  State<_Picker> createState() => _PickerState();
}

class _PickerState extends State<_Picker> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final query = searchable(_search.text.trim());
    final shown = [for (final entry in widget.options.entries) if (query.isEmpty || searchable(entry.value).contains(query)) entry];
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(bottom: keyboard),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: (MediaQuery.sizeOf(context).height - keyboard) * .7),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: Semantics(header: true, child: Text(widget.title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)))),
            if (widget.options.length > 12) Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: SearchField(controller: _search, hint: 'ابحث', onChanged: () => setState(() {}))),
            if (shown.isEmpty) const Empty('لا توجد نتائج مطابقة'),
            Flexible(
              child: ListView.builder(
                shrinkWrap: true,
                itemCount: shown.length,
                itemBuilder: (context, index) {
                  final MapEntry(key: value, value: label) = shown[index];
                  return ListTile(title: Text(label), selected: value == widget.current, trailing: value == widget.current ? const Icon(Icons.check) : null, onTap: () => Navigator.pop(context, value));
                },
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// The frame every page outside the conversations shares: the dashboard's bar with the menu, a title and one action.
class SectionFrame extends StatelessWidget {
  const SectionFrame({super.key, required this.section, required this.inbox, required this.children, this.header, this.action, this.onRefresh});

  final AppSection section;
  final InboxStore inbox;
  final List<Widget> children;
  final Widget? header;
  final (String, VoidCallback)? action;
  final Future<void> Function()? onRefresh;

  @override
  Widget build(BuildContext context) => Scaffold(
        drawer: section.inside ? null : SectionsDrawer(inbox: inbox, current: section.view),
        appBar: AppBar(leading: section.inside ? null : const MenuButton(), title: Text(section.label)),
        floatingActionButton: action == null ? null : FloatingActionButton.extended(heroTag: null, onPressed: action!.$2, icon: const Icon(Icons.add, size: 20), label: Text(action!.$1)),
        body: SafeArea(
          top: false,
          child: RefreshIndicator(
            onRefresh: onRefresh ?? inbox.refresh,
            child: CustomScrollView(physics: const AlwaysScrollableScrollPhysics(), slivers: [
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
                sliver: SliverToBoxAdapter(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 10, children: [
                    if (section.about.isNotEmpty) Text(section.about, style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.muted)),
                    ?header,
                  ]),
                ),
              ),
              SliverPadding(padding: EdgeInsets.fromLTRB(14, 6, 14, action == null ? 24 : 88), sliver: SliverList.builder(itemCount: children.length, itemBuilder: (_, index) => children[index])),
            ]),
          ),
        ),
      );
}

/// A page opened from a section, with the back button.
class DetailFrame extends StatelessWidget {
  const DetailFrame({super.key, required this.title, required this.children, required this.onRefresh});

  final String title;
  final List<Widget> children;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: SafeArea(top: false, child: RefreshIndicator(onRefresh: onRefresh, child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(14, 10, 14, 24), children: children))),
      );
}

/// Loading, failing and running one action at a time, the same on every settings page.
mixin PageWork<W extends StatefulWidget> on State<W> {
  String? problem;
  bool loaded = false;
  bool busy = false;

  /// Reads what the page shows into its fields.
  Future<void> fetch();

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      await fetch();
      problem = null;
      loaded = true;
    } on ApiException catch (error) {
      problem = error.message;
    }
    if (mounted) setState(() {});
  }

  /// Runs [job], says [done] (or what the job answers), then reads the page again.
  Future<void> act(Future<String?> Function() job, {String? done, String? ask, String button = 'متابعة'}) async {
    if (busy || (ask != null && !await confirm(context, ask, button)) || !mounted) return;
    setState(() => busy = true);
    try {
      final said = await job() ?? done;
      if (mounted && said != null) showMessage(context, said);
      await load();
    } on ApiException catch (error) {
      if (mounted) showMessage(context, error.message);
    }
    if (mounted) setState(() => busy = false);
  }

  /// The page's body once loaded, or why it is not.
  List<Widget> bodyOr(List<Widget> Function() body) => [
        if (problem != null) Problem(text: problem!, onRetry: load),
        if (!loaded && problem == null) const Loading(),
        if (loaded) ...body(),
      ];
}

class SearchField extends StatelessWidget {
  const SearchField({super.key, required this.controller, required this.hint, required this.onChanged});

  final TextEditingController controller;
  final String hint;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) => TextField(
        controller: controller,
        onChanged: (_) => onChanged(),
        textInputAction: TextInputAction.search,
        style: const TextStyle(fontSize: 16, color: Brand.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintMaxLines: 1,
          isDense: true,
          prefixIcon: const Icon(Icons.search, size: 20, color: Brand.muted),
          suffixIcon: controller.text.isEmpty
              ? null
              : IconButton(
                  tooltip: 'مسح البحث',
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: () {
                    controller.clear();
                    onChanged();
                  },
                ),
        ),
      );
}

/// Label, icon, and what it does (null while it cannot be used).
typedef PanelAction = (String, IconData, VoidCallback?);

/// What can be done with the thing above it. Unlinking and blocking are red and come last.
class ActionRow extends StatelessWidget {
  const ActionRow(this.actions, {super.key});

  final List<PanelAction> actions;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (label, icon, run) in [...actions.where((item) => !_removes(item.$2)), ...actions.where((item) => _removes(item.$2))])
            TextButton.icon(
              style: TextButton.styleFrom(
                foregroundColor: _removes(icon) ? Brand.dangerText : Brand.actionText,
                backgroundColor: _removes(icon) ? const Color(0xFFFEF2F2) : Brand.soft,
                padding: const EdgeInsets.symmetric(horizontal: 14),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                textStyle: const TextStyle(fontFamily: 'Thmanyah Sans', fontSize: 14, fontWeight: FontWeight.bold),
              ),
              onPressed: run,
              icon: Icon(icon, size: 18),
              label: Text(label),
            ),
        ]),
      );
}

bool _removes(IconData icon) => [Icons.link_off, Icons.block, Icons.delete_outline, Icons.person_remove_outlined].contains(icon);

/// A titled panel with an explanation and buttons, or one that opens a page.
class InfoPanel extends StatelessWidget {
  const InfoPanel(this.title, {super.key, this.about, this.pills = const [], this.body = const [], this.actions = const [], this.onTap});

  final String title;
  final String? about;
  final List<Widget> pills;
  final List<Widget> body;
  final List<PanelAction> actions;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Panel(
        onTap: onTap,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 6, children: [
          Row(children: [
            Expanded(child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
            if (onTap != null) const Icon(Icons.chevron_right, color: Brand.muted),
          ]),
          if (pills.isNotEmpty) Wrap(spacing: 6, runSpacing: 4, children: pills),
          if (about != null) Text(about!, style: const TextStyle(fontSize: 14, height: 1.6, color: Brand.muted)),
          ...body,
          if (actions.isNotEmpty) ActionRow(actions),
        ]),
      );
}

/// Copies and says so.
Future<void> copyText(BuildContext context, String text) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (context.mounted) showMessage(context, 'تم النسخ');
}

class MenuButton extends StatelessWidget {
  const MenuButton({super.key});

  @override
  Widget build(BuildContext context) => Center(
        child: Tooltip(
          message: 'فتح القائمة',
          child: Outlined(
            border: const Color(0xFFC4D0CD),
            tap: (content) => InkWell(onTap: () => Scaffold.of(context).openDrawer(), child: content),
            child: const Icon(Icons.menu, size: 20),
          ),
        ),
      );
}

class Panel extends StatelessWidget {
  const Panel({super.key, required this.child, this.onTap});

  final Widget child;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Brand.card)),
          clipBehavior: Clip.antiAlias,
          child: InkWell(onTap: onTap, child: Padding(padding: const EdgeInsets.all(14), child: SizedBox(width: double.infinity, child: child))),
        ),
      );
}

/// Keeps "+966 50 000 0000" in its own order inside Arabic text.
String phoneOf(String text) => RegExp(r'^\+?\d[\d ()-]+$').hasMatch(text) ? '\u2066$text\u2069' : text;

class Fact extends StatelessWidget {
  const Fact(this.label, this.value, {super.key});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => MergeSemantics(
        child: DefaultTextStyle.merge(
          style: const TextStyle(fontSize: 14, height: 1.6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
            Expanded(flex: 2, child: Text(label, style: const TextStyle(color: Brand.muted))),
            Expanded(flex: 3, child: Text(phoneOf(value), textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w500))),
          ]),
        ),
      );
}

class Loading extends StatelessWidget {
  const Loading({super.key});

  @override
  Widget build(BuildContext context) => const Padding(padding: EdgeInsets.all(48), child: Center(child: CircularProgressIndicator(semanticsLabel: 'جارٍ التحميل')));
}

class Empty extends StatelessWidget {
  const Empty(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(40),
        child: Center(
          child: Column(mainAxisSize: MainAxisSize.min, spacing: 12, children: [
            const Icon(Icons.inbox_outlined, size: 40, color: Brand.muted),
            Text(text, textAlign: TextAlign.center, style: const TextStyle(fontSize: 15, height: 1.6, color: Brand.muted)),
          ]),
        ),
      );
}

class Problem extends StatelessWidget {
  const Problem({super.key, required this.text, required this.onRetry});

  final String text;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(spacing: 12, children: [
          const Icon(Icons.cloud_off, size: 40, color: Brand.muted),
          Text(text, textAlign: TextAlign.center, style: const TextStyle(fontSize: 15, height: 1.6)),
          FilledButton(onPressed: onRetry, child: const Text('إعادة المحاولة')),
        ]),
      );
}

Pill goodPill(String text) => Pill(text, back: const Color(0xFFDFF3E8), color: const Color(0xFF1F7A4D), size: 12);
Pill warnPill(String text) => Pill(text, back: Brand.warnBack, color: Brand.noteText, size: 12);
Pill badPill(String text) => Pill(text, back: Brand.dangerBack, color: Brand.dangerText, size: 12);
Pill plainPill(String text) => Pill(text, back: const Color(0xFFE8EEF5), color: const Color(0xFF3B4A5E), size: 12);
