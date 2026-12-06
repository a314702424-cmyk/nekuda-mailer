// כתיבת קובץ Excel (xlsx) בלי ספריות חיצוניות: כמה גליונות, שורת כותרת מודגשת, כיוון מימין לשמאל.
import zlib from 'node:zlib';

const esc = (v) => String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
/** שם גליון חוקי: עד 31 תווים, בלי התווים ש-Excel אוסר. */
export const sheetName = (name, used = new Set()) => {
  let base = String(name || 'גליון').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'גליון';
  let out = base; for (let i = 2; used.has(out.toLowerCase()); i++) out = base.slice(0, 31 - String(i).length - 1) + ' ' + i;
  used.add(out.toLowerCase()); return out;
};

function sheetXml({ rows: source, widths = [], bold = [0] }) {
  // השורות יכולות להגיע כמערך או כפונקציה שמחזירה מערך או מחולל. כותבים במנות ל-Buffer כדי שגליון גדול לא יתפח בזיכרון
  const rows = typeof source === 'function' ? source() : source;
  const bufs = []; let chunk = [];
  const flush = () => { if (chunk.length) { bufs.push(Buffer.from(chunk.join(''), 'utf8')); chunk = []; } };
  const boldSet = new Set(bold);
  let r = 0; let headDone = false;
  const head = (cols) => {
    chunk.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>');
    for (let i = 0; i < cols; i++) chunk.push(`<col min="${i + 1}" max="${i + 1}" width="${widths[i] || 18}" customWidth="1"/>`);
    chunk.push('</cols><sheetData>'); headDone = true;
  };
  for (const row of rows) {
    if (!headDone) head(Math.max(1, widths.length, row.length));
    const style = boldSet.has(r) ? ' s="1"' : '';
    let line = `<row r="${r + 1}">`;
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (v === null || v === undefined || v === '') continue;
      const ref = colName(c) + (r + 1);
      if (typeof v === 'number' && Number.isFinite(v)) line += `<c r="${ref}"${style}><v>${v}</v></c>`;
      else line += `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(String(v).slice(0, 32000))}</t></is></c>`;
    }
    chunk.push(line + '</row>');
    if (++r % 1000 === 0) flush();
  }
  if (!headDone) head(Math.max(1, widths.length));
  chunk.push('</sheetData></worksheet>'); flush();
  return Buffer.concat(bufs);
}

/** אורז קבצים לארכיון zip. */
function zip(files) {
  const chunks = []; const central = []; let offset = 0;
  for (const f of files) {
    // תוכן שניתן כפונקציה מחושב רק עכשיו ומשתחרר מיד אחרי הדחיסה, כדי שגליונות גדולים לא יוחזקו יחד בזיכרון
    const content = typeof f.data === 'function' ? f.data() : f.data;
    const name = Buffer.from(f.name, 'utf8'); const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 6 }); const crc = zlib.crc32(data) >>> 0;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    chunks.push(head, name, packed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0x21, 14); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + packed.length;
  }
  const cdBuf = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

/** rows יכול להיות גם פונקציה שמחזירה את השורות. sheets: [{ name, rows: [[תא, תא...]], widths?: [רוחב...], bold?: [מספרי שורות מודגשות] }]. מחזיר Buffer של קובץ xlsx. */
export function buildXlsx(sheets) {
  const used = new Set(); const names = sheets.map((s) => sheetName(s.name, used));
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    { name: '[Content_Types].xml', data: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n).replace(/"/g, '&quot;')}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: `${X}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF9"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: () => sheetXml(s) })),
  ];
  return zip(files);
}
