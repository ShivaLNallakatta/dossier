import { PaperSize } from "@/generated/prisma/enums";
import type { DocumentLabels } from "@/lib/document-labels";
import type { ResumeContent } from "@/lib/resume-content";

import { zip } from "./zip";

// A resume as a Word document (.docx): the same content as the PDF, in one
// plain column with real headings, bullets and a right-aligned date tab, so
// it can be edited in Word or Google Docs and reads cleanly in applicant
// tracking systems. Themes are a PDF matter; this keeps to one neat style.

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 doesn't allow.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/** Publications keep **bold** and *italic* as written; Word gets them as plain words. */
const unmark = (text: string) => text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/\*(.+?)\*/g, "$1");

type Run = { text: string; bold?: boolean; italic?: boolean; color?: string; size?: number };

function run({ text, bold, italic, color, size }: Run): string {
  const props = [bold && "<w:b/>", italic && "<w:i/>", color && `<w:color w:val="${color}"/>`, size && `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`]
    .filter(Boolean)
    .join("");
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
}

const TAB = "<w:r><w:tab/></w:r>";

function paragraph(runs: string, { style, keepNext, tabAt, after }: { style?: string; keepNext?: boolean; tabAt?: number; after?: number } = {}): string {
  const props = [
    style && `<w:pStyle w:val="${style}"/>`,
    keepNext && "<w:keepNext/>",
    tabAt && `<w:tabs><w:tab w:val="right" w:pos="${tabAt}"/></w:tabs>`,
    after !== undefined && `<w:spacing w:after="${after}"/>`,
  ]
    .filter(Boolean)
    .join("");
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${runs}</w:p>`;
}

const MUTED = "555555";

/** The page in twips (1/1440 inch), with 0.6-inch margins. */
function page(paper: PaperSize) {
  const [width, height] = paper === PaperSize.A4 ? [11906, 16838] : [12240, 15840];
  const margin = 864;
  return { width, height, margin, text: width - 2 * margin };
}

/** The resume's body XML: header, then each section with content, as the PDF orders them. */
function body(content: ResumeContent, labels: DocumentLabels, textWidth: number): string {
  const parts: string[] = [];
  const heading = (title: string) => parts.push(paragraph(run({ text: title.toUpperCase() }), { style: "Heading1" }));
  const bullets = (items: readonly string[]) => items.forEach((item) => parts.push(paragraph(run({ text: item }), { style: "ListBullet" })));
  const entryHead = (title: string, at: string, dates: string) =>
    parts.push(
      paragraph([run({ text: title, bold: true }), at && run({ text: `  ·  ${at}`, color: MUTED }), dates && TAB, dates && run({ text: dates, color: MUTED })].filter(Boolean).join(""), {
        style: "EntryHead",
        keepNext: true,
        tabAt: textWidth,
      }),
    );
  const skillsLine = (skills: readonly string[]) =>
    skills.length > 0 && parts.push(paragraph(run({ text: `${labels.skills} · `, bold: true }) + run({ text: skills.join(", ") }), { style: "EntrySkills" }));

  parts.push(paragraph(run({ text: content.name }), { style: "Title" }));
  if (content.headline) parts.push(paragraph(run({ text: content.headline }), { style: "Subtitle" }));
  if (content.contacts.length > 0) parts.push(paragraph(run({ text: content.contacts.join("  ·  "), color: MUTED }), { style: "Contact" }));

  if (content.summary) {
    heading(labels.profile);
    parts.push(paragraph(run({ text: content.summary })));
  }
  if (content.experience.length > 0) {
    heading(labels.experience);
    for (const role of content.experience) {
      entryHead(role.role, [role.company, role.location].filter(Boolean).join(", "), role.dates);
      if (role.descriptor) parts.push(paragraph(run({ text: role.descriptor, italic: true, color: MUTED }), { after: 40 }));
      bullets(role.bullets);
      skillsLine(role.skills);
    }
  }
  if (content.projects.length > 0) {
    heading(labels.projects);
    for (const project of content.projects) {
      entryHead(project.name, project.link, project.dates);
      bullets(project.bullets);
      skillsLine(project.skills);
    }
  }
  if (content.skills) {
    heading(labels.skills);
    parts.push(paragraph(run({ text: content.skills })));
  }
  if (content.education.length > 0) {
    heading(labels.education);
    for (const entry of content.education) {
      entryHead(entry.degree, entry.school, entry.dates);
      if (entry.notes) parts.push(paragraph(run({ text: entry.notes, color: MUTED })));
    }
  }
  if (content.publications.length > 0) {
    heading(labels.publications);
    for (const publication of content.publications) {
      parts.push(paragraph(run({ text: unmark(publication.citation) }) + (publication.link ? run({ text: `  ${publication.link}`, color: MUTED }) : "")));
    }
  }
  if (content.languages) {
    heading(labels.languages);
    parts.push(paragraph(run({ text: content.languages })));
  }
  if (content.references.length > 0) {
    heading(labels.references);
    for (const reference of content.references) {
      parts.push(
        paragraph(
          run({ text: reference.name, bold: true }) +
            (reference.role ? run({ text: `, ${reference.role}` }) : "") +
            (reference.contact ? run({ text: `  ·  ${reference.contact}`, color: MUTED }) : ""),
        ),
      );
    }
  }
  return parts.join("");
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="1A1A1A"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="20"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="20"/></w:pPr><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Contact"><w:name w:val="Contact"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="999999"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:spacing w:val="12"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="EntryHead"><w:name w:val="Entry Head"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="40"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="EntrySkills"><w:name w:val="Entry Skills"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="20" w:after="80"/></w:pPr><w:rPr><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/><w:ind w:left="360" w:hanging="230"/></w:pPr></w:style>
</w:styles>`;

const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="230"/></w:pPr></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

const DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>`;

/** A resume as the bytes of a .docx file. */
export function resumeDocx(content: ResumeContent, labels: DocumentLabels, paper: PaperSize, title: string): Uint8Array {
  const size = page(paper);
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body(content, labels, size.text)}<w:sectPr><w:pgSz w:w="${size.width}" w:h="${size.height}"/><w:pgMar w:top="${size.margin}" w:right="${size.margin}" w:bottom="${size.margin}" w:left="${size.margin}" w:header="432" w:footer="432" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(title)}</dc:title><dc:creator>${escape(content.name)}</dc:creator></cp:coreProperties>`;
  return zip([
    { name: "[Content_Types].xml", data: CONTENT_TYPES },
    { name: "_rels/.rels", data: ROOT_RELS },
    { name: "docProps/core.xml", data: core },
    { name: "word/_rels/document.xml.rels", data: DOCUMENT_RELS },
    { name: "word/document.xml", data: document },
    { name: "word/styles.xml", data: STYLES },
    { name: "word/numbering.xml", data: NUMBERING },
  ]);
}
