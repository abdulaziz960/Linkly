import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'inbox_store.dart';
import 'menu.dart';
import 'records.dart';

const _path = '/api/catalog/products';
const _sources = {'manual': 'يدوي', 'feed': 'ملف الموقع', 'api': 'API'};

final productsSpec = RecordSpec(
  path: _path,
  addLabel: 'إضافة منتج',
  empty: 'لا توجد منتجات بعد',
  title: (row) => textOf(row['name']),
  subtitle: (row) => textOf(row['description']),
  picture: (row) => textOf(row['imageUrl']),
  pills: (row, _) => [row['active'] == true ? goodPill('ظاهر') : badPill('مخفي'), if (row['stock'] == 0) warnPill('نفد')],
  details: (row, _) => [
    ('السعر', '${textOf(row['price'])} ر.س'),
    ('التصنيف', textOf(row['category'])),
    ('المخزون', (row['stock'] as num? ?? -1) < 0 ? 'غير محدد' : textOf(row['stock'])),
    ('الرمز', textOf(row['sku'])),
    ('المصدر', _sources[row['source']] ?? textOf(row['source'])),
  ],
  add: _editProduct,
  edit: _editProduct,
  tools: (_) => [
    RecordAction('التصنيفات', Icons.category_outlined, (context, inbox) => _open(context, inbox, 'التصنيفات', Icons.category_outlined, _categories)),
    RecordAction('خيارات لكل المنتجات', Icons.tune, (context, inbox) => _open(context, inbox, 'خيارات لكل المنتجات', Icons.tune, _options(''))),
    const RecordAction('النشاط وصورة المنيو', Icons.menu_book_outlined, _editMenu),
  ],
  actions: (row, _) => [
    RecordAction('الخيارات', Icons.tune, (context, inbox) => _open(context, inbox, 'خيارات ${row['name']}', Icons.tune, _options(textOf(row['id'])))),
    RecordAction(row['active'] == true ? 'إخفاء' : 'إظهار', row['active'] == true ? Icons.visibility_off_outlined : Icons.visibility_outlined, (_, inbox) => inbox.api.data('PATCH', '$_path/${row['id']}', {'onlyActive': true, 'active': row['active'] != true})),
  ],
);

Future<void> _open(BuildContext context, InboxStore inbox, String label, IconData icon, RecordSpec spec) =>
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RecordPage(section: AppSection('catalog', label, icon, inside: true), spec: spec, inbox: inbox)));

/// The server keeps JPEG only, and a picture with a transparent background comes from the phone as PNG.
Future<String> _asJpeg(String picture) async {
  if (picture.startsWith('data:image/jpeg')) return picture;
  try {
    final bytes = await const MethodChannel('linkly/pictures').invokeMethod<Uint8List>('jpeg', UriData.parse(picture).contentAsBytes());
    return 'data:image/jpeg;base64,${base64Encode(bytes!)}';
  } on PlatformException {
    throw FormRefusal('تعذر قراءة الصورة. اختر صورة أخرى.');
  }
}

