import {
  BodyHistory,
  blockStateForSelection,
  clearInlineFormatting,
  closeMarkAtCursor,
  indentLines,
  marksAt,
  marksForSelection,
  renumberNumbered,
  shortcutAction,
  toggleBlock,
  toggleInlineSelection,
  transformTextChange,
  type InlineMark,
} from "../richText";

/** Simulate typing through the same pipeline the TextInput uses. */
function typeSequence(
  initial: string,
  cursor: number,
  keys: string[],
  pending: InlineMark[],
) {
  let body = initial;
  let cur = cursor;
  for (const key of keys) {
    const nextRaw = body.slice(0, cur) + key + body.slice(cur);
    const result = transformTextChange(
      body,
      nextRaw,
      { start: cur, end: cur },
      pending,
    );
    body = result.text;
    cur = result.cursor;
  }
  return { body, cursor: cur };
}

describe("acceptance 1: select a word, tap Bold once / again", () => {
  it("wraps a plain selection and unwraps it on the second tap", () => {
    const text = "hello world";
    const once = toggleInlineSelection(text, { start: 0, end: 5 }, "bold");
    expect(once.text).toBe("**hello** world");

    const twice = toggleInlineSelection(
      once.text,
      { start: 2, end: 7 },
      "bold",
    );
    expect(twice.text).toBe("hello world");
  });

  it("also unwraps when the selection includes the markers", () => {
    const result = toggleInlineSelection(
      "**hello** world",
      { start: 0, end: 9 },
      "bold",
    );
    expect(result.text).toBe("hello world");
  });
});

describe("acceptance 2: Bold at a bare cursor stays on while typing, incl. Enter", () => {
  it("formats hello <Enter> world as one bold run", () => {
    const { body } = typeSequence("", 0, ["hello", "\n", "world"], ["bold"]);
    expect(marksForSelection(body, { start: 2, end: 7 })).toContain("bold");
    expect(marksForSelection(body, { start: 10, end: 15 })).toContain("bold");
    // The second line is inside the same bold region.
    expect(body).toContain("\nworld");
  });

  it("turning Bold off at the end of the run makes the next word plain", () => {
    const typed = typeSequence("", 0, ["hello"], ["bold"]);
    const closed = closeMarkAtCursor(typed.body, typed.cursor, "bold");
    const after = typeSequence(closed.text, closed.cursor, [" plain"], []);
    expect(after.body).toBe("**hello** plain");
    expect(marksAt(after.body, after.cursor)).toEqual([]);
  });
});

describe("acceptance 3: tapping into plain text deactivates Bold", () => {
  it("marksAt reflects the cursor position", () => {
    const body = "**bold** plain";
    expect(marksAt(body, 3)).toContain("bold");
    expect(marksAt(body, 12)).not.toContain("bold");
  });
});

describe("acceptance 4: bullet list, Enter continues, Enter on blank exits", () => {
  it("converts the line and continues items until an empty Enter", () => {
    const bulleted = toggleBlock("one", { start: 3, end: 3 }, "bullet");
    expect(bulleted.text).toBe("- one");

    const step1 = typeSequence(bulleted.text, bulleted.selection.end, ["\n", "two"], []);
    expect(step1.body).toBe("- one\n- two");

    const step2 = typeSequence(step1.body, step1.cursor, ["\n", "three"], []);
    expect(step2.body).toBe("- one\n- two\n- three");

    // Enter on "three" starts a new (empty) bullet; Enter again exits.
    const blankItem = typeSequence(step2.body, step2.cursor, ["\n"], []);
    expect(blankItem.body).toBe("- one\n- two\n- three\n- ");

    const exited = typeSequence(blankItem.body, blankItem.cursor, ["\n"], []);
    expect(exited.body).toBe("- one\n- two\n- three\n");

    const plain = typeSequence(exited.body, exited.cursor, ["done"], []);
    expect(plain.body).toBe("- one\n- two\n- three\ndone");
  });
});

describe("acceptance 5: select three lines, tap Numbered -> 1, 2, 3", () => {
  it("numbers all selected lines", () => {
    const result = toggleBlock("a\nb\nc", { start: 0, end: 5 }, "numbered");
    expect(result.text).toBe("1. a\n2. b\n3. c");
  });

  it("renumbers when an item is inserted in the middle", () => {
    const result = typeSequence("1. a\n2. b", 4, ["\n"], []);
    expect(result.body).toBe("1. a\n2. \n3. b");
    expect(renumberNumbered(result.body)).toBe("1. a\n2. \n3. b");
  });
});

describe("acceptance 8: old plain-text notes open and can be formatted", () => {
  it("plain strings toggle and type without errors", () => {
    const plain = "just some old text\nsecond line";
    const bolded = toggleInlineSelection(plain, { start: 5, end: 9 }, "bold");
    expect(bolded.text).toBe("just **some** old text\nsecond line");
    const headed = toggleBlock(plain, { start: 0, end: 0 }, "heading1");
    expect(headed.text.startsWith("# just")).toBe(true);
  });
});

