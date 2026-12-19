/**
 * Google Keep-style rich-text operations for the notes editor.
 *
 * Storage stays the existing markdown-ish string in `Note.body`, so old
 * plain-text notes keep opening unchanged and formatting survives a
 * close/reopen with no migration. The editor is a plain TextInput showing
 * that source; the toolbar reworks below implement toggle semantics on top
 * of it (the same code paths a Tiptap-style `toggleBold`/`isActive` pair
 * would drive, without adding a native WebView editor or changing the UI).
 *
 * Marker syntax (also understood by the preview renderer):
 *   bold **text**, italic *text*, underline <u>text</u>, strike ~~text~~
 *   "# " / "## " headings, "- " bullets, "1. " numbered, "- [ ] " tasks
 *
 * Core rules implemented here:
 *  - Selection: one tap wraps the whole selection, a second tap unwraps it.
 *    Mixed selections show inactive and one tap makes everything active.
 *  - Collapsed cursor: the *pending* marks (kept by the editor component,
 *    applied by `transformTextChange`) format what is typed next, survive
 *    Enter, and stay on until toggled off. `closeMarkAtCursor` stops text
 *    typed after toggling off from falling back inside the old markers.
 *  - Button active state is always derived from the text + selection via
 *    `marksAt` / `marksForSelection` / `blockStateForSelection`, never from
 *    a hand-kept flag that can drift from the cursor position.
 */

export type InlineMark = "bold" | "italic" | "underline" | "strike";

export type TextSelection = { start: number; end: number };

export type BlockKind =
  | "plain"
  | "heading"
  | "bullet"
  | "numbered"
  | "task";

export const INLINE_ORDER: InlineMark[] = [
  "bold",
  "italic",
  "underline",
  "strike",
];

export const INLINE_MARKERS: Record<InlineMark, { before: string; after: string }> = {
  bold: { before: "**", after: "**" },
  italic: { before: "*", after: "*" },
  underline: { before: "<u>", after: "</u>" },
  strike: { before: "~~", after: "~~" },
};

export type InlineToken = {
  mark: InlineMark;
  start: number;
  end: number;
  token: string;
};

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

/**
 * Scan for inline marker tokens. `**` / `~~` / `<u>` / `</u>` are unambiguous;
 * a single `*` only counts when it can open (next char is not space) or close
 * (previous char is not space), so bullet "* item" and sums like "2 * 3"
 * are not mistaken for italics.
 */
export function tokenizeInlineMarkers(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("</u>", i)) {
      tokens.push({ mark: "underline", start: i, end: i + 4, token: "</u>" });
      i += 4;
    } else if (text.startsWith("<u>", i)) {
      tokens.push({ mark: "underline", start: i, end: i + 3, token: "<u>" });
      i += 3;
    } else if (text.startsWith("**", i)) {
      tokens.push({ mark: "bold", start: i, end: i + 2, token: "**" });
      i += 2;
    } else if (text.startsWith("~~", i)) {
      tokens.push({ mark: "strike", start: i, end: i + 2, token: "~~" });
      i += 2;
    } else if (text[i] === "*") {
      const prev = i > 0 ? text[i - 1] : undefined;
      const next = i + 1 < text.length ? text[i + 1] : undefined;
      if (!isSpace(next) || !isSpace(prev)) {
        tokens.push({ mark: "italic", start: i, end: i + 1, token: "*" });
      }
      i += 1;
    } else {
      i += 1;
    }
  }
  return tokens;
}

type MarkInterval = {
  open: InlineToken | null;
  close: InlineToken | null;
  contentStart: number;
  contentEnd: number;
};

/** Pair toggle tokens for one mark into [open, close] content intervals. */
function markIntervals(text: string, mark: InlineMark): MarkInterval[] {
  const intervals: MarkInterval[] = [];
  let open: InlineToken | null = null;
  for (const token of tokenizeInlineMarkers(text)) {
    if (token.mark !== mark) continue;
    // <u> and </u> are distinct; the other marks toggle.
    const isClose =
      mark === "underline" ? token.token === "</u>" : open !== null;
    if (!isClose && open === null) {
      open = token;
    } else if (isClose && open !== null) {
      intervals.push({
        open,
        close: token,
        contentStart: open.end,
        contentEnd: token.start,
      });
      open = null;
    } else if (isClose) {
      // Stray closing marker with no open: treat as an empty interval end.
      intervals.push({ open: null, close: token, contentStart: token.start, contentEnd: token.start });
    }
  }
  if (open) {
    intervals.push({ open, close: null, contentStart: open.end, contentEnd: text.length });
  }
  return intervals;
}