Future<bool> _editProduct(BuildContext context, InboxStore inbox, [Record? row]) async {
  final api = inbox.api;
  final branches = (await api.data('GET', row == null ? '/api/catalog/branches' : '$_path/${row['id']}/branches') as List).cast<Record>();
  if (!context.mounted) return false;
  return openForm(
    context,
    api,
    row == null ? 'إضافة منتج' : 'تعديل: ${row['name']}',
    [
      const RecordField('name', 'اسم المنتج', required: true),
      const RecordField('nameEn', 'الاسم بالإنجليزية (اختياري)'),
      const RecordField('price', 'السعر (ر.س)', kind: FieldKind.number, required: true),
      RecordField('stock', 'المخزون', kind: FieldKind.number, hint: 'اتركه فارغًا إذا كنت لا تتبعه', read: (value) => (value as num? ?? -1) < 0 ? '' : value, write: (value) => textOf(value).trim().isEmpty ? -1 : value),
      RecordField('category', 'التصنيف', kind: FieldKind.choice, options: const {'': 'بدون تصنيف'}, initial: '', loadOptions: (api) async => {for (final name in listOf(await api.data('GET', '/api/catalog/categories'))) name: name}),
      const RecordField('sku', 'الرمز SKU (اختياري)'),
      const RecordField('imageUrl', 'صورة المنتج', kind: FieldKind.image),
      RecordField('imageLink', 'أو رابط صورة (اختياري)', hint: 'يبدأ بـ https', when: (values) => textOf(values['imageUrl']).isEmpty),
      const RecordField('productUrl', 'رابط المنتج في موقعك (اختياري)'),
      const RecordField('description', 'الوصف', kind: FieldKind.lines),
      const RecordField('active', 'ظاهر للعملاء', kind: FieldKind.toggle, initial: true),
      if (branches.isNotEmpty) const RecordField('', 'الفروع المتوفر فيها', kind: FieldKind.heading),
      for (final branch in branches) ...[
        RecordField('on ${branch['id']}', textOf(branch['name']), kind: FieldKind.toggle, initial: true),
        RecordField('stock ${branch['id']}', 'الكمية في ${branch['name']} (اختياري)', kind: FieldKind.number, when: (values) => values['on ${branch['id']}'] == true),
      ],
    ],
    (body) async {
      final picture = textOf(body['imageUrl']);
      final photo = picture.startsWith('data:') ? await _asJpeg(picture) : null;
      final saved = await api.data(row == null ? 'POST' : 'PATCH', row == null ? _path : '$_path/${row['id']}', {
        for (final key in ['name', 'nameEn', 'price', 'stock', 'category', 'sku', 'productUrl', 'description', 'active']) key: body[key] ?? '',
        // Until the new picture is there the old one stays.
        'imageUrl': photo != null ? textOf(row?['imageUrl']) : picture.isEmpty ? textOf(body['imageLink']).trim() : picture,
      }) as Map;
      // The product is saved by now: what fails after it is told, and saving again must not add it twice.
      final failed = <String>[];
      Future<void> also(String what, Future<dynamic> Function() job) async {
        try {
          await job();
        } on ApiException catch (error) {
          failed.add('$what: ${error.message}');
        }
      }

      if (photo != null) await also('لم تُرفع الصورة', () => api.data('POST', '$_path/${saved['id']}/image', {'dataUrl': photo}));
      if (branches.isNotEmpty) {
        await also('لم تُحفظ الفروع', () => api.data('PUT', '$_path/${saved['id']}/branches', {
              'branches': [
                for (final branch in branches) {'id': branch['id'], 'available': body['on ${branch['id']}'], 'stock': num.tryParse(textOf(body['stock ${branch['id']}']))},
              ],
            }));
      }
      return failed.isEmpty ? null : 'حُفظ المنتج. ${failed.join('، ')}';
    },
    row: row == null
        ? null
        : {
            ...row,
            for (final branch in branches) ...{'on ${branch['id']}': branch['available'], 'stock ${branch['id']}': (branch['stock'] as num? ?? -1) < 0 ? '' : branch['stock']},
          },
    about: row == null || row['source'] == 'manual' ? null : 'هذا المنتج يأتي من ${_sources[row['source']] ?? row['source']}، وقد تعيد المزامنة القادمة بياناته الأصلية.',
  );
}

final _categories = RecordSpec(
  path: '/api/catalog/categories',
  addLabel: 'إضافة تصنيف',
  empty: 'لا توجد تصنيفات بعد. يرى العميل قائمة الأقسام ثم منتجات القسم الذي يختاره.',
  rows: (data) => [for (final name in data as List) <String, dynamic>{'name': name}],
  title: (row) => textOf(row['name']),
  canEdit: (_, _) => false,
  fields: const [RecordField('name', 'اسم التصنيف', required: true)],
);

Future<void> _editMenu(BuildContext context, InboxStore inbox) async {
  const path = '/api/catalog/menu-image';
  final row = await inbox.api.data('GET', path) as Record;
  if (!context.mounted) return;
  await openForm(
    context,
    inbox.api,
    'نوع النشاط وصورة المنيو',
    [
      const RecordField('business', 'نوع نشاطك', kind: FieldKind.choice, options: {'': 'غير ذلك', 'restaurant': 'مطعم', 'cafe': 'كوفي', 'shop': 'محل', 'offline': 'أوفلاين'}),
      RecordField('imageUrl', 'صورة المنيو', kind: FieldKind.image, side: 1600, hint: 'تصل للعميل أولًا عندما يفتح الكتالوج في واتساب، وتحتها الأصناف والأسعار.', when: (values) => textOf(values['business']).isNotEmpty),
    ],
    (body) async {
      final picture = textOf(body['imageUrl']);
      final photo = picture.startsWith('data:') ? await _asJpeg(picture) : null;
      if (body['business'] != row['business']) await inbox.api.data('PUT', path, {'business': body['business']});
      if (photo != null) await inbox.api.data('POST', path, {'dataUrl': photo});
      if (picture.isEmpty && textOf(row['imageUrl']).isNotEmpty) await inbox.api.data('DELETE', path);
      return null;
    },
    row: row,
  );
}

