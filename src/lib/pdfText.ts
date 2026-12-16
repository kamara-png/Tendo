/**
 * Minimal, dependency-light PDF text extraction for imported notes.
 *
 * Scanned/image-only PDFs yield no text (no OCR) — callers must fall back to
 * keeping the PDF as a plain attachment. This is intentionally a best-effort
 * extractor for the common case: FlateDecode content streams with Tj/TJ text.
 */
import { inflateSync, unzlibSync } from "fflate";

const MAX_EXTRACTED_CHARS = 100_000;

/** Decode bytes to a latin1 (binary) string without blowing the stack. */
export function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(
      null,
      Array.from(bytes.subarray(i, i + CHUNK)),
    );
  }
  return out;
}

/** Encode a latin1 string back to bytes. */
export function latin1ToBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

const unescapePdfString = (raw: string): string => {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    switch (next) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "(":
      case ")":
      case "\\":
        out += next;
        break;
      default:
        if (next >= "0" && next <= "7") {
          let octal = next;
          for (let j = 0; j < 2; j += 1) {
            const c = raw[i + 1];
            if (c !== undefined && c >= "0" && c <= "7") {
              octal += c;
              i += 1;
            } else break;
          }
          out += String.fromCharCode(parseInt(octal, 8) & 0xff);
        } else {
          out += next;
        }
        break;
    }
  }
  return out;
};

const hexToText = (hex: string): string => {
  const clean = hex.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (!Number.isNaN(code)) out += String.fromCharCode(code);
  }
  // Strip the NUL padding that UTF-16BE hex strings often carry.
  return out.replace(/\u0000/g, "");
};

type Token = { type: "string" | "array" | "op" | "other"; value: string };

const tokenizeContent = (content: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (ch === "(") {
      // Literal string, allowing nested balanced parens.
      let depth = 1;
      let raw = "";
      i += 1;
      while (i < content.length && depth > 0) {
        const c = content[i];
        if (c === "\\") {
          raw += c;
          if (i + 1 < content.length) raw += content[i + 1];
          i += 2;
          continue;
        }
        if (c === "(") depth += 1;
        else if (c === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        raw += c;
        i += 1;
      }
      tokens.push({ type: "string", value: unescapePdfString(raw) });
      continue;
    }
    if (ch === "<" && content[i + 1] !== "<") {
      const end = content.indexOf(">", i + 1);
      if (end === -1) break;
      tokens.push({ type: "string", value: hexToText(content.slice(i + 1, end)) });
      i = end + 1;
      continue;
    }
    if (ch === "[") {
      const end = content.indexOf("]", i + 1);
      if (end === -1) break;
      tokens.push({ type: "array", value: content.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (ch === "'") {
      tokens.push({ type: "op", value: "'" });
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    // Bare word (operator or number/name we can ignore).
    let word = "";
    while (i < content.length && !/[\s()\[\]<>'"]/.test(content[i])) {
      word += content[i];
      i += 1;
    }
    if (word) tokens.push({ type: "op", value: word });
    else i += 1;
  }
  return tokens;
};

/** Pull readable text out of one decoded content stream. */
export function extractTextFromContentStream(content: string): string {
  const tokens = tokenizeContent(content);
  const parts: string[] = [];
  const pushText = (text: string) => {
    if (text) parts.push(text);
  };

  for (let idx = 0; idx < tokens.length; idx += 1) {
    const token = tokens[idx];
    if (token.type === "op") {
      if (token.value === "Tj" || token.value === "'") {
        const prev = tokens[idx - 1];
        if (token.value === "'") parts.push("\n");
        if (prev?.type === "string") pushText(prev.value);
      } else if (token.value === "TJ") {
        const prev = tokens[idx - 1];
        if (prev?.type === "array") {
          for (const inner of tokenizeContent(prev.value)) {
            if (inner.type === "string") pushText(inner.value);
          }
        }
      } else if (token.value === "T*" || token.value === "Td" || token.value === "TD") {
        parts.push("\n");
      }
      continue;
    }
  }

  return parts
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ ]{2,}/g, " ")
    .trim();
}

const tryInflate = (bytes: Uint8Array): Uint8Array | null => {
  // PDF FlateDecode is zlib-wrapped; try that first, then raw DEFLATE.
  // Trailing EOL before "endstream" is not part of the data — trim it too.
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 10 || bytes[end - 1] === 13)) end -= 1;
  const data = end === bytes.length ? bytes : bytes.subarray(0, end);
  for (const attempt of [unzlibSync, inflateSync]) {
    try {
      return attempt(data);
    } catch {
      // try the next decoder
    }
  }
  return null;
};

export type PdfExtraction = {
  text: string;
  pageCount: number;
};

/** Extract text + approximate page count from raw PDF bytes. */
export function extractPdfText(bytes: Uint8Array): PdfExtraction {
  const raw = bytesToLatin1(bytes);
  const pageCount = (
    raw.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []
  ).length;

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < raw.length && chunks.join("").length < MAX_EXTRACTED_CHARS) {
    const streamStart = raw.indexOf("stream", cursor);
    if (streamStart === -1) break;
    let dataStart = streamStart + "stream".length;
    // Stream data starts after CRLF or LF.
    if (raw[dataStart] === "\r") dataStart += 1;
    if (raw[dataStart] === "\n") dataStart += 1;
    const streamEnd = raw.indexOf("endstream", dataStart);
    if (streamEnd === -1) break;

    const dict = raw.lastIndexOf("<<", streamStart);
    const header = dict === -1 ? "" : raw.slice(dict, streamStart);
    const isFlate = /FlateDecode/.test(header);

    let decoded: string | null = null;
    const streamBytes = latin1ToBytes(raw.slice(dataStart, streamEnd));
    if (isFlate) {
      const inflated = tryInflate(streamBytes);
      if (inflated) decoded = bytesToLatin1(inflated);
    }
    if (decoded === null) {
      // Uncompressed stream (or header was missing): use bytes as-is, but
      // only treat it as content when it looks like PDF operators.
      const asText = raw.slice(dataStart, streamEnd);
      if (/BT[\s\S]*?(Tj|TJ)/.test(asText)) decoded = asText;
    }

    if (decoded !== null && /(Tj|TJ|')/.test(decoded)) {
      const text = extractTextFromContentStream(decoded);
      if (text) chunks.push(text);
    }
    cursor = streamEnd + "endstream".length;
  }

  return {
    text: chunks.join("\n\n").slice(0, MAX_EXTRACTED_CHARS).trim(),
    pageCount,
  };
}