/** Marks active at a collapsed cursor (markers fully before the cursor toggle). */
export function marksAt(text: string, pos: number): InlineMark[] {
  const active = new Set<InlineMark>();
  for (const token of tokenizeInlineMarkers(text)) {
    if (token.end > pos) break;
    if (active.has(token.mark) && token.mark !== "underline") active.delete(token.mark);
    else if (active.has(token.mark) && token.token === "</u>") active.delete(token.mark);
    else active.add(token.mark);
  }
  return INLINE_ORDER.filter((m) => active.has(m));
}

/**
 * Marks that cover the *whole* selection. Marker characters themselves are
 * not content, so selecting "**word**" still counts as fully bold, while a
 * mixed selection reports the mark inactive (one tap then applies it to all).
 */
export function marksForSelection(text: string, sel: TextSelection): InlineMark[] {
  if (sel.start === sel.end) return marksAt(text, sel.start);
  const tokens = tokenizeInlineMarkers(text);
  const inToken = new Array<boolean>(text.length).fill(false);
  for (const t of tokens) for (let i = t.start; i < t.end; i += 1) inToken[i] = true;

  const result: InlineMark[] = [];
  for (const mark of INLINE_ORDER) {
    const intervals = markIntervals(text, mark).filter((iv) => iv.open);
    let hasContent = false;
    let allCovered = true;
    for (let i = sel.start; i < sel.end; i += 1) {
      if (inToken[i]) continue;
      hasContent = true;
      if (!intervals.some((iv) => i >= iv.contentStart && i < iv.contentEnd)) {
        allCovered = false;
        break;
      }
    }
    if (hasContent && allCovered) result.push(mark);
  }
  return result;
}

/** Remove every marker token of one mark from a segment. */
export function stripInlineMark(segment: string, mark: InlineMark): string {
  const tokens = tokenizeInlineMarkers(segment).filter((t) => t.mark === mark);
  if (tokens.length === 0) return segment;
  let out = "";
  let last = 0;
  for (const t of tokens) {
    out += segment.slice(last, t.start);
    last = t.end;
  }
  return out + segment.slice(last);
}

/** Remove all inline formatting markers from a segment. */
export function stripAllInline(segment: string): string {
  const tokens = tokenizeInlineMarkers(segment);
  if (tokens.length === 0) return segment;
  let out = "";
  let last = 0;
  for (const t of tokens) {
    out += segment.slice(last, t.start);
    last = t.end;
  }
  return out + segment.slice(last);
}

export type TextEdit = { text: string; selection: TextSelection };

/**
 * Toggle one inline mark over a non-empty selection.
 *  - Exactly wrapped (markers inside or just outside the selection): unwrap.
 *  - Region strictly containing the selection: split it so only the
 *    selection becomes plain.
 *  - Partially overlapping / mixed: strip the mark inside the union of the
 *    selection and the overlapping regions, then wrap the whole thing, so
 *    one tap makes mixed content uniformly marked.
 *  - Plain: wrap as-is.
 */
