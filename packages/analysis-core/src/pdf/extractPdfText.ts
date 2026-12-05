import { getPdfFacts } from "./facts.js";

// AI receives text with physical page markers, never PDF geometry or images.
export const extractPdfText = async (file: File): Promise<string> => {
  const facts = await getPdfFacts(file);
  if (!facts.hasText)
    throw new Error(
      `No extractable text in ${file.name}; OCR is required for scanned PDFs`,
    );
  return facts.text;
};
