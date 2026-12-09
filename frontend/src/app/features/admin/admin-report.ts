type Chart = { name: string; date: boolean; values: { _id: string; label?: string; count: number }[] };

export async function downloadAdminReport(format: 'pdf' | 'xlsx', metrics: [string, number][], charts: Chart[]): Promise<void> {
  const rows: Array<[string, string | number]> = [
    ['ToolLibrary', 'Reporte administrativo'], ['Indicador', 'Total'], ...metrics
  ];
  for (const chart of charts) {
    rows.push([chart.name, 'Total']);
    for (const row of chart.values) rows.push([row.label || (chart.date ? row._id.slice(0, 10) : row._id), row.count]);
  }
  if (format === 'pdf') {
    const { jsPDF } = await import('jspdf');
    const document = new jsPDF();
    let y = 18;
    for (const row of rows) {
      if (y > 280) { document.addPage(); y = 18; }
      document.text(String(row[0]).slice(0, 72), 12, y);
      document.text(String(row[1]).slice(0, 36), 157, y);
      y += 7;
    }
    document.save('toollibrary-reporte.pdf');
    return;
  }
  const { zipSync, strToU8 } = await import('fflate');
  const ns = 'http://schemas.openxmlformats.org/';
  const sheet = ns + 'spreadsheetml/2006/main';
  const office = ns + 'officeDocument/2006/relationships';
  const pkg = ns + 'package/2006/relationships';
  const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
  const data = rows.map((row, i) => '<row r="' + (i + 1) + '">' + row.map((value, j) =>
    '<c r="' + (j ? 'B' : 'A') + (i + 1) + '"' +
    (typeof value === 'number' ? '><v>' + value + '</v>' : ' t="inlineStr"><is><t>' + escape(value) + '</t></is>') + '</c>'
  ).join('') + '</row>').join('');
  const files = {
    '[Content_Types].xml': '<Types xmlns="' + ns + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + office + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + sheet + '" xmlns:r="' + office + '"><sheets><sheet name="Reporte" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + office + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + sheet + '"><cols><col min="1" max="1" width="48" customWidth="1"/></cols><sheetData>' + data + '</sheetData></worksheet>'
  };
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));
  const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'toollibrary-reporte.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