export function toggleInlineSelection(
  text: string,
  sel: TextSelection,
  mark: InlineMark,
): TextEdit {
  const { before, after } = INLINE_MARKERS[mark];
  const { start, end } = sel;
  if (start === end) return { text, selection: sel };

  // Case A: markers immediately outside the selection.
  if (
    text.slice(start - before.length, start) === before &&
    text.slice(end, end + after.length) === after
  ) {
    const next =
      text.slice(0, start - before.length) +
      text.slice(start, end) +
      text.slice(end + after.length);
    return {
      text: next,
      selection: { start: start - before.length, end: end - before.length },
    };
  }

  // Case B: the selection itself includes its wrapping markers.
  const chosen = text.slice(start, end);
  if (
    chosen.length >= before.length + after.length &&
    chosen.startsWith(before) &&
    chosen.endsWith(after)
  ) {
    const inner = chosen.slice(before.length, chosen.length - after.length);
    return {
      text: text.slice(0, start) + inner + text.slice(end),
      selection: { start, end: start + inner.length },
    };
  }

  const intervals = markIntervals(text, mark).filter(
    (iv) =>
      iv.open &&
      iv.contentStart < end &&
      iv.contentEnd > start &&
      // Overlap with the selection's content span (marker-inclusive selections
      // of a wrapped word were handled above).
      iv.open.start < end &&
      (iv.close ? iv.close.end > start : true),
  );

  // Region strictly contains the selection content: un-mark only it by
  // closing the region before it and reopening after it.
  const containing = intervals.find(
    (iv) => iv.open && iv.contentStart <= start && end <= iv.contentEnd,
  );
  if (containing && intervals.length === 1) {
    const next =
      text.slice(0, start) + after + text.slice(start, end) + before + text.slice(end);
    return {
      text: next,
      selection: { start: start + after.length, end: end + after.length },
    };
  }

  if (intervals.length > 0) {
    const unionStart = Math.min(start, ...intervals.map((iv) => iv.open!.start));
    const unionEnd = Math.max(
      end,
      ...intervals.map((iv) => (iv.close ? iv.close.end : text.length)),
    );
    const segment = stripInlineMark(text.slice(unionStart, unionEnd), mark);
    const next =
      text.slice(0, unionStart) + before + segment + after + text.slice(unionEnd);
    return {
      text: next,
      selection: {
        start: unionStart + before.length,
        end: unionStart + before.length + segment.length,
      },
    };
  }

  const next = text.slice(0, start) + before + chosen + after + text.slice(end);
  return {
    text: next,
    selection: { start: start + before.length, end: end + before.length },
  };
}

/**
 * Stop a mark at the cursor without un-formatting text already typed:
 * typing after this point must come out plain. At the very end of a region
 * the cursor simply steps past the closing marker; mid-region we close and
 * immediately reopen so the following text keeps its formatting.
 */
export function closeMarkAtCursor(
  text: string,
  cursor: number,
  mark: InlineMark,
): { text: string; cursor: number } {
  const { before, after } = INLINE_MARKERS[mark];
  const interval = markIntervals(text, mark).find(
    (iv) =>
      iv.open && cursor >= iv.contentStart && cursor <= iv.contentEnd,
  );
  if (!interval) return { text, cursor };
  if (interval.close && cursor === interval.contentEnd) {
    return { text, cursor: interval.close.end };
  }
  if (!interval.close) {
    return {
      text: text.slice(0, cursor) + after + text.slice(cursor),
      cursor: cursor + after.length,
    };
  }
  return {
    text:
      text.slice(0, cursor) + after + before + text.slice(cursor),
    cursor: cursor + after.length,
  };
}

// ---------------------------------------------------------------------------
// Block (line) structure
// ---------------------------------------------------------------------------

export type BlockLine = {
  indent: string;
  kind: BlockKind;
  /** Heading level 1/2 when kind === "heading". */
  level: number;
  /** Parsed number for numbered lines, else null. */
  number: number | null;
  checked: boolean;
  content: string;
  /** Chars from line start to content start (indent + prefix). */
  prefixLength: number;
};

export function parseBlockLine(line: string): BlockLine {
  const task = /^(\s*)[-*]\s+\[( |x|X)\](?:\s+(.*)|\s*)$/.exec(line);
  if (task) {
    const content = task[3] ?? "";
    return {
      indent: task[1],
      kind: "task",
      level: 0,
      number: null,
      checked: task[2].toLowerCase() === "x",
      content,
      prefixLength: line.length - content.length,
    };
  }
  const heading = /^(\s*)(#{1,6})\s+(.*)$/.exec(line) ??
    /^(\s*)(#{1,6})\s*$/.exec(line);
  if (heading) {
    const content = heading[3] ?? "";
    return {
      indent: heading[1],
      kind: "heading",
      level: Math.min(heading[2].length, 2),
      number: null,
      checked: false,
      content,
      prefixLength: line.length - content.length,
    };
  }
  const numbered = /^(\s*)(\d+)[.)](?:\s+(.*)|\s*)$/.exec(line);
  if (numbered) {
    const content = numbered[3] ?? "";
    return {
      indent: numbered[1],
      kind: "numbered",
      level: 0,
      number: parseInt(numbered[2], 10),
      checked: false,
      content,
      prefixLength: line.length - content.length,
    };
  }
  const bullet = /^(\s*)[-*•](?:\s+(.*)|\s*)$/.exec(line);
  if (bullet && line.trim().length > 0) {
    const content = bullet[2] ?? "";
    return {
      indent: bullet[1],
      kind: "bullet",
      level: 0,
      number: null,
      checked: false,
      content,
      prefixLength: line.length - content.length,
    };
  }
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  return {
    indent,
    kind: "plain",
    level: 0,
    number: null,
    checked: false,
    content: line.slice(indent.length),
    prefixLength: indent.length,
  };
}

type LineSpan = { start: number; end: number; text: string };

function lineSpans(text: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    spans.push({ start, end: start + line.length, text: line });
    start += line.length + 1;
  }
  return spans;
}

