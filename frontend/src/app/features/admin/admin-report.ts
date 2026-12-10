type Chart = { name: string; date: boolean; values: { _id: string; label?: string; count: number }[] };

function formatLabel(chart: Chart, row: { _id: string; label?: string }): string {
  if (row.label) return row.label;
  if (chart.date) return row._id.slice(0, 10).split('-').reverse().join('/');
  return row._id;
}

export async function downloadAdminReport(format: 'pdf' | 'xlsx', metrics: [string, number][], charts: Chart[]): Promise<void> {
  const generatedAt = new Date().toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' });

  if (format === 'pdf') {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageW - margin * 2;
    let page = 1;

    const drawFooter = () => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text('ToolLibrary · Reporte Administrativo', margin, pageH - 9);
      doc.text(`Página ${page}`, pageW - margin, pageH - 9, { align: 'right' });
    };

    const drawHeaderBanner = () => {
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageW, 28, 'F');
      doc.setFillColor(245, 158, 11);
      doc.rect(0, 28, pageW, 1.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(17);
      doc.setTextColor(255, 255, 255);
      doc.text('ToolLibrary', margin, 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(226, 232, 240);
      doc.text('Reporte Ejecutivo de Administración', margin, 21);
      doc.setFontSize(9);
      doc.text(`Generado: ${generatedAt}`, pageW - margin, 21, { align: 'right' });
    };

    drawHeaderBanner();
    let y = 38;

    const ensureSpace = (needed: number) => {
      if (y + needed <= pageH - 16) return;
      drawFooter();
      doc.addPage();
      page += 1;
      y = 16;
    };

    // KPIs Summary Cards
    if (metrics.length) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      doc.text('Indicadores Principales', margin, y);
      y += 5;

      const cols = 3;
      const gap = 4;
      const cardW = (contentW - gap * (cols - 1)) / cols;
      const cardH = 18;
      metrics.forEach(([label, value], idx) => {
        const col = idx % cols;
        if (col === 0 && idx > 0) y += cardH + gap;
        ensureSpace(cardH + 4);
        const x = margin + col * (cardW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(15, 23, 42);
        doc.text(String(value), x + 4, y + 8);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);
        doc.text(String(label).slice(0, 28), x + 4, y + 14);
      });
      y += cardH + 10;
    }

    // Section tables for each chart
    for (const chart of charts) {
      ensureSpace(24);
      doc.setFillColor(245, 158, 11);
      doc.rect(margin, y - 4, 2.2, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(15, 23, 42);
      doc.text(chart.name, margin + 5, y);
      y += 4;

      // Table Header
      doc.setFillColor(30, 41, 59);
      doc.rect(margin, y, contentW, 7.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(255, 255, 255);
      doc.text('Detalle / Período', margin + 3, y + 5.2);
      doc.text('Cantidad', pageW - margin - 32, y + 5.2, { align: 'right' });
      doc.text('Participación', pageW - margin - 3, y + 5.2, { align: 'right' });
      y += 7.5;

      const total = chart.values.reduce((acc, item) => acc + item.count, 0);
      if (!chart.values.length) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentW, 7, 'F');
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text('Sin actividad registrada en este rango.', margin + 3, y + 4.8);
        y += 11;
        continue;
      }

      chart.values.forEach((row, idx) => {
        ensureSpace(7.5);
        if (idx % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(margin, y, contentW, 7, 'F');
        }
        doc.setDrawColor(226, 232, 240);
        doc.line(margin, y + 7, pageW - margin, y + 7);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(30, 41, 59);
        doc.text(formatLabel(chart, row).slice(0, 58), margin + 3, y + 4.9);
        doc.setFont('helvetica', 'bold');
        doc.text(String(row.count), pageW - margin - 32, y + 4.9, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        const pct = total > 0 ? Math.round((row.count / total) * 100) : 0;
        doc.text(`${pct}%`, pageW - margin - 3, y + 4.9, { align: 'right' });
        y += 7;
      });
      y += 8;
    }

    drawFooter();
    doc.save('toollibrary-reporte.pdf');
    return;
  }

  // Professional Excel (.xlsx) with styles
  const { zipSync, strToU8 } = await import('fflate');
  const ns = 'http://schemas.openxmlformats.org/';
  const sheet = ns + 'spreadsheetml/2006/main';
  const office = ns + 'officeDocument/2006/relationships';
  const pkg = ns + 'package/2006/relationships';
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);

  type StyledRow = { cells: Array<string | number>; style?: number };
  const styledRows: StyledRow[] = [
    { cells: ['ToolLibrary - Reporte Administrativo', '', `Generado: ${generatedAt}`], style: 1 },
    { cells: ['', '', ''], style: 0 },
    { cells: ['Indicador General', 'Total', ''], style: 2 },
    ...metrics.map(([k, v]) => ({ cells: [k, v, ''], style: 0 }))
  ];

  for (const chart of charts) {
    styledRows.push({ cells: ['', '', ''], style: 0 });
    styledRows.push({ cells: [chart.name, 'Cantidad', 'Participación'], style: 2 });
    const total = chart.values.reduce((acc, item) => acc + item.count, 0);
    if (!chart.values.length) {
      styledRows.push({ cells: ['Sin actividad registrada', 0, '0%'], style: 0 });
    } else {
      for (const row of chart.values) {
        const pct = total > 0 ? Math.round((row.count / total) * 100) : 0;
        styledRows.push({ cells: [formatLabel(chart, row), row.count, `${pct}%`], style: 0 });
      }
    }
  }

  const colLetters = ['A', 'B', 'C'];
  const data = styledRows.map((row, i) => {
    const sAttr = row.style ? ` s="${row.style}"` : '';
    return `<row r="${i + 1}">` + row.cells.map((value, j) =>
      `<c r="${colLetters[j]}${i + 1}"${sAttr}` +
      (typeof value === 'number' ? `><v>${value}</v>` : ` t="inlineStr"><is><t>${escape(String(value))}</t></is>`) + '</c>'
    ).join('') + '</row>';
  }).join('');

  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="${sheet}">
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const files = {
    '[Content_Types].xml': '<Types xmlns="' + ns + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + office + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + sheet + '" xmlns:r="' + office + '"><sheets><sheet name="Reporte ToolLibrary" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + office + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + office + '/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': stylesXml,
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + sheet + '"><cols><col min="1" max="1" width="46" customWidth="1"/><col min="2" max="2" width="16" customWidth="1"/><col min="3" max="3" width="22" customWidth="1"/></cols><sheetData>' + data + '</sheetData></worksheet>'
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
