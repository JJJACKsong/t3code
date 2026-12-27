import type {
  NativeHeaderToolbarRootProps,
  NativeHeaderToolbarButtonProps,
  NativeHeaderToolbarMenuProps,
  NativeHeaderToolbarMenuActionProps,
  NativeHeaderToolbarCustomProps,
  NativeHeaderToolbarLabelProps,
  NativeHeaderToolbarSpacerProps,
} from "./NativeHeaderToolbar.types";

function NativeHeaderToolbarRoot(_props: NativeHeaderToolbarRootProps) {
  return null;
}

function NativeHeaderToolbarButton(_props: NativeHeaderToolbarButtonProps) {
  return null;
}

function NativeHeaderToolbarMenu(_props: NativeHeaderToolbarMenuProps) {
  return null;
}

function NativeHeaderToolbarMenuAction(_props: NativeHeaderToolbarMenuActionProps) {
  return null;
}

function NativeHeaderToolbarCustom(_props: NativeHeaderToolbarCustomProps) {
  return null;
}

function NativeHeaderToolbarLabel(_props: NativeHeaderToolbarLabelProps) {
  return null;
}

function NativeHeaderToolbarSpacer(_props: NativeHeaderToolbarSpacerProps) {
  return null;
}

function NativeHeaderToolbarSearchBarSlot() {
  return null;
}

export const NativeHeaderToolbar = Object.assign(NativeHeaderToolbarRoot, {
  Button: NativeHeaderToolbarButton,
  Custom: NativeHeaderToolbarCustom,
  Label: NativeHeaderToolbarLabel,
  Menu: Object.assign(NativeHeaderToolbarMenu, {
    Action: NativeHeaderToolbarMenuAction,
  }),
  MenuAction: NativeHeaderToolbarMenuAction,
  SearchBarSlot: NativeHeaderToolbarSearchBarSlot,
  Spacer: NativeHeaderToolbarSpacer,
});