/// What the customer answers before a product goes into the cart (size, extras): of one product, or of all of them ('').
RecordSpec _options(String productId) {
  Future<bool> edit(BuildContext context, InboxStore inbox, [Record? group]) {
    const most = 9; // MAX_OPTIONS_PER_GROUP in lib/catalog-options.ts
    final options = ((group?['options'] as List?) ?? const []).cast<Record>();
    bool filled(Map<String, Object?> values, int index) => textOf(values['name $index']).trim().isNotEmpty;
    return openForm(
      context,
      inbox.api,
      group == null ? 'إضافة مجموعة' : 'تعديل: ${group['name']}',
      [
        const RecordField('name', 'اسم المجموعة', required: true, hint: 'مثل: الحجم، الإضافات'),
        const RecordField('nameEn', 'الاسم بالإنجليزية (اختياري)'),
        const RecordField('multiple', 'يختار العميل أكثر من خيار', kind: FieldKind.toggle, initial: false),
        RecordField('maxChoices', 'أقصى عدد (0 = بلا حد)', kind: FieldKind.number, initial: 0, when: (values) => values['multiple'] == true),
        const RecordField('required', 'إجباري', kind: FieldKind.toggle, initial: true),
        const RecordField('', 'الخيارات', kind: FieldKind.heading),
        for (var i = 0; i < most; i++) ...[
          // The next one appears once the one before it has a name; an emptied one is not saved.
          RecordField('name $i', 'الخيار ${i + 1}', required: i == 0, when: (values) => i == 0 || filled(values, i) || filled(values, i - 1)),
          RecordField('price $i', 'السعر الإضافي للخيار ${i + 1}', kind: FieldKind.number, when: (values) => filled(values, i)),
          RecordField('en $i', 'الخيار ${i + 1} بالإنجليزية (اختياري)', when: (values) => filled(values, i)),
        ],
      ],
      (body) async {
        await inbox.api.data('POST', '/api/catalog/options', {
          'id': textOf(group?['id']),
          'productId': productId,
          for (final key in ['name', 'nameEn', 'multiple', 'required']) key: body[key] ?? '',
          'maxChoices': int.tryParse(textOf(body['maxChoices'])) ?? 0,
          'options': [
            for (var i = 0; i < most; i++)
              if (filled(body, i)) {'id': i < options.length ? options[i]['id'] : '', 'name': body['name $i'], 'nameEn': body['en $i'] ?? '', 'priceDelta': body['price $i'] ?? ''},
          ],
        });
        return null;
      },
      row: group == null
          ? null
          : {
              ...group,
              for (final (i, option) in options.indexed) ...{'name $i': option['name'], 'en $i': option['nameEn'], 'price $i': option['priceDelta'] == 0 ? '' : option['priceDelta']},
            },
      about: 'يجيب العميل عن المجموعات بالترتيب قبل إضافة المنتج للسلة، ويُضاف السعر الإضافي على سعر المنتج.',
    );
  }

  return RecordSpec(
    path: '/api/catalog/options?productId=${Uri.encodeQueryComponent(productId)}',
    addLabel: 'إضافة مجموعة',
    empty: 'لا توجد مجموعات بعد. مثل: الحجم، ثم الإضافات.',
    title: (row) => textOf(row['name']),
    subtitle: (row) => [for (final option in (row['options'] as List).cast<Record>()) '${option['name']}${(option['priceDelta'] as num) > 0 ? ' (+${option['priceDelta']})' : ''}'].join('، '),
    pills: (row, _) => [
      row['required'] == true ? warnPill('إجباري') : plainPill('اختياري'),
      plainPill(row['multiple'] != true ? 'اختيار واحد' : row['maxChoices'] == 0 ? 'اختيار متعدد' : 'حتى ${row['maxChoices']}'),
    ],
    add: edit,
    edit: edit,
    actions: (row, _) => [RecordAction('حذف', Icons.delete_outline, (_, inbox) => inbox.api.data('DELETE', '/api/catalog/options/${Uri.encodeComponent(textOf(row['id']))}'), confirm: 'حذف المجموعة «${row['name']}»؟', done: 'حُذفت المجموعة')],
  );
}
