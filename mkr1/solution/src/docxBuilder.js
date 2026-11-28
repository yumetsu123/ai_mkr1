import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeightRule,
  HorizontalPositionRelativeFrom,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  TextWrappingType,
  VerticalAlign,
  VerticalPositionRelativeFrom,
  WidthType
} from "docx";

const FONT = "Times New Roman";
const STAMP_FONT = "ISOCPEUR";
const CODE_FONT = "Consolas";

const BODY_SIZE = 28;          
const LINE_SPACING = 360;      
const FIRST_LINE_INDENT = 709; 

const STAMP_WIDTH = 10960;
const STAMP_INDENT = -300;

const THICK = { style: BorderStyle.SINGLE, size: 18, color: "000000" }; 
const THIN = { style: BorderStyle.SINGLE, size: 8, color: "000000" };   
const NONE = { style: BorderStyle.NONE, size: 0, color: "auto" };       


const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

let cachedFramePng = null;
function getPageFramePng() {
  if (cachedFramePng) return cachedFramePng;
  const width = 1468;  
  const height = 2176; 
  const border = 6;    
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride + 1;
    if (y < border || y >= height - border) {
      for (let x = 0; x < width; x++) {
        raw[rowStart + x * 4 + 3] = 255;
      }
    } else {
      for (let x = 0; x < border; x++) {
        raw[rowStart + x * 4 + 3] = 255;
        raw[rowStart + (width - 1 - x) * 4 + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; 

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  cachedFramePng = Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
  return cachedFramePng;
}

function buildFrameHeader() {
  return new Header({
    children: [
      new Paragraph({
        spacing: { before: 0, after: 0, line: 10 },
        children: [
          new TextRun({ text: "", size: 2 }),
          new ImageRun({
            type: "png",
            data: getPageFramePng(),
            transformation: { width: 734, height: 1088 },
            floating: {
              zIndex: 0,
              behindDocument: true,
              allowOverlap: true,
              horizontalPosition: {
                relative: HorizontalPositionRelativeFrom.PAGE,
                offset: 610 * 635
              },
              verticalPosition: {
                relative: VerticalPositionRelativeFrom.PAGE,
                offset: 280 * 635
              },
              wrap: {
                type: TextWrappingType.NONE
              }
            },
            altText: { title: "Рамка ЄСКД", description: "Зовнішня рамка аркуша", name: "eskd_frame.png" }
          })
        ]
      })
    ]
  });
}

function fitStampFontSize(text, cellWidthDxa, maxHalfPts = 18, minHalfPts = 10) {
  const str = String(text ?? "").trim();
  if (!str) return maxHalfPts;

  let emWidth = 0;
  for (const ch of str) {
    if (" .,''’`-іІїЇlIi1".includes(ch)) emWidth += 0.28;
    else if ("геєзстьrtfj".includes(ch)) emWidth += 0.44;
    else if ("жмфшщюЖМФШЩЮДПНWMwm".includes(ch)) emWidth += 0.72;
    else if (/[А-ЯЄІЇҐA-Z]/.test(ch)) emWidth += 0.64;
    else emWidth += 0.52;
  }

  const usablePt = Math.max(20, (cellWidthDxa - 180) / 20);

  for (let halfPts = maxHalfPts; halfPts >= minHalfPts; halfPts--) {
    const pt = halfPts / 2;
    if (emWidth * pt <= usablePt) return halfPts;
  }
  return minHalfPts;
}

function cell(textOrRuns, widthDxa, opts = {}) {
  const cellFont = opts.font ?? STAMP_FONT;
  let paragraphs;
  if (Array.isArray(textOrRuns)) {
    paragraphs = [
      new Paragraph({
        alignment: opts.align ?? AlignmentType.CENTER,
        spacing: { before: 0, after: 0, line: 200 },
        children: textOrRuns
      })
    ];
  } else {
    const lines = String(textOrRuns ?? "").split("\n");
    paragraphs = lines.map(
      (line) =>
        new Paragraph({
          alignment: opts.align ?? AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: 200 },
          children: [
            new TextRun({
              text: line,
              font: cellFont,
              size: opts.size ?? 20,
              bold: !!opts.bold,
              italics: !!opts.italics
            })
          ]
        })
    );
  }

  return new TableCell({
    width: { size: widthDxa, type: WidthType.DXA },
    columnSpan: opts.colSpan,
    rowSpan: opts.rowSpan,
    verticalAlign: VerticalAlign.CENTER,
    borders: opts.borders ?? { top: THICK, bottom: THICK, left: THICK, right: THICK },
    margins: { top: 18, bottom: 18, left: 36, right: 36 },
    children: paragraphs
  });
}

function tinyTrailingParagraph() {
  return new Paragraph({
    spacing: { before: 0, after: 0, line: 10 },
    children: [new TextRun({ text: "", size: 2 })]
  });
}

function buildFirstPageStamp(meta) {
  const code = meta.docCode || `ДУ «Житомирська політехніка».26.121.05.000 – Лр${meta.labNumber}`;
  const groupLine = meta.stampGroup || `ФІКТ Гр. ${meta.group}`;
  const studentName = meta.studentShort || meta.student || "";
  const teacherName = meta.teacherShort || meta.teacher || "";

  const cols = [440, 580, 1380, 840, 600, 4120, 300, 300, 300, 900, 1200];
  const rowH = { value: 220, rule: HeightRule.ATLEAST };

  const bAllThick = { top: THICK, bottom: THICK, left: THICK, right: THICK };
  const bTopThickBotThin = { top: THICK, bottom: THIN, left: THICK, right: THICK };
  const bMidThinH = { top: THIN, bottom: THIN, left: THICK, right: THICK };
  const bTopThinBotThick = { top: THIN, bottom: THICK, left: THICK, right: THICK };

  const bLeftTopThickBotThin = { top: THICK, bottom: THIN, left: NONE, right: THICK };
  const bLeftMidThinH = { top: THIN, bottom: THIN, left: NONE, right: THICK };
  const bLeftTopThinBotThick = { top: THIN, bottom: THICK, left: NONE, right: THICK };
  const bLeftBottomCorner = { top: THIN, bottom: NONE, left: NONE, right: THICK };
  const bBottomMid = { top: THIN, bottom: NONE, left: THICK, right: THICK };
  const bBottomThickTop = { top: THICK, bottom: NONE, left: THICK, right: THICK };
  const bRightAllThick = { top: THICK, bottom: THICK, left: THICK, right: NONE };
  const bRightBottomCorner = { top: THICK, bottom: NONE, left: THICK, right: NONE };

  return new Footer({
    children: [
      new Table({
        width: { size: STAMP_WIDTH, type: WidthType.DXA },
        indent: { size: STAMP_INDENT, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: cols,
        borders: {
          top: THICK,
          bottom: NONE,
          left: NONE,
          right: NONE,
          insideHorizontal: THIN,
          insideVertical: THICK
        },
        rows: [
          new TableRow({
            height: rowH,
            children: [
              cell("", cols[0], { borders: bLeftTopThickBotThin }),
              cell("", cols[1], { borders: bTopThickBotThin }),
              cell("", cols[2], { borders: bTopThickBotThin }),
              cell("", cols[3], { borders: bTopThickBotThin }),
              cell("", cols[4], { borders: bTopThickBotThin }),
              cell(code, cols[5] + cols[6] + cols[7] + cols[8] + cols[9] + cols[10], {
                colSpan: 6,
                rowSpan: 3,
                font: STAMP_FONT,
                size: 25, 
                italics: true,
                borders: bRightAllThick
              })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("", cols[0], { borders: bLeftMidThinH }),
              cell("", cols[1], { borders: bMidThinH }),
              cell("", cols[2], { borders: bMidThinH }),
              cell("", cols[3], { borders: bMidThinH }),
              cell("", cols[4], { borders: bMidThinH })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Змн.", cols[0], { font: FONT, size: 18, italics: true, borders: bLeftTopThinBotThick }),
              cell("Арк.", cols[1], { font: FONT, size: 18, italics: true, borders: bTopThinBotThick }),
              cell("№ докум.", cols[2], { font: FONT, size: 18, italics: true, borders: bTopThinBotThick }),
              cell("Підпис", cols[3], { font: FONT, size: 18, italics: true, borders: bTopThinBotThick }),
              cell("Дата", cols[4], { font: FONT, size: 18, italics: true, borders: bTopThinBotThick })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Розроб.", cols[0] + cols[1], {
                colSpan: 2,
                size: 20,
                italics: true,
                align: AlignmentType.LEFT,
                borders: bLeftTopThickBotThin
              }),
              cell(studentName, cols[2], {
                font: FONT,
                size: fitStampFontSize(studentName, cols[2], 18),
                italics: true,
                align: AlignmentType.LEFT,
                borders: bTopThickBotThin
              }),
              cell("", cols[3], { borders: bTopThickBotThin }),
              cell("", cols[4], { borders: bTopThickBotThin }),
              cell("Звіт з\nлабораторної роботи", cols[5], {
                rowSpan: 5,
                font: FONT,
                size: 28,
                italics: false,
                borders: bBottomThickTop
              }),
              cell("Літ.", cols[6] + cols[7] + cols[8], { colSpan: 3, size: 20, italics: true, borders: bAllThick }),
              cell("Арк.", cols[9], { size: 20, italics: true, borders: bAllThick }),
              cell("Аркушів", cols[10], { size: 20, italics: true, borders: bRightAllThick })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Перевір.", cols[0] + cols[1], {
                colSpan: 2,
                size: 20,
                italics: true,
                align: AlignmentType.LEFT,
                borders: bLeftMidThinH
              }),
              cell(teacherName, cols[2], {
                font: FONT,
                size: fitStampFontSize(teacherName, cols[2], 18),
                italics: true,
                align: AlignmentType.LEFT,
                borders: bMidThinH
              }),
              cell("", cols[3], { borders: bMidThinH }),
              cell("", cols[4], { borders: bMidThinH }),
              cell("", cols[6], { borders: { top: THICK, bottom: THICK, left: THICK, right: THIN } }),
              cell("", cols[7], { borders: { top: THICK, bottom: THICK, left: THIN, right: THIN } }),
              cell("", cols[8], { borders: { top: THICK, bottom: THICK, left: THIN, right: THICK } }),
              cell([new TextRun({ children: [PageNumber.CURRENT], font: STAMP_FONT, size: 20, italics: true })], cols[9], {
                borders: bAllThick
              }),
              cell([new TextRun({ children: [PageNumber.TOTAL_PAGES], font: STAMP_FONT, size: 20, italics: true })], cols[10], {
                borders: bRightAllThick
              })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Керівник", cols[0] + cols[1], {
                colSpan: 2,
                size: 20,
                italics: true,
                align: AlignmentType.LEFT,
                borders: bLeftMidThinH
              }),
              cell("", cols[2], { borders: bMidThinH }),
              cell("", cols[3], { borders: bMidThinH }),
              cell("", cols[4], { borders: bMidThinH }),
              cell(groupLine, cols[6] + cols[7] + cols[8] + cols[9] + cols[10], {
                colSpan: 5,
                rowSpan: 3,
                font: STAMP_FONT,
                size: 28, 
                italics: true,
                borders: bRightBottomCorner
              })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Н. контр.", cols[0] + cols[1], {
                colSpan: 2,
                size: 20,
                italics: true,
                align: AlignmentType.LEFT,
                borders: bLeftMidThinH
              }),
              cell("", cols[2], { borders: bMidThinH }),
              cell("", cols[3], { borders: bMidThinH }),
              cell("", cols[4], { borders: bMidThinH })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Зав. каф.", cols[0] + cols[1], {
                colSpan: 2,
                size: 20,
                italics: true,
                align: AlignmentType.LEFT,
                borders: bLeftBottomCorner
              }),
              cell("", cols[2], { borders: bBottomMid }),
              cell("", cols[3], { borders: bBottomMid }),
              cell("", cols[4], { borders: bBottomMid })
            ]
          })
        ]
      }),
      tinyTrailingParagraph()
    ]
  });
}

