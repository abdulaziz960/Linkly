import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:linkly/excel.dart';

void main() {
  test('the Excel file keeps a phone number as text and survives any name', () {
    final bytes = excelFile([['الاسم', 'الجوال'], ['=أحمد & <b>\u0001', '0500000001']]);
    // The sheet is the last file: its own header, name, then the packed text up to the index.
    final text = latin1.decode(bytes);
    const name = 'xl/worksheets/sheet1.xml';
    final sheet = utf8.decode(ZLibCodec(raw: true).decode(bytes.sublist(text.indexOf(name, text.indexOf('xl/_rels/workbook.xml.rels')) + name.length, text.indexOf('PK\x01\x02'))));
    expect(sheet, contains('<t xml:space="preserve">0500000001</t>'));
    expect(sheet, contains('=أحمد &amp; &lt;b&gt;</t>'));
    const save = String.fromEnvironment('XLSX');
    if (save.isNotEmpty) File(save).writeAsBytesSync(bytes);
  });
}