/** Lines touched by a selection; a selection ending at column 0 excludes that line. */
function affectedLineIndexes(text: string, sel: TextSelection): number[] {
  const spans = lineSpans(text);
  const endPos =
    sel.end > sel.start && sel.end > 0 && text[sel.end - 1] === "\n"
      ? sel.end - 1
      : sel.end;
  return spans
    .map((span, i) => ({ span, i }))
    .filter(({ span }) => span.start <= endPos && span.end >= sel.start)
    .map(({ i }) => i);
}

export type BlockState = {
  headingLevel: number;
  bullet: boolean;
  numbered: boolean;
  checklist: boolean;
};

/** Active block states for the toolbar, derived from the affected lines. */
export function blockStateForSelection(text: string, sel: TextSelection): BlockState {
  const spans = lineSpans(text);
  const parsed = affectedLineIndexes(text, sel)
    .map((i) => parseBlockLine(spans[i].text))
    .filter((line) => line.content.trim() !== "" || line.kind !== "plain");
  const state: BlockState = {
    headingLevel: 0,
    bullet: false,
    numbered: false,
    checklist: false,
  };
  if (parsed.length === 0) return state;
  if (parsed.every((l) => l.kind === "heading" && l.level === 1)) state.headingLevel = 1;
  else if (parsed.every((l) => l.kind === "heading" && l.level === 2)) state.headingLevel = 2;
  state.bullet = parsed.every((l) => l.kind === "bullet");
  state.numbered = parsed.every((l) => l.kind === "numbered");
  state.checklist = parsed.every((l) => l.kind === "task");
  return state;
}

function blockPrefix(
  kind: Exclude<BlockKind, "plain">,
  opts: { level?: number; number?: number; checked?: boolean },
): string {
  switch (kind) {
    case "heading":
      return `${"#".repeat(opts.level ?? 2)} `;
    case "bullet":
      return "- ";
    case "numbered":
      return `${opts.number ?? 1}. `;
    case "task":
      return `- [${opts.checked ? "x" : " "}] `;
  }
}

/**
 * Renumber contiguous numbered groups (same indent) to 1, 2, 3… so numbers
 * always reflect position after inserts, removals, or conversions.
 */
export function renumberNumbered(text: string): string {
  const lines = text.split("\n");
  let counter = 0;
  let lastIndent: string | null = null;
  return lines
    .map((line) => {
      const parsed = parseBlockLine(line);
      if (parsed.kind !== "numbered") {
        counter = 0;
        lastIndent = null;
        return line;
      }
      if (lastIndent !== parsed.indent) counter = 0;
      counter += 1;
      lastIndent = parsed.indent;
      return `${parsed.indent}${counter}. ${parsed.content}`;
    })
    .join("\n");
}

type LineEdit = {
  oldStart: number;
  oldContentStart: number;
  newStart: number;
  newContentStart: number;
  newEnd: number;
};

function mapPosThroughEdits(pos: number, edits: LineEdit[]): number {
  let shift = 0;
  for (const edit of edits) {
    if (pos < edit.oldStart) break;
    if (pos <= edit.newEnd - shift + (edit.oldContentStart - edit.oldStart) || pos >= edit.oldStart) {
      // Position inside (or after) this edited line: keep it with its content.
      const inOldIndent = Math.min(pos - edit.oldStart, Math.max(0, edit.oldContentStart - edit.oldStart));
      if (pos < edit.oldContentStart) {
        return edit.newStart + Math.min(inOldIndent, edit.newContentStart - edit.newStart);
      }
      return edit.newContentStart + (pos - edit.oldContentStart);
    }
    shift = edit.newEnd - edit.oldStart;
  }
  return pos + shift;
}