function buildNextPagesStamp(meta) {
  const code = meta.docCode || `ДУ «Житомирська політехніка».26.121.05.000 – Лр${meta.labNumber}`;
  const studentName = meta.studentShort || meta.student || "";
  const teacherName = meta.teacherShort || meta.teacher || "";

  const cols = [440, 580, 1380, 840, 600, 6520, 600];
  const rowH = { value: 225, rule: HeightRule.ATLEAST };

  const bTopThickBotThin = { top: THICK, bottom: THIN, left: THICK, right: THICK };
  const bMidThinH = { top: THIN, bottom: THIN, left: THICK, right: THICK };

  const bLeftTopThickBotThin = { top: THICK, bottom: THIN, left: NONE, right: THICK };
  const bLeftMidThinH = { top: THIN, bottom: THIN, left: NONE, right: THICK };
  const bLeftBottomCorner = { top: THIN, bottom: NONE, left: NONE, right: THICK };
  const bBottomMid = { top: THIN, bottom: NONE, left: THICK, right: THICK };
  const bBottomThickTop = { top: THICK, bottom: NONE, left: THICK, right: THICK };
  const bRightAllThick = { top: THICK, bottom: THICK, left: THICK, right: NONE };
  const bRightBottomCorner = { top: THICK, bottom: NONE, left: THICK, right: NONE };

  return new Footer({
    children: [
      new Table({
        width: { size: STAMP_WIDTH, type: WidthType.DXA },
        indent: { size: STAMP_INDENT, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: cols,
        borders: {
          top: THICK,
          bottom: NONE,
          left: NONE,
          right: NONE,
          insideHorizontal: THIN,
          insideVertical: THICK
        },
        rows: [
          new TableRow({
            height: rowH,
            children: [
              cell("", cols[0], { borders: bLeftTopThickBotThin }),
              cell("", cols[1], { borders: bTopThickBotThin }),
              cell(studentName, cols[2], {
                font: FONT,
                size: fitStampFontSize(studentName, cols[2], 18),
                italics: true,
                borders: bTopThickBotThin
              }),
              cell("", cols[3], { borders: bTopThickBotThin }),
              cell("", cols[4], { borders: bTopThickBotThin }),
              cell(code, cols[5], { rowSpan: 3, font: STAMP_FONT, size: 25, italics: true, borders: bBottomThickTop }),
              cell("Арк.", cols[6], { font: STAMP_FONT, size: 20, italics: true, borders: bRightAllThick })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("", cols[0], { borders: bLeftMidThinH }),
              cell("", cols[1], { borders: bMidThinH }),
              cell(teacherName, cols[2], {
                font: FONT,
                size: fitStampFontSize(teacherName, cols[2], 18),
                italics: true,
                borders: bMidThinH
              }),
              cell("", cols[3], { borders: bMidThinH }),
              cell("", cols[4], { borders: bMidThinH }),
              cell([new TextRun({ children: [PageNumber.CURRENT], font: STAMP_FONT, size: 22, italics: true })], cols[6], {
                rowSpan: 2,
                borders: bRightBottomCorner
              })
            ]
          }),
          new TableRow({
            height: rowH,
            children: [
              cell("Змн.", cols[0], { font: FONT, size: 18, italics: true, borders: bLeftBottomCorner }),
              cell("Арк.", cols[1], { font: FONT, size: 18, italics: true, borders: bBottomMid }),
              cell("№ докум.", cols[2], { font: FONT, size: 18, italics: true, borders: bBottomMid }),
              cell("Підпис", cols[3], { font: FONT, size: 18, italics: true, borders: bBottomMid }),
              cell("Дата", cols[4], { font: FONT, size: 18, italics: true, borders: bBottomMid })
            ]
          })
        ]
      }),
      tinyTrailingParagraph()
    ]
  });
}

function heading(text, align = AlignmentType.LEFT) {
  return new Paragraph({
    alignment: align,
    spacing: { before: 200, after: 80, line: LINE_SPACING },
    keepNext: true,
    children: [new TextRun({ text, font: FONT, size: BODY_SIZE, bold: true })]
  });
}

function bodyPara(
  text,
  { boldPrefix = "", align = AlignmentType.JUSTIFIED, indent = FIRST_LINE_INDENT, size = BODY_SIZE } = {}
) {
  const children = [];
  if (boldPrefix) {
    children.push(new TextRun({ text: boldPrefix, font: FONT, size, bold: true }));
  }
  children.push(new TextRun({ text: String(text ?? ""), font: FONT, size }));
  return new Paragraph({
    alignment: align,
    indent: indent ? { firstLine: indent } : undefined,
    spacing: { before: 0, after: 80, line: LINE_SPACING },
    children
  });
}

function bulletPara(text, size = BODY_SIZE) {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    indent: { left: 960, hanging: 250 },
    spacing: { before: 0, after: 60, line: LINE_SPACING },
    children: [
      new TextRun({ text: "•  ", font: FONT, size }),
      new TextRun({ text: String(text ?? ""), font: FONT, size })
    ]
  });
}

