import { useGT } from "gt-react-native";

import type {
  ReviewHeaderInput,
  ReviewHeaderPresentation,
} from "./useReviewHeaderPresentation.types";

export function useReviewHeaderPresentation(props: ReviewHeaderInput): ReviewHeaderPresentation {
  const gt = useGT();
  return {
    title: gt`Review changes`,
    subtitle: props.androidSubtitle || gt`Select a diff`,
    gitMenu: null,
    menuIcon: "ellipsis.circle",
    refreshAction: {
      id: "refresh",
      title: gt`Refresh current diff`,
      disabled: !props.selectedSection || props.selectedSection.isLoading,
      onPress: () => {
        void props.onRefresh();
      },
    },
  };
}