/** Rebuild affected lines with a prefix transform, mapping the selection along. */
function transformLines(
  text: string,
  sel: TextSelection,
  build: (
    parsed: BlockLine,
    ctx: { index: number; affectedIndex: number; line: string },
  ) => { line: string; parsed: BlockLine } | null,
): TextEdit {
  const spans = lineSpans(text);
  const affected = affectedLineIndexes(text, sel);
  const lines = spans.map((s) => s.text);
  const edits: LineEdit[] = [];
  let newOffset = 0;
  const newStarts: number[] = [];
  spans.forEach((span, i) => {
    newStarts.push(newOffset);
    newOffset += lines[i].length + 1;
  });
  // First pass builds new lines so offsets can be computed in a second pass.
  const rebuilt = new Map<number, { line: string; parsed: BlockLine }>();
  affected.forEach((lineIndex, affectedIndex) => {
    const parsed = parseBlockLine(spans[lineIndex].text);
    const result = build(parsed, {
      index: lineIndex,
      affectedIndex,
      line: spans[lineIndex].text,
    });
    if (result) rebuilt.set(lineIndex, result);
  });
  for (const lineIndex of rebuilt.keys()) {
    lines[lineIndex] = rebuilt.get(lineIndex)!.line;
  }
  const finalStarts: number[] = [];
  let offset = 0;
  spans.forEach((span, i) => {
    finalStarts.push(offset);
    offset += lines[i].length + 1;
  });
  for (const [lineIndex, result] of rebuilt) {
    const span = spans[lineIndex];
    const old = parseBlockLine(span.text);
    edits.push({
      oldStart: span.start,
      oldContentStart: span.start + old.prefixLength,
      newStart: finalStarts[lineIndex],
      newContentStart: finalStarts[lineIndex] + result.parsed.prefixLength,
      newEnd: finalStarts[lineIndex] + result.line.length,
    });
  }
  edits.sort((a, b) => a.oldStart - b.oldStart);
  const newText = lines.join("\n");
  return {
    text: newText,
    selection: {
      start: clampPos(mapPosThroughEdits(sel.start, edits), newText),
      end: clampPos(mapPosThroughEdits(sel.end, edits), newText),
    },
  };
}

function clampPos(pos: number, text: string): number {
  return Math.max(0, Math.min(pos, text.length));
}

export type BlockToggleKind = "heading1" | "heading2" | "bullet" | "numbered" | "checklist";

/**
 * Toggle a block format over the current line(s). Tapping the active format
 * returns lines to plain text; switching formats converts in place
 * (e.g. bullet -> numbered) without losing content. Numbered groups are
 * renumbered after conversion.
 */
export function toggleBlock(text: string, sel: TextSelection, kind: BlockToggleKind): TextEdit {
  const spans = lineSpans(text);
  const affected = affectedLineIndexes(text, sel);
  const parsedLines = affected.map((i) => parseBlockLine(spans[i].text));
  const isEmptyLine = (l: BlockLine) => l.content === "" && l.kind === "plain";
  const convertible = parsedLines.filter((l) => !isEmptyLine(l));
  const singleLine = affected.length === 1;

  const matches = (l: BlockLine) => {
    switch (kind) {
      case "heading1":
        return l.kind === "heading" && l.level === 1;
      case "heading2":
        return l.kind === "heading" && l.level === 2;
      case "bullet":
        return l.kind === "bullet";
      case "numbered":
        return l.kind === "numbered";
      case "checklist":
        return l.kind === "task";
    }
  };
  const allActive =
    convertible.length > 0 && convertible.every(matches);

  let numberedCounter = 0;
  const edit = transformLines(text, sel, (parsed, ctx) => {
    // Skip blank lines in multi-line selections; a lone empty line still
    // gets the prefix so the user can type the first item into it.
    if (isEmptyLine(parsed) && !singleLine) return null;
    if (allActive) {
      const line = `${parsed.indent}${parsed.content}`;
      return {
        line,
        parsed: { ...parsed, kind: "plain" as BlockKind, level: 0, number: null, checked: false, prefixLength: parsed.indent.length },
      };
    }
    let prefix: string;
    let newParsed: BlockLine;
    switch (kind) {
      case "heading1":
      case "heading2": {
        const level = kind === "heading1" ? 1 : 2;
        prefix = blockPrefix("heading", { level });
        newParsed = { ...parsed, kind: "heading", level, number: null, checked: false, prefixLength: parsed.indent.length + prefix.length };
        break;
      }
      case "bullet":
        prefix = blockPrefix("bullet", {});
        newParsed = { ...parsed, kind: "bullet", level: 0, number: null, checked: false, prefixLength: parsed.indent.length + prefix.length };
        break;
      case "numbered":
        numberedCounter += 1;
        prefix = blockPrefix("numbered", { number: numberedCounter });
        newParsed = { ...parsed, kind: "numbered", level: 0, number: numberedCounter, checked: false, prefixLength: parsed.indent.length + prefix.length };
        break;
      case "checklist": {
        const checked = parsed.kind === "task" ? parsed.checked : false;
        prefix = blockPrefix("task", { checked });
        newParsed = { ...parsed, kind: "task", level: 0, number: null, checked, prefixLength: parsed.indent.length + prefix.length };
        break;
      }
    }
    void ctx;
    return { line: `${parsed.indent}${prefix}${parsed.content}`, parsed: newParsed };
  });

  if (kind === "numbered") {
    const renumbered = renumberNumbered(edit.text);
    if (renumbered !== edit.text) {
      // Selection stays valid: renumbering following items only touches
      // lines after the converted range or reuses the same digit widths.
      return { text: renumbered, selection: edit.selection };
    }
  }
  return edit;
}