function codeBlockParagraphs(title, content) {
  const lines = content.replaceAll("\r\n", "\n").split("\n");
  const out = [
    new Paragraph({
      spacing: { before: 120, after: 60, line: LINE_SPACING },
      keepNext: true,
      children: [new TextRun({ text: `Лістинг файлу ${title}:`, font: FONT, size: BODY_SIZE, italics: true })]
    })
  ];

  for (let i = 0; i < lines.length; i++) {
    out.push(
      new Paragraph({
        spacing: { before: i === 0 ? 60 : 0, after: i === lines.length - 1 ? 100 : 0, line: 220 },
        indent: { left: 160, right: 100 },
        shading: { type: ShadingType.CLEAR, fill: "F4F5F7", color: "auto" },
        border: {
          left: { style: BorderStyle.SINGLE, size: 12, color: "2B579A", space: 8 }
        },
        children: [
          new TextRun({
            text: lines[i] === "" ? " " : lines[i],
            font: CODE_FONT,
            size: 18
          })
        ]
      })
    );
  }
  return out;
}

function fitImage(width, height, maxWidth = 540, maxHeight = 350) {
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  return {
    width: Math.max(100, Math.round(width * scale)),
    height: Math.max(60, Math.round(height * scale))
  };
}

function renderScreenshotBlock(shot, figNum, caption, prefix, introText = "") {
  const dims = fitImage(shot.width, shot.height);
  const items = [];
  if (introText) {
    items.push(bodyPara(introText));
  }
  items.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 80, after: 40 },
      keepNext: true,
      children: [
        new ImageRun({
          type: shot.docxType,
          data: shot.buffer,
          transformation: dims,
          altText: { title: `${prefix} ${figNum}`, description: caption, name: shot.name }
        })
      ]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 20, after: 140, line: LINE_SPACING },
      children: [
        new TextRun({
          text: `${prefix} ${figNum}. ${caption}`,
          font: FONT,
          size: BODY_SIZE,
          bold: prefix === "Рисунок"
        })
      ]
    })
  );
  return items;
}

