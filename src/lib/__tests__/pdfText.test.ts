import { zlibSync } from "fflate";
import {
  extractPdfText,
  extractTextFromContentStream,
  latin1ToBytes,
} from "../pdfText";

/** Build a tiny one-page PDF with a FlateDecode content stream. */
function buildPdf(contentStream: string): Uint8Array {
  const compressed = zlibSync(latin1ToBytes(contentStream));
  const streamText = String.fromCharCode.apply(
    null,
    Array.from(compressed),
  );
  const pdf = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj",
    `4 0 obj << /Length ${compressed.length} /Filter /FlateDecode >> stream\n${streamText}\nendstream endobj`,
    "trailer << /Root 1 0 R >>",
    "%%EOF",
  ].join("\n");
  return latin1ToBytes(pdf);
}

describe("extractTextFromContentStream", () => {
  it("extracts Tj strings with escapes", () => {
    const text = extractTextFromContentStream(
      "BT (Hello \\(World\\)) Tj ET",
    );
    expect(text).toContain("Hello (World)");
  });

  it("extracts TJ arrays and line breaks", () => {
    const text = extractTextFromContentStream(
      "BT [(Second) 120 (line)] TJ T* (Next) Tj ET",
    );
    expect(text).toContain("Second");
    expect(text).toContain("line");
    expect(text).toContain("Next");
  });
});

describe("extractPdfText", () => {
  it("inflates FlateDecode streams and counts pages", () => {
    const bytes = buildPdf(
      "BT /F1 12 Tf 72 720 Td (Hello PDF) Tj ET",
    );
    const result = extractPdfText(bytes);
    expect(result.text).toContain("Hello PDF");
    expect(result.pageCount).toBe(1);
  });

  it("returns empty text (not a crash) for non-PDF bytes", () => {
    const result = extractPdfText(latin1ToBytes("not a pdf at all"));
    expect(result.text).toBe("");
    expect(result.pageCount).toBe(0);
  });
});