/** Indent (dir = 1) or outdent (dir = -1) the affected lines by two spaces. */
export function indentLines(text: string, sel: TextSelection, dir: 1 | -1): TextEdit {
  const edit = transformLines(text, sel, (parsed, ctx) => {
    const current = parsed.indent.length;
    const next =
      dir === 1 ? current + 2 : Math.max(0, current - 2);
    if (next === current) return null;
    const indent = " ".repeat(next);
    return {
      // Keep the original prefix (bullet/number/heading) after the new indent.
      line: `${indent}${ctx.line.slice(parsed.indent.length)}`,
      parsed: { ...parsed, indent, prefixLength: next + (parsed.prefixLength - parsed.indent.length) },
    };
  });
  return edit;
}

/** Remove all inline formatting from the selection (block prefixes are kept). */
export function clearInlineFormatting(text: string, sel: TextSelection): TextEdit {
  if (sel.start === sel.end) return { text, selection: sel };
  const stripped = stripAllInline(text.slice(sel.start, sel.end));
  return {
    text: text.slice(0, sel.start) + stripped + text.slice(sel.end),
    selection: { start: sel.start, end: sel.start + stripped.length },
  };
}

// ---------------------------------------------------------------------------
// Typing pipeline: list continuation, backspace-at-start, Tab, pending marks
// ---------------------------------------------------------------------------

function diffRange(prev: string, next: string) {
  let start = 0;
  while (start < prev.length && start < next.length && prev[start] === next[start]) {
    start += 1;
  }
  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prev[prevEnd - 1] === next[nextEnd - 1]
  ) {
    prevEnd -= 1;
    nextEnd -= 1;
  }
  return {
    start,
    deleted: prev.slice(start, prevEnd),
    inserted: next.slice(start, nextEnd),
    insertEnd: nextEnd,
  };
}

function lineIndexAt(text: string, pos: number): number {
  return text.slice(0, pos).split("\n").length - 1;
}

function lineStartAt(text: string, lineIndex: number): number {
  const lines = text.split("\n");
  let offset = 0;
  for (let i = 0; i < lineIndex; i += 1) offset += lines[i].length + 1;
  return offset;
}

const isListKind = (kind: BlockKind) =>
  kind === "bullet" || kind === "numbered" || kind === "task";

/**
 * Transform a raw TextInput change into the text/cursor the editor should
 * show. Handles, in order: Enter inside a list (continue / exit on empty),
 * Backspace at the start of a list item (drop the marker, keep the text),
 * Tab (indent the line), and wrapping freshly inserted text in any pending
 * marks that are not already active at the insertion point (so a mark
 * toggled on at a bare cursor formats everything typed next, markers
 * included, while typing inside an existing marked region is left alone).
 */