/** Шаблон 1: компактний практичний */
function buildCompactBody(ctx, report) {
  const { meta, codeFiles, screenshots } = ctx;
  const codeMap = new Map(codeFiles.map((f) => [f.relPath, f]));
  const shotMap = new Map(screenshots.map((s) => [s.relPath, s]));
  const captionMap = new Map(
    (Array.isArray(report.screenshots) ? report.screenshots : []).map((s) => [s.file, s])
  );
  const usedCode = new Set();
  const usedShots = new Set();
  let figNum = 1;

  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 80, after: 80, line: LINE_SPACING },
      children: [new TextRun({ text: `ЛАБОРАТОРНА РОБОТА № ${meta.labNumber}`, font: FONT, size: BODY_SIZE, bold: true })]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 160, line: LINE_SPACING },
      children: [new TextRun({ text: meta.topic, font: FONT, size: BODY_SIZE, bold: true })]
    }),
    bodyPara(report.goal, { boldPrefix: "Мета: " })
  ];

  if (Array.isArray(report.goalBullets) && report.goalBullets.length) {
    for (const b of report.goalBullets) {
      children.push(bulletPara(b));
    }
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 160, after: 100, line: LINE_SPACING },
      keepNext: true,
      children: [new TextRun({ text: "Хід роботи:", font: FONT, size: BODY_SIZE, bold: true })]
    })
  );

  const steps = Array.isArray(report.steps) ? report.steps : [];
  steps.forEach((step, idx) => {
    const taskTitle = step.title || `Виконання етапу ${idx + 1}`;
    children.push(bodyPara(taskTitle, { boldPrefix: `Завдання ${idx + 1}. ` }));
    if (step.description) {
      children.push(bodyPara(step.description));
    }

    if (Array.isArray(step.files)) {
      for (const filePath of step.files) {
        const found = codeMap.get(filePath);
        if (found && !usedCode.has(found.relPath)) {
          usedCode.add(found.relPath);
          children.push(...codeBlockParagraphs(found.relPath, found.content));
        }
      }
    }

    if (Array.isArray(step.screenshots)) {
      for (const shotPath of step.screenshots) {
        const foundShot = shotMap.get(shotPath);
        if (foundShot && !usedShots.has(foundShot.relPath)) {
          usedShots.add(foundShot.relPath);
          const aiInfo = captionMap.get(foundShot.relPath);
          const cap = aiInfo?.caption || foundShot.name.replace(/\.[^.]+$/, "").replaceAll("_", " ");
          children.push(...renderScreenshotBlock(foundShot, figNum++, cap, "Рис."));
        }
      }
    }
  });

  for (const f of codeFiles) {
    if (!usedCode.has(f.relPath)) {
      children.push(...codeBlockParagraphs(f.relPath, f.content));
    }
  }

  const remainingShots = screenshots.filter((s) => !usedShots.has(s.relPath));
  if (remainingShots.length) {
    children.push(
      new Paragraph({
        spacing: { before: 140, after: 80, line: LINE_SPACING },
        keepNext: true,
        children: [new TextRun({ text: "Результат виконання програми:", font: FONT, size: BODY_SIZE })]
      })
    );
    for (const shot of remainingShots) {
      const aiInfo = captionMap.get(shot.relPath);
      const cap = aiInfo?.caption || shot.name.replace(/\.[^.]+$/, "").replaceAll("_", " ");
      children.push(...renderScreenshotBlock(shot, figNum++, cap, "Рис."));
    }
  }

  if (Array.isArray(report.qa) && report.qa.length) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 160, after: 100, line: LINE_SPACING },
        keepNext: true,
        children: [new TextRun({ text: "Відповіді на контрольні запитання:", font: FONT, size: BODY_SIZE, bold: true })]
      })
    );
    report.qa.forEach((item, idx) => {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 40, line: LINE_SPACING },
          keepNext: true,
          children: [new TextRun({ text: `${idx + 1}. ${item.question}`, font: FONT, size: BODY_SIZE, bold: true })]
        })
      );
      children.push(bodyPara(item.answer));
    });
  }

  children.push(bodyPara(report.conclusions, { boldPrefix: "Висновок: " }));

  return children;
}

