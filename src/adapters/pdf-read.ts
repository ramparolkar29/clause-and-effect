import { extractText, getDocumentProxy, getMeta } from 'unpdf';

export interface PdfDocumentText {
  pages: string[];
  title: string | null;
}

/** Text layer, one string per page. Line breaks are kept; spacing is normalised. */
export async function readPdfDocument(bytes: Uint8Array): Promise<PdfDocumentText> {
  const doc = await getDocumentProxy(bytes);
  const meta = (await getMeta(doc).catch(() => null)) as
    | { info?: { Title?: unknown } }
    | null;
  const { text } = await extractText(doc, { mergePages: false });
  const raw = Array.isArray(text) ? text : [text];
  const pages = raw.map((page) =>
    page
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter((line) => line.length > 0)
      .join('\n'),
  );
  const title = typeof meta?.info?.Title === 'string' ? meta.info.Title.trim() : null;
  return { pages, title: title || null };
}