export function transformTextChange(
  prevBody: string,
  nextRaw: string,
  selBefore: TextSelection,
  pendingMarks: InlineMark[],
): { text: string; cursor: number } {
  const diff = diffRange(prevBody, nextRaw);
  const collapsed = selBefore.start === selBefore.end;

  // --- Tab: indent the current line instead of inserting a tab character.
  if (collapsed && diff.inserted === "\t" && diff.deleted === "") {
    const lineIndex = lineIndexAt(prevBody, selBefore.start);
    const spans = lineSpans(prevBody);
    const span = spans[lineIndex];
    const text =
      prevBody.slice(0, span.start) + "  " + prevBody.slice(span.start);
    return { text, cursor: selBefore.start + 2 };
  }

  // --- Enter inside a list item.
  if (collapsed && diff.inserted === "\n" && diff.deleted === "") {
    const lineIndex = lineIndexAt(prevBody, selBefore.start);
    const lines = prevBody.split("\n");
    const parsed = parseBlockLine(lines[lineIndex]);
    if (isListKind(parsed.kind)) {
      const cursorInLine = selBefore.start - lineStartAt(prevBody, lineIndex);
      const cursorInContent = cursorInLine - parsed.prefixLength;
      // Empty item: Enter exits the list back to plain text.
      if (parsed.content.trim() === "" && cursorInContent >= parsed.content.length) {
        lines[lineIndex] = "";
        let text = lines.join("\n");
        text = renumberNumbered(text);
        return { text, cursor: lineStartAt(text, lineIndex) };
      }
      const beforeContent = parsed.content.slice(0, Math.max(0, cursorInContent));
      const afterContent = parsed.content.slice(Math.max(0, cursorInContent));
      const firstLine = `${parsed.indent}${blockPrefix(parsed.kind, {
        number: parsed.number ?? undefined,
        checked: parsed.checked,
      })}${beforeContent}`;
      const nextPrefix = blockPrefix(parsed.kind, {
        number: parsed.kind === "numbered" ? (parsed.number ?? 1) + 1 : 1,
        checked: false,
      });
      const secondLine = `${parsed.indent}${nextPrefix}${afterContent}`;
      lines.splice(lineIndex, 1, firstLine, secondLine);
      let text = lines.join("\n");
      text = renumberNumbered(text);
      const cursor =
        lineStartAt(text, lineIndex + 1) + parsed.indent.length + nextPrefix.length;
      return { text, cursor };
    }
  }

  // --- Backspace at the very start of a list item's content.
  if (
    collapsed &&
    diff.deleted.length > 0 &&
    diff.inserted === "" &&
    selBefore.start === diff.start + diff.deleted.length
  ) {
    const lineIndex = lineIndexAt(prevBody, selBefore.start);
    const lines = prevBody.split("\n");
    const parsed = parseBlockLine(lines[lineIndex]);
    const contentStart =
      lineStartAt(prevBody, lineIndex) + parsed.prefixLength;
    if (isListKind(parsed.kind) && selBefore.start === contentStart) {
      lines[lineIndex] = parsed.content;
      let text = lines.join("\n");
      text = renumberNumbered(text);
      return { text, cursor: lineStartAt(text, lineIndex) };
    }
  }

  // --- Plain deletion.
  let text = nextRaw;
  let cursor = diff.start;
  if (diff.inserted === "") {
    if (diff.deleted.includes("\n")) text = renumberNumbered(text);
    return { text, cursor };
  }

  // --- Insertion: wrap in pending marks not already active at insert point.
  const inserted = diff.inserted;
  const activeAtInsert = new Set(marksAt(nextRaw, diff.start));
  const presentInInsert = new Set(
    tokenizeInlineMarkers(inserted).map((t) => t.mark),
  );
  const toWrap = INLINE_ORDER.filter(
    (mark) =>
      pendingMarks.includes(mark) &&
      !activeAtInsert.has(mark) &&
      !presentInInsert.has(mark),
  );
  if (toWrap.length === 0) {
    return { text, cursor: diff.start + inserted.length };
  }
  const before = toWrap.map((m) => INLINE_MARKERS[m].before).join("");
  const after = toWrap
    .slice()
    .reverse()
    .map((m) => INLINE_MARKERS[m].after)
    .join("");
  text =
    nextRaw.slice(0, diff.start) +
    before +
    inserted +
    after +
    nextRaw.slice(diff.insertEnd);
  cursor = diff.start + before.length + inserted.length;
  return { text, cursor };
}

// ---------------------------------------------------------------------------
// Inline segmentation for the preview renderer
// ---------------------------------------------------------------------------

export type InlineSegment = { text: string; marks: InlineMark[] };

/** Split a line into styled segments, carrying toggle state across lines. */
export function tokenizeInline(
  text: string,
  initialMarks: InlineMark[],
): { segments: InlineSegment[]; endMarks: InlineMark[] } {
  const active = new Set<InlineMark>(initialMarks);
  const segments: InlineSegment[] = [];
  let last = 0;
  const snapshot = (): InlineMark[] =>
    INLINE_ORDER.filter((m) => active.has(m));
  for (const token of tokenizeInlineMarkers(text)) {
    if (token.start > last) {
      segments.push({ text: text.slice(last, token.start), marks: snapshot() });
    }
    if (token.mark === "underline") {
      if (token.token === "<u>") active.add("underline");
      else active.delete("underline");
    } else if (active.has(token.mark)) {
      active.delete(token.mark);
    } else {
      active.add(token.mark);
    }
    last = token.end;
  }
  if (last < text.length) {
    segments.push({ text: text.slice(last), marks: snapshot() });
  } else if (segments.length === 0) {
    segments.push({ text: "", marks: snapshot() });
  }
  return { segments, endMarks: snapshot() };
}