/** Шаблон 2: повний академічний (8 розділів) */
function buildAcademicBody(ctx, report) {
  const { meta, codeFiles, screenshots } = ctx;
  const codeMap = new Map(codeFiles.map((f) => [f.relPath, f]));
  const usedCodeFiles = new Set();

  const children = [];

  const headerLines = [
    { text: meta.university || "ДЕРЖАВНИЙ УНІВЕРСИТЕТ «ЖИТОМИРСЬКА ПОЛІТЕХНІКА»", bold: true, size: BODY_SIZE, color: "1F4E79" },
    { text: meta.faculty || "Факультет інформаційно-комп'ютерних технологій", size: 24 },
    { text: meta.department || "Кафедра інженерії програмного забезпечення", size: 24 },
    { text: meta.specialty || "Спеціальність: F2 (121) «Інженерія програмного забезпечення»", italics: true, size: 22 },
    { text: `Дисципліна: «${meta.discipline}»`, bold: true, size: BODY_SIZE }
  ];

  for (const h of headerLines) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 40, line: 276 },
        children: [new TextRun({ text: h.text, font: FONT, size: h.size, bold: !!h.bold, italics: !!h.italics, color: h.color })]
      })
    );
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 140, after: 40, line: LINE_SPACING },
      children: [new TextRun({ text: `Лабораторна робота № ${meta.labNumber}`, font: FONT, size: 30, bold: true })]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 140, line: LINE_SPACING },
      children: [new TextRun({ text: `Тема: «${meta.topic}»`, font: FONT, size: BODY_SIZE, bold: true, color: "2E4053" })]
    })
  );

  const metaRows = [
    ["Студент: ", meta.student],
    ["Група: ", meta.group],
    ...(meta.variant ? [["Варіант: ", String(meta.variant)]] : [])
  ];
  for (const [label, val] of metaRows) {
    children.push(bodyPara(val, { boldPrefix: label, align: AlignmentType.LEFT, indent: 0 }));
  }

  children.push(heading("1. Мета роботи"));
  children.push(bodyPara(report.goal));

  if (Array.isArray(report.tasks) && report.tasks.length) {
    children.push(heading(`2. Індивідуальне завдання${meta.variant ? ` (Варіант № ${meta.variant})` : ""}`));
    report.tasks.forEach((t, idx) => {
      children.push(bodyPara(t, { boldPrefix: `2.${idx + 1}. ` }));
    });
  }

  if (report.theory) {
    children.push(heading("3. Короткі теоретичні відомості та архітектурне обґрунтування"));
    for (const p of String(report.theory).split(/\n\n+/)) {
      if (p.trim()) children.push(bodyPara(p.trim()));
    }
  }

  children.push(heading("4. Хід виконання роботи"));
  const steps = Array.isArray(report.steps) ? report.steps : [];
  steps.forEach((step, idx) => {
    children.push(bodyPara(step.description, { boldPrefix: `Крок ${idx + 1}. ${step.title}. ` }));
    if (Array.isArray(step.files)) {
      for (const filePath of step.files) {
        const found = codeMap.get(filePath);
        if (found && !usedCodeFiles.has(found.relPath)) {
          usedCodeFiles.add(found.relPath);
          children.push(...codeBlockParagraphs(found.relPath, found.content));
        }
      }
    }
  });

  for (const f of codeFiles) {
    if (!usedCodeFiles.has(f.relPath)) {
      children.push(...codeBlockParagraphs(f.relPath, f.content));
    }
  }

  if (screenshots.length) {
    children.push(heading("5. Результати виконання та верифікація"));
    const captionMap = new Map(
      (Array.isArray(report.screenshots) ? report.screenshots : []).map((s) => [s.file, s])
    );

    screenshots.forEach((shot, idx) => {
      const figNum = idx + 1;
      const aiInfo = captionMap.get(shot.relPath);
      const intro = aiInfo?.intro || `Результат виконання перевірено експериментально та наведено на рисунку ${figNum}.`;
      const caption = aiInfo?.caption || shot.name.replace(/\.[^.]+$/, "").replaceAll("_", " ");
      children.push(...renderScreenshotBlock(shot, figNum, caption, "Рисунок", intro));
    });
  }

  let sectionNum = screenshots.length ? 6 : 5;
  if (Array.isArray(report.qa) && report.qa.length) {
    children.push(heading(`${sectionNum}. Відповіді на контрольні запитання`));
    sectionNum++;
    report.qa.forEach((item, idx) => {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 40, line: LINE_SPACING },
          keepNext: true,
          children: [new TextRun({ text: `${idx + 1}. ${item.question}`, font: FONT, size: BODY_SIZE, bold: true })]
        })
      );
      children.push(bodyPara(item.answer));
    });
  }

  children.push(heading(`${sectionNum}. Висновки`));
  sectionNum++;
  for (const p of String(report.conclusions || "").split(/\n+/)) {
    if (p.trim()) children.push(bodyPara(p.trim()));
  }

  if (Array.isArray(report.references) && report.references.length) {
    children.push(heading(`${sectionNum}. Список використаних джерел`));
    report.references.forEach((ref, idx) => {
      children.push(bodyPara(`${idx + 1}. ${ref}`, { align: AlignmentType.LEFT, indent: 0 }));
    });
  }

  return children;
}

export async function buildDocxReport(ctx, report, outputPath, template = "academic") {
  const normalized = String(template || ctx.meta.template || "academic").toLowerCase();
  const isCompact = normalized === "nodejs" || normalized === "compact" || normalized === "tasks";

  const children = isCompact ? buildCompactBody(ctx, report) : buildAcademicBody(ctx, report);
  const frameHeader = buildFrameHeader();

  const doc = new Document({
    sections: [
      {
        properties: {
          titlePage: true,
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 620, right: 560, bottom: 2250, left: 900, header: 140, footer: 245 }
          }
        },
        headers: {
          first: frameHeader,
          default: frameHeader
        },
        footers: {
          first: buildFirstPageStamp(ctx.meta),
          default: buildNextPagesStamp(ctx.meta)
        },
        children
      }
    ]
  });

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  const buffer = await Packer.toBuffer(doc);
  fs.writeFileSync(outputPath, buffer);
  return { bytes: buffer.length, templateUsed: isCompact ? "compact" : "academic" };
}
