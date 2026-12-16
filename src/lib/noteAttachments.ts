import * as IntentLauncher from "expo-intent-launcher";
import * as LegacyFileSystem from "expo-file-system/legacy";
import { Linking, Platform } from "react-native";
import { extractPdfText } from "./pdfText";
import type { Note, NoteAttachment } from "./storage";

/**
 * Picking, storing, opening and cleaning up note attachments (PDFs & images).
 *
 * Binaries are copied into `<documentDirectory>/notes/<noteId>/…` and only the
 * relative path is stored in AsyncStorage (see NoteAttachment). The picker
 * modules are lazy-loaded like notifications in reminders.ts: an OTA update
 * landing on an older native binary (before these modules were linked) must
 * degrade to a friendly "update the app" message, never a startup crash.
 */

export const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 1600;

export class AttachmentError extends Error {
  code: "unavailable" | "permission" | "too-large" | "failed";
  constructor(code: AttachmentError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

type DocumentPickerModule = typeof import("expo-document-picker");
type ImagePickerModule = typeof import("expo-image-picker");
type ImageManipulatorModule = typeof import("expo-image-manipulator");

let documentPickerCache: DocumentPickerModule | null | undefined;
let imagePickerCache: ImagePickerModule | null | undefined;
let imageManipulatorCache: ImageManipulatorModule | null | undefined;

function loadDocumentPicker(): DocumentPickerModule | null {
  if (documentPickerCache !== undefined) return documentPickerCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    documentPickerCache = require("expo-document-picker") as DocumentPickerModule;
  } catch {
    documentPickerCache = null;
  }
  return documentPickerCache;
}

function loadImagePicker(): ImagePickerModule | null {
  if (imagePickerCache !== undefined) return imagePickerCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    imagePickerCache = require("expo-image-picker") as ImagePickerModule;
  } catch {
    imagePickerCache = null;
  }
  return imagePickerCache;
}

function loadImageManipulator(): ImageManipulatorModule | null {
  if (imageManipulatorCache !== undefined) return imageManipulatorCache;
  try {
    imageManipulatorCache =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("expo-image-manipulator") as ImageManipulatorModule;
  } catch {
    imageManipulatorCache = null;
  }
  return imageManipulatorCache;
}

/** True when this binary has the native modules needed to attach files. */
export function attachmentsAvailable(): boolean {
  return (
    loadDocumentPicker() !== null &&
    loadImagePicker() !== null &&
    LegacyFileSystem.documentDirectory !== null
  );
}

const unavailable = () =>
  new AttachmentError(
    "unavailable",
    "Attaching files needs a newer build of Tendo. Update the app, then try again.",
  );

/** file:// URI for a stored relative path. */
export function absoluteUri(relativePath: string): string {
  const base = LegacyFileSystem.documentDirectory ?? "";
  return `${base}${relativePath}`;
}

const noteDir = (noteId: string) => `notes/${noteId}/`;

async function ensureNoteDir(noteId: string): Promise<string> {
  const base = LegacyFileSystem.documentDirectory;
  if (!base) throw unavailable();
  const dir = `${base}${noteDir(noteId)}`;
  await LegacyFileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return dir;
}

