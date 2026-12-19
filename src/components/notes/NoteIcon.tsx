import { Ionicons } from "@expo/vector-icons";
import { SymbolView, type SFSymbol, type SymbolWeight } from "expo-symbols";
import type { ComponentProps } from "react";
import { Platform, type ColorValue, type ViewStyle } from "react-native";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

export type NoteIconName =
  | "search"
  | "options"
  | "clear"
  | "close"
  | "back"
  | "disclosure"
  | "expand"
  | "collapse"
  | "create"
  | "note"
  | "folder"
  | "pin"
  | "archive"
  | "duplicate"
  | "restore"
  | "share"
  | "delete"
  | "tag"
  | "attach"
  | "image"
  | "importPdf"
  | "bulletList"
  | "checklist"
  | "clearFormatting"
  | "indent"
  | "outdent"
  | "undo"
  | "redo"
  | "preview"
  | "edit"
  | "saved"
  | "saving"
  | "error"
  | "save"
  | "select"
  | "selected";

type IconSpec = {
  ios: SFSymbol;
  iosActive?: SFSymbol;
  android: IoniconName;
  androidActive?: IoniconName;
};

/** Semantic icon map: SF Symbol on iOS, Ionicons everywhere else. */
export const NOTE_ICONS: Record<NoteIconName, IconSpec> = {
  search: { ios: "magnifyingglass", android: "search" },
  options: { ios: "ellipsis.circle", android: "ellipsis-horizontal" },
  clear: { ios: "xmark.circle.fill", android: "close-circle" },
  close: { ios: "xmark", android: "close" },
  back: { ios: "chevron.left", android: "chevron-back" },
  disclosure: { ios: "chevron.right", android: "chevron-forward" },
  expand: { ios: "chevron.down", android: "chevron-down" },
  collapse: { ios: "chevron.up", android: "chevron-up" },
  create: { ios: "square.and.pencil", android: "create-outline" },
  note: { ios: "doc.text", iosActive: "doc.text.fill", android: "document-text-outline", androidActive: "document-text" },
  folder: { ios: "folder", iosActive: "folder.fill", android: "folder-outline", androidActive: "folder" },
  pin: { ios: "pin", iosActive: "pin.fill", android: "pin-outline", androidActive: "pin" },
  archive: { ios: "archivebox", iosActive: "archivebox.fill", android: "archive-outline", androidActive: "archive" },
  duplicate: { ios: "doc.on.doc", android: "copy-outline" },
  restore: { ios: "arrow.counterclockwise", android: "refresh-outline" },
  share: { ios: "square.and.arrow.up", android: "share-outline" },
  delete: { ios: "trash", android: "trash-outline" },
  tag: { ios: "tag", android: "pricetag-outline" },
  attach: { ios: "paperclip", android: "attach-outline" },
  image: { ios: "photo", android: "image-outline" },
  importPdf: { ios: "doc.badge.plus", android: "document-attach-outline" },
  bulletList: { ios: "list.bullet", android: "list-outline" },
  checklist: { ios: "checkmark.rectangle", android: "checkbox-outline" },
  clearFormatting: { ios: "delete.left", android: "backspace-outline" },
  indent: { ios: "chevron.right", android: "chevron-forward-outline" },
  outdent: { ios: "chevron.left", android: "chevron-back-outline" },
  undo: { ios: "arrow.uturn.backward", android: "arrow-undo-outline" },
  redo: { ios: "arrow.uturn.forward", android: "arrow-redo-outline" },
  preview: { ios: "eye", android: "eye-outline" },
  edit: { ios: "square.and.pencil", android: "create-outline" },
  saved: { ios: "checkmark", android: "checkmark" },
  saving: { ios: "arrow.clockwise", android: "sync-circle-outline" },
  error: { ios: "exclamationmark.circle", android: "alert-circle-outline" },
  save: { ios: "tray.and.arrow.down", android: "save-outline" },
  select: { ios: "circle", android: "ellipse-outline" },
  selected: { ios: "checkmark.circle.fill", android: "checkmark-circle" },
};

type Props = {
  name: NoteIconName;
  size?: number;
  color?: ColorValue;
  weight?: SymbolWeight;
  active?: boolean;
  style?: ViewStyle;
};

export default function NoteIcon({ name, size = 24, color, weight, active, style }: Props) {
  const spec = NOTE_ICONS[name];
  const androidName = active && spec.androidActive ? spec.androidActive : spec.android;
  if (Platform.OS !== "ios") {
    return <Ionicons name={androidName} size={size} color={color} style={style} />;
  }
  return (
    <SymbolView
      name={active && spec.iosActive ? spec.iosActive : spec.ios}
      size={size}
      tintColor={color}
      weight={weight}
      style={style}
      fallback={<Ionicons name={androidName} size={size} color={color} />}
    />
  );
}