/** Plain text of a segment (markers removed), segments joined with spaces by callers. */
export function plainInlineText(text: string): string {
  return tokenizeInline(text, []).segments.map((s) => s.text).join("");
}

/** Flip the `[ ]`/`[x]` of the task on line `lineIndex`; other lines untouched. */
export function toggleTaskAtLine(text: string, lineIndex: number): string {
  const lines = text.split("\n");
  const line = lines[lineIndex];
  if (line === undefined) return text;
  const parsed = parseBlockLine(line);
  if (parsed.kind !== "task") return text;
  const next = parsed.checked
    ? line.replace(/\[(?:x|X)\]/, "[ ]")
    : line.replace(/\[ \]/, "[x]");
  if (next === line) return text;
  lines[lineIndex] = next;
  return lines.join("\n");
}

/** Done/total counts over every checklist item in the body. */
export function checklistProgress(text: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const line of text.split("\n")) {
    const parsed = parseBlockLine(line);
    if (parsed.kind === "task") {
      total += 1;
      if (parsed.checked) done += 1;
    }
  }
  return { done, total };
}

/**
 * Share/export text: inline markers stripped, bullets kept as "- ",
 * tasks as "- [x] ", numbered lines renumbered, blank lines preserved.
 */
export function plainTextBody(text: string): string {
  let number = 0;
  return text
    .split("\n")
    .map((line) => {
      const parsed = parseBlockLine(line);
      const content = plainInlineText(parsed.content);
      if (parsed.kind === "task") {
        number = 0;
        return `- [${parsed.checked ? "x" : " "}] ${content}`.trimEnd();
      }
      if (parsed.kind === "bullet") {
        number = 0;
        return `- ${content}`.trimEnd();
      }
      if (parsed.kind === "numbered") {
        number += 1;
        return `${number}. ${content}`.trimEnd();
      }
      number = 0;
      return content;
    })
    .join("\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Undo / redo history (body + selection snapshots)
// ---------------------------------------------------------------------------

export type BodySnapshot = { body: string; selection: TextSelection };

export class BodyHistory {
  private undoStack: BodySnapshot[] = [];
  private redoStack: BodySnapshot[] = [];
  private lastPushAt = 0;

  constructor(private readonly limit = 100) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /**
   * Record the state *before* an edit. With `coalesce`, rapid typing bursts
   * (within 1s of the last push) reuse the earlier snapshot so one undo
   * steps over a word instead of a single character.
   */
  push(snapshot: BodySnapshot, now: number, coalesce = false): boolean {
    if (coalesce && this.redoStack.length === 0 && this.undoStack.length > 0 &&
        now - this.lastPushAt < 1000) {
      return false;
    }
    this.undoStack.push({
      body: snapshot.body,
      selection: { ...snapshot.selection },
    });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.lastPushAt = now;
    return true;
  }

  undo(current: BodySnapshot): BodySnapshot | null {
    const target = this.undoStack.pop();
    if (!target) return null;
    this.redoStack.push({
      body: current.body,
      selection: { ...current.selection },
    });
    return target;
  }

  redo(current: BodySnapshot): BodySnapshot | null {
    const target = this.redoStack.pop();
    if (!target) return null;
    this.undoStack.push({
      body: current.body,
      selection: { ...current.selection },
    });
    return target;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastPushAt = 0;
  }
}

// ---------------------------------------------------------------------------
// Desktop (web) keyboard shortcuts
// ---------------------------------------------------------------------------

export type ShortcutAction = "bold" | "italic" | "underline" | "undo" | "redo";

export function shortcutAction(
  key: string,
  mods: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
): ShortcutAction | null {
  if (!mods.metaKey && !mods.ctrlKey) return null;
  switch (key.toLowerCase()) {
    case "b":
      return "bold";
    case "i":
      return "italic";
    case "u":
      return "underline";
    case "z":
      return mods.shiftKey ? "redo" : "undo";
    default:
      return null;
  }
}
