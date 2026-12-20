// Builds the Word (.docx) file of a letter in the usual Indian contract-letter format:
// letterhead, letter number and date, address, Kind Attn., Project, Subject, References,
// body, sign-off and copy list. Missing items stay visible as [____].
import {
  AlignmentType, BorderStyle, Document, Footer, Header, Packer, PageNumber, Paragraph, TabStopType, TextRun,
} from 'docx';

const BLANK = '[____]';
const FONT = 'Arial';
const SIZE = 22; // half-points: 11 pt

function formatDate(value) {
  if (!value) return BLANK;
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

const lines = (text) => String(text ?? '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l, i, all) => l || (i > 0 && i < all.length - 1));

function para(text, options = {}) {
  const { bold = false, italics = false, align, spacingAfter = 0, indent, size = SIZE, keepNext = false } = options;
  return new Paragraph({
    alignment: align,
    spacing: { after: spacingAfter, line: 264 },
    indent,
    keepNext,
    children: [new TextRun({ text: text ?? '', bold, italics, font: FONT, size })],
  });
}

// "Sub.:  text" with the text indented under itself when it wraps.
function labelled(label, text, { bold = false } = {}) {
  return new Paragraph({
    spacing: { after: 120, line: 264 },
    indent: { left: 1080, hanging: 1080 },
    tabStops: [{ type: TabStopType.LEFT, position: 1080 }],
    children: [
      new TextRun({ text: label, bold: true, font: FONT, size: SIZE }),
      new TextRun({ text: `\t${text || BLANK}`, bold, font: FONT, size: SIZE }),
    ],
  });
}

export async function buildLetterDocx({ letter, body, references, project, aeFirm }) {
  const children = [];
  const isIssued = letter.status === 'issued';

  // Letterhead (our firm).
  children.push(para(aeFirm?.name || BLANK, { bold: true, align: AlignmentType.CENTER, size: 30 }));
  for (const l of lines(aeFirm?.addresses)) children.push(para(l, { align: AlignmentType.CENTER, size: 18 }));
  if (aeFirm?.email) children.push(para(`Email: ${aeFirm.email}`, { align: AlignmentType.CENTER, size: 18 }));
  children.push(new Paragraph({
    spacing: { after: 240 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '444444', space: 4 } },
    children: [],
  }));

  // Letter number (left) and date (right).
  children.push(new Paragraph({
    spacing: { after: 240 },
    tabStops: [{ type: TabStopType.RIGHT, position: 9020 }],
    children: [
      new TextRun({ text: `Letter No.: ${letter.letter_no || BLANK}`, bold: true, font: FONT, size: SIZE }),
      new TextRun({ text: `\tDate: ${formatDate(letter.letter_date)}`, bold: true, font: FONT, size: SIZE }),
    ],
  }));

  children.push(para('To,'));
  children.push(para(letter.to_name || BLANK, { bold: true }));
  const address = lines(letter.to_address);
  for (const l of address.length ? address : [BLANK]) children.push(para(l));
  children.push(para('', { spacingAfter: 120 }));

  if (letter.kind_attention) children.push(labelled('Kind Attn.:', letter.kind_attention));
  if (project?.name_of_work || project?.name) children.push(labelled('Project:', project.name_of_work || project.name));
  children.push(labelled('Sub.:', letter.subject, { bold: true }));
  if (references.length) {
    references.forEach((ref, i) => {
      children.push(new Paragraph({
        spacing: { after: 60, line: 264 },
        indent: { left: 1440, hanging: 1440 },
        tabStops: [{ type: TabStopType.LEFT, position: 1080 }, { type: TabStopType.LEFT, position: 1440 }],
        children: [
          new TextRun({ text: i === 0 ? 'Ref.:' : '', bold: true, font: FONT, size: SIZE }),
          new TextRun({ text: `\t${i + 1}.\t${ref.reference_text}`, font: FONT, size: SIZE }),
        ],
      }));
    });
    children.push(para('', { spacingAfter: 120 }));
  }

  children.push(para('Dear Sir,', { spacingAfter: 160 }));
  const paragraphs = String(body ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  paragraphs.forEach((p) => {
    children.push(new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { after: 160, line: 276 },
      children: p.split('\n').flatMap((line, i) => [
        ...(i ? [new TextRun({ break: 1, font: FONT, size: SIZE })] : []),
        new TextRun({ text: line, font: FONT, size: SIZE }),
      ]),
    }));
  });

  children.push(para('Thanking you,', { spacingAfter: 120, keepNext: true }));
  children.push(para('Yours faithfully,', { spacingAfter: 720, keepNext: true }));
  children.push(para(letter.signatory_name || BLANK, { bold: true, keepNext: true }));
  children.push(para(letter.signatory_designation || BLANK, { keepNext: true }));
  children.push(para(`For ${aeFirm?.name || BLANK}`, { spacingAfter: 240 }));

  const copies = lines(letter.copy_to).filter(Boolean);
  if (copies.length) {
    children.push(para('Copy to:', { bold: true }));
    copies.forEach((c, i) => children.push(para(`${i + 1}. ${c}`)));
  }

  const doc = new Document({
    creator: aeFirm?.name || 'AE Correspondence',
    title: letter.subject || 'Letter',
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [{
      properties: { page: { margin: { top: 1080, bottom: 1080, left: 1260, right: 1080 } } },
      headers: isIssued ? undefined : {
        default: new Header({ children: [para('DRAFT – NOT ISSUED', { bold: true, align: AlignmentType.RIGHT, size: 16 })] }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], font: FONT, size: 16 })],
          })],
        }),
      },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
