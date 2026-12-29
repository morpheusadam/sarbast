/**
 * A PDF made of page pictures. The browser draws the text on a canvas, so Persian and Kurdish are
 * shaped and ordered correctly without shipping a PDF library or fonts.
 */
export interface PagePicture {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

const A4 = { width: 595, height: 842 };

export function picturesToPdf(pages: readonly PagePicture[]): Uint8Array<ArrayBuffer> {
  const encode = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encode.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (body: () => void) => {
    offsets.push(length);
    push(`${offsets.length} 0 obj\n`);
    body();
    push("\nendobj\n");
  };
  // objects: 1 catalog, 2 page tree, then page + content + picture for every page
  const pageId = (i: number) => 3 + i * 3;
  push("%PDF-1.4\n");
  object(() => push("<< /Type /Catalog /Pages 2 0 R >>"));
  object(() =>
    push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`),
  );
  pages.forEach((p, i) => {
    const id = pageId(i);
    const scale = Math.min(A4.width / p.width, A4.height / p.height);
    const w = p.width * scale;
    const h = p.height * scale;
    const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 ${(A4.height - h).toFixed(2)} cm /P Do Q`;
    object(() =>
      push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Contents ${id + 1} 0 R /Resources << /XObject << /P ${id + 2} 0 R >> >> >>`,
      ),
    );
    object(() => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    object(() => {
      push(
        `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
      );
      push(p.jpeg);
      push("\nendstream");
    });
  });
  const table = length;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const at of offsets) push(`${String(at).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** A table on A4 pages: the first column of a row sits at the reading side. */
export interface Sheet {
  title: readonly string[];
  head: readonly string[];
  rows: readonly (readonly string[])[];
  foot: readonly string[];
  rtl: boolean;
  font: string;
}

const PAGE = { width: 1240, height: 1754, margin: 70, line: 44 };

export async function sheetToPdf(sheet: Sheet): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE.width;
  canvas.height = PAGE.height;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("canvas");
  const inner = PAGE.width - 2 * PAGE.margin;
  const cell = inner / sheet.head.length;
  const pages: PagePicture[] = [];
  let y = 0;

  const blank = () => {
    c.fillStyle = "#fff";
    c.fillRect(0, 0, PAGE.width, PAGE.height);
    c.fillStyle = "#000";
    c.direction = sheet.rtl ? "rtl" : "ltr";
    c.textAlign = "start";
    y = PAGE.margin + PAGE.line;
  };
  const edge = (offset: number) => (sheet.rtl ? PAGE.width - PAGE.margin - offset : PAGE.margin + offset);
  const text = (value: string, column: number, width: number) => c.fillText(value, edge(column * cell), y, width - 12);
  const row = (values: readonly string[], bold: boolean) => {
    c.font = `${bold ? "bold " : ""}22px ${sheet.font}`;
    values.forEach((v, i) => text(v, i, cell));
    y += PAGE.line;
  };
  const keep = async () => {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
    if (!blob) throw new Error("canvas");
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: PAGE.width, height: PAGE.height });
  };

  await document.fonts.ready;
  blank();
  for (const [i, line] of sheet.title.entries()) {
    c.font = `${i === 0 ? "bold 34px" : "24px"} ${sheet.font}`;
    c.fillText(line, edge(0), y, inner);
    y += PAGE.line;
  }
  y += PAGE.line / 2;
  row(sheet.head, true);
  for (const values of sheet.rows) {
    if (y > PAGE.height - PAGE.margin) {
      await keep();
      blank();
      row(sheet.head, true);
    }
    row(values, false);
  }
  if (y > PAGE.height - PAGE.margin) {
    await keep();
    blank();
  }
  row(sheet.foot, true);
  await keep();
  return picturesToPdf(pages);
}

/** Hands the file to the device's share sheet where it takes files, else saves it. */
export async function shareOrSave(bytes: Uint8Array<ArrayBuffer>, name: string, text: string): Promise<void> {
  const file = new File([bytes], name, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