const newAttachmentId = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function base64ToBytes(base64: string): Uint8Array {
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of base64) {
    if (ch === "=") break;
    const value = table.indexOf(ch);
    if (value === -1) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

async function copyIntoNote(
  noteId: string,
  sourceUri: string,
  fileName: string,
): Promise<{ relativePath: string; absolute: string }> {
  const dir = await ensureNoteDir(noteId);
  const attachmentId = newAttachmentId();
  const extMatch = /\.([a-z0-9]+)$/i.exec(fileName);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : "";
  const relativePath = `${noteDir(noteId)}${attachmentId}${ext}`;
  const absolute = `${dir}${attachmentId}${ext}`;
  await LegacyFileSystem.copyAsync({ from: sourceUri, to: absolute });
  return { relativePath, absolute };
}

async function fileSizeBytes(uri: string): Promise<number | undefined> {
  try {
    const info = await LegacyFileSystem.getInfoAsync(uri);
    return info.exists && "size" in info ? info.size : undefined;
  } catch {
    return undefined;
  }
}

/** Import a PDF: pick, copy into the note folder, extract readable text. */
export async function pickPdfAttachment(
  noteId: string,
): Promise<NoteAttachment | null> {
  const DocumentPicker = loadDocumentPicker();
  if (!DocumentPicker || !LegacyFileSystem.documentDirectory) {
    throw unavailable();
  }
  const result = await DocumentPicker.getDocumentAsync({
    type: "application/pdf",
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];

  const { relativePath, absolute } = await copyIntoNote(
    noteId,
    asset.uri,
    asset.name || "document.pdf",
  );
  const sizeBytes = asset.size ?? (await fileSizeBytes(absolute));
  if (sizeBytes !== undefined && sizeBytes > MAX_PDF_BYTES) {
    await LegacyFileSystem.deleteAsync(absolute, { idempotent: true }).catch(
      () => {},
    );
    throw new AttachmentError(
      "too-large",
      "That PDF is larger than 25 MB — notes keep the raw file on device, so only smaller PDFs can be attached.",
    );
  }

  let extractedText = "";
  let pageCount: number | undefined;
  try {
    const base64 = await LegacyFileSystem.readAsStringAsync(absolute, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
    const extraction = extractPdfText(base64ToBytes(base64));
    extractedText = extraction.text;
    pageCount = extraction.pageCount > 0 ? extraction.pageCount : undefined;
  } catch {
    // Attachment still counts even when text extraction fails.
  }

  return {
    id: relativePath.split("/").pop()?.replace(/\.[^.]+$/, "") ?? newAttachmentId(),
    kind: "pdf",
    uri: relativePath,
    fileName: asset.name || "document.pdf",
    mimeType: "application/pdf",
    sizeBytes,
    pageCount,
    extractedText,
    createdAt: Date.now(),
  };
}

/** Import an image from the library or camera, resized/compressed on copy. */
export async function pickImageAttachment(
  noteId: string,
  source: "library" | "camera",
): Promise<NoteAttachment | null> {
  const ImagePicker = loadImagePicker();
  if (!ImagePicker || !LegacyFileSystem.documentDirectory) {
    throw unavailable();
  }

  const permission =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new AttachmentError(
      "permission",
      source === "camera"
        ? "Camera access is off. Allow it in system settings to take a photo for this note."
        : "Photo access is off. Allow it in system settings to add images to this note.",
    );
  }

  const options: Parameters<ImagePickerModule["launchImageLibraryAsync"]>[0] = {
    mediaTypes: ["images"],
    quality: 1,
  };
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];

  // Shrink big photos before storing (notes rewrite their JSON on every save).
  let sourceUri = asset.uri;
  let width = asset.width;
  let height = asset.height;
  const Manipulator = loadImageManipulator();
  if (Manipulator && asset.width > MAX_IMAGE_WIDTH) {
    try {
      const resized = await Manipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: MAX_IMAGE_WIDTH } }],
        { compress: 0.7, format: Manipulator.SaveFormat.JPEG },
      );
      sourceUri = resized.uri;
      width = resized.width;
      height = resized.height;
    } catch {
      // Keep the original — a bigger file beats no attachment.
    }
  }

  const { relativePath, absolute } = await copyIntoNote(
    noteId,
    sourceUri,
    asset.fileName || "photo.jpg",
  );
  const sizeBytes = await fileSizeBytes(absolute);

  return {
    id: relativePath.split("/").pop()?.replace(/\.[^.]+$/, "") ?? newAttachmentId(),
    kind: "image",
    uri: relativePath,
    fileName: asset.fileName || "photo.jpg",
    mimeType: asset.mimeType ?? "image/jpeg",
    sizeBytes,
    width,
    height,
    createdAt: Date.now(),
  };
}

/** Best-effort file deletion — leftovers in the sandbox are harmless. */
export async function deleteAttachmentFile(
  attachment: NoteAttachment,
): Promise<void> {
  try {
    await LegacyFileSystem.deleteAsync(absoluteUri(attachment.uri), {
      idempotent: true,
    });
  } catch {
    // ignore
  }
}

export async function deleteNoteFiles(note: Pick<Note, "id">): Promise<void> {
  try {
    await LegacyFileSystem.deleteAsync(
      absoluteUri(noteDir(note.id)),
      { idempotent: true },
    );
  } catch {
    // ignore
  }
}

/** Copy a note's files into a fresh note folder (used by Duplicate). */
export async function copyAttachmentsForDuplicate(
  newNoteId: string,
  attachments: NoteAttachment[],
): Promise<NoteAttachment[]> {
  const copies: NoteAttachment[] = [];
  for (const attachment of attachments) {
    try {
      const { relativePath } = await copyIntoNote(
        newNoteId,
        absoluteUri(attachment.uri),
        attachment.fileName,
      );
      copies.push({ ...attachment, uri: relativePath });
    } catch {
      // Skip files we could not copy rather than sharing one file between
      // two notes (deleting one would then break the other).
    }
  }
  return copies;
}

/** Open an attachment in the system's viewer (gallery / PDF viewer). */
export async function openAttachment(
  attachment: NoteAttachment,
): Promise<void> {
  const uri = absoluteUri(attachment.uri);
  const type =
    attachment.mimeType ??
    (attachment.kind === "pdf" ? "application/pdf" : "image/*");
  if (Platform.OS === "android") {
    const contentUri = await LegacyFileSystem.getContentUriAsync(uri);
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
      data: contentUri,
      type,
      // FLAG_GRANT_READ_URI_PERMISSION
      flags: 1,
    });
    return;
  }
  await Linking.openURL(uri);
}

export function humanSize(bytes: number | undefined): string {
  if (bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
