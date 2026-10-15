import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { resolveModule } from "../runtime/resolveModule.js";

// Only text leaves the backend. Page markers refer to physical PDF pages.
export const extractPdfText = async (file: File): Promise<string> => {
  const loadingTask = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    standardFontDataUrl: path.join(
      path.dirname(resolveModule("pdfjs-dist/package.json")),
      "standard_fonts/",
    ),
  });

  const pdf = await loadingTask.promise;

  try {
    const pages: string[] = [];

    let hasText = false;

    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const fragments: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        if (item.str.trim()) hasText = true;
        fragments.push(item.str, item.hasEOL ? "\n" : " ");
      }
      const text = fragments.join("").trim();
      pages.push(
        `[PDF page ${number}]\n${text || "[No extractable text on this page]"}`,
      );
      page.cleanup();
    }

    if (!hasText)
      throw new Error(
        `No extractable text in ${file.name}; OCR is required for scanned PDFs`,
      );

    return pages.join("\n\n");
  } finally {
    await loadingTask.destroy();
  }
};
