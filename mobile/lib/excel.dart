import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

/// Saves the rows as an Excel file and opens it. False when no app on the device opens one.
Future<bool> openExcel(String name, List<List<String>> rows) async {
  final file = File('${(await getTemporaryDirectory()).path}/$name.xlsx');
  await file.writeAsBytes(excelFile(rows), flush: true);
  return (await OpenFilex.open(file.path)).type == ResultType.done;
}

/// The smallest workbook Excel accepts: one right-to-left sheet with every cell as text, so a phone number keeps its zero.
/// shortcut: 26 columns at most, name the columns after Z when a list needs more.
List<int> excelFile(List<List<String>> rows) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const package = 'http://schemas.openxmlformats.org/package/2006';
  // XML cannot hold control characters, and a customer's name may bring one.
  String cell(int row, int column, String text) => '<c r="${String.fromCharCode(65 + column)}$row" t="inlineStr"><is><t xml:space="preserve">${const HtmlEscape(HtmlEscapeMode.element).convert(text.replaceAll(RegExp(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]'), ''))}</t></is></c>';
  return _zip({
    '[Content_Types].xml': '$head<Types xmlns="$package/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '$head<Relationships xmlns="$package/relationships"><Relationship Id="rId1" Type="$office/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '$head<workbook xmlns="$main" xmlns:r="$office"><sheets><sheet name="Linkly" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '$head<Relationships xmlns="$package/relationships"><Relationship Id="rId1" Type="$office/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '$head<worksheet xmlns="$main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><cols><col min="1" max="${rows.first.length}" width="28" customWidth="1"/></cols><sheetData>${[for (final (row, cells) in rows.indexed) '<row r="${row + 1}">${[for (final (column, text) in cells.indexed) cell(row + 1, column, text)].join()}</row>'].join()}</sheetData></worksheet>',
  });
}

List<int> _zip(Map<String, String> files) {
  List<int> little(int value, int bytes) => [for (var i = 0; i < bytes; i++) (value >> (8 * i)) & 0xff];
  final out = BytesBuilder(copy: false);
  final index = BytesBuilder(copy: false);
  for (final MapEntry(:key, :value) in files.entries) {
    final name = ascii.encode(key);
    final data = utf8.encode(value);
    final packed = ZLibCodec(raw: true).encode(data);
    // Version 2.0, no flags, deflate, 1 January 1980, then what is inside.
    final about = [...little(20, 2), ...little(0, 2), ...little(8, 2), ...little(0, 2), ...little(33, 2), ...little(_crc32(data), 4), ...little(packed.length, 4), ...little(data.length, 4), ...little(name.length, 2), ...little(0, 2)];
    index.add([0x50, 0x4b, 1, 2, ...little(20, 2), ...about, ...little(0, 10), ...little(out.length, 4), ...name]);
    out.add([0x50, 0x4b, 3, 4, ...about, ...name]);
    out.add(packed);
  }
  final start = out.length;
  final size = index.length;
  out.add(index.takeBytes());
  out.add([0x50, 0x4b, 5, 6, ...little(0, 4), ...little(files.length, 2), ...little(files.length, 2), ...little(size, 4), ...little(start, 4), ...little(0, 2)]);
  return out.takeBytes();
}

int _crc32(List<int> data) {
  var crc = 0xffffffff;
  for (final byte in data) {
    crc ^= byte;
    for (var bit = 0; bit < 8; bit++) {
      crc = crc & 1 == 1 ? (crc >> 1) ^ 0xedb88320 : crc >> 1;
    }
  }
  return crc ^ 0xffffffff;
}