describe("inline toggles", () => {
  it.each([
    ["italic", "*hi*"],
    ["underline", "<u>hi</u>"],
    ["strike", "~~hi~~"],
  ] as const)("toggles %s on and back off", (mark, expected) => {
    const on = toggleInlineSelection("hi there", { start: 0, end: 2 }, mark);
    expect(on.text).toBe(`${expected} there`);
    const off = toggleInlineSelection(on.text, on.selection, mark);
    expect(off.text).toBe("hi there");
  });

  it("mixed selection reports inactive and one tap makes it all bold", () => {
    const text = "**a**b";
    expect(marksForSelection(text, { start: 2, end: 6 })).not.toContain("bold");
    const result = toggleInlineSelection(text, { start: 2, end: 6 }, "bold");
    expect(marksForSelection(result.text, result.selection)).toContain("bold");
    expect(result.text).toContain("a");
    expect(result.text).toContain("b");
  });

  it("clear formatting removes inline markers from the selection only", () => {
    const result = clearInlineFormatting("**a** *b* <u>c</u>", {
      start: 0,
      end: 18,
    });
    expect(result.text).toBe("a b c");
  });
});

describe("block toggles", () => {
  it("heading toggles on and back to normal", () => {
    const on = toggleBlock("title", { start: 1, end: 1 }, "heading2");
    expect(on.text).toBe("## title");
    expect(blockStateForSelection(on.text, on.selection).headingLevel).toBe(2);
    const off = toggleBlock(on.text, on.selection, "heading2");
    expect(off.text).toBe("title");
  });

  it("switching bullet to numbered converts in place", () => {
    const converted = toggleBlock("- a\n- b", { start: 0, end: 7 }, "numbered");
    expect(converted.text).toBe("1. a\n2. b");
    const back = toggleBlock(converted.text, converted.selection, "numbered");
    expect(back.text).toBe("a\nb");
  });

  it("checklist toggles like other lists and keeps checked state", () => {
    const on = toggleBlock("task", { start: 0, end: 4 }, "checklist");
    expect(on.text).toBe("- [ ] task");
    expect(blockStateForSelection(on.text, on.selection).checklist).toBe(true);
    const off = toggleBlock(on.text, on.selection, "checklist");
    expect(off.text).toBe("task");
  });

  it("indent and outdent shift list lines", () => {
    const indented = indentLines("- a", { start: 2, end: 2 }, 1);
    expect(indented.text).toBe("  - a");
    const outdented = indentLines(indented.text, indented.selection, -1);
    expect(outdented.text).toBe("- a");
  });
});

describe("list editing keys", () => {
  it("Backspace at the start of an item removes the marker, keeps the text", () => {
    const result = typeSequence("- hello", 2, [], []);
    void result;
    // Cursor right after "- " (pos 2), Backspace deletes the space.
    const changed = transformTextChange("- hello", "-hello", { start: 2, end: 2 }, []);
    expect(changed.text).toBe("hello");
    expect(changed.cursor).toBe(0);
  });

  it("Tab indents the current line", () => {
    const changed = transformTextChange("- a", "- \ta", { start: 2, end: 2 }, []);
    expect(changed.text).toBe("  - a");
    expect(changed.cursor).toBe(4);
  });
});

describe("history", () => {
  it("undo/redo round-trips body and selection, typing coalesces", () => {
    const history = new BodyHistory();
    history.push({ body: "", selection: { start: 0, end: 0 } }, 1000);
    // Rapid typing within the coalesce window reuses the snapshot.
    expect(
      history.push({ body: "h", selection: { start: 1, end: 1 } }, 1100, true),
    ).toBe(false);
    history.push({ body: "hello", selection: { start: 5, end: 5 } }, 5000, true);

    const undone = history.undo({
      body: "hello!",
      selection: { start: 6, end: 6 },
    });
    expect(undone?.body).toBe("hello");
    const redone = history.redo({
      body: undone!.body,
      selection: undone!.selection,
    });
    expect(redone?.body).toBe("hello!");
    expect(history.canUndo).toBe(true);
  });
});

describe("desktop shortcuts", () => {
  it("maps Ctrl/Cmd combos", () => {
    const ctrl = { metaKey: false, ctrlKey: true, shiftKey: false };
    expect(shortcutAction("b", ctrl)).toBe("bold");
    expect(shortcutAction("i", ctrl)).toBe("italic");
    expect(shortcutAction("u", ctrl)).toBe("underline");
    expect(shortcutAction("z", ctrl)).toBe("undo");
    expect(
      shortcutAction("Z", { metaKey: true, ctrlKey: false, shiftKey: true }),
    ).toBe("redo");
    expect(shortcutAction("b", { metaKey: false, ctrlKey: false, shiftKey: false })).toBeNull();
  });
});
