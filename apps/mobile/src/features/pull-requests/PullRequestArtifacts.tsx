import { pullRequestArtifactDocument } from "@t3tools/shared/pullRequestArtifact";
import { WebView } from "react-native-webview";
import { useGT, useMessages } from "gt-react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { openOnProviderLabel } from "./pullRequestActions";
import { Button } from "../../components/ui/Button";
import {
  type PullRequestArtifactPage,
  type PullRequestArtifactSelection,
} from "@t3tools/client-runtime/state/pull-requests";
import { useState } from "react";
import { Platform, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { PullRequestCardGroup, PullRequestCardRow } from "./PullRequestControls";
import { PullRequestMarkdown } from "./PullRequestMarkdown";

function HtmlArtifact({
  target,
  number,
  updatedAt,
}: {
  target: PullRequestArtifactPage["target"];
  number: number;
  updatedAt: string;
}) {
  const gt = useGT();
  const [approved, setApproved] = useState<string | null>(null);
  const { data, error } = useEnvironmentQuery(
    composerPullRequests.artifacts({
      ...target,
      input: { ...target.input, html: { number, updatedAt } },
    }),
  );
  const html = data?.html;
  if (html === undefined) {
    return error || data ? (
      <Text className="text-sm text-foreground-muted">{error ?? gt`Preview unavailable`}</Text>
    ) : (
      <AppActivityIndicator />
    );
  }
  const preview = approved === html;
  return (
    <>
      <SegmentedControl
        options={[
          { value: "source", label: gt({ context: "file view mode, raw source text" })`Source` },
          { value: "preview", label: gt({ context: "file view mode" })`Preview` },
        ]}
        selected={preview ? "preview" : "source"}
        onSelect={(mode) => setApproved(mode === "preview" ? html : null)}
      />
      <View className="h-96 overflow-hidden rounded-xl">
        <WebView
          key={preview ? "preview" : "source"}
          source={{ html: pullRequestArtifactDocument(html, preview) }}
          javaScriptEnabled={preview}
          allowFileAccess={false}
          incognito={Platform.OS === "ios"}
          cacheEnabled={false}
          nestedScrollEnabled
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={({ url }) =>
            url === "about:blank" || url === "about:srcdoc"
          }
        />
      </View>
    </>
  );
}

export function PullRequestArtifacts({
  view,
  onSelect,
}: {
  readonly view: PullRequestArtifactPage;
  readonly onSelect: (selection: PullRequestArtifactSelection) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { url, revision, expanded, target } = view;
  const { page } = target.input;
  const select = (page: number, expanded: number | null) => onSelect({ revision, page, expanded });
  const { data, error, refresh, isPending } = useEnvironmentQuery(
    composerPullRequests.artifacts(target),
  );
  return (
    <View className="gap-3">
      {error ? (
        <PullRequestCardGroup>
          <PullRequestCardRow
            title={gt`Could not load artifacts`}
            detail={error}
            value={gt`Retry`}
            icon="arrow.clockwise"
            onPress={isPending ? undefined : refresh}
            last
          />
        </PullRequestCardGroup>
      ) : !data || !data.items.length ? (
        <Text className="py-6 text-center text-sm text-foreground-muted">
          {data ? gt`No artifacts for this revision` : gt`Loading…`}
        </Text>
      ) : null}
      {data?.items.map((item) => {
        const expandable = item.markdown !== null || item.htmlUpdatedAt !== undefined;
        const open = expandable && expanded === item.number;
        const artifactUrl = `${url}/${item.number}`;
        const openLink = () => void tryOpenExternalUrl(artifactUrl, "pull-request");
        return (
          <PullRequestCardGroup key={item.number}>
            <PullRequestCardRow
              title={item.name}
              icon={expandable ? "doc.text" : "arrow.up.right"}
              detail={[item.author && `@${item.author}`, item.commitSha?.slice(0, 7)]
                .filter(Boolean)
                .join(" · ")}
              expanded={expandable ? open : undefined}
              onPress={expandable ? () => select(page, open ? null : item.number) : openLink}
              last={!open}
            />
            {open ? (
              <View className="gap-3 p-4">
                {item.htmlUpdatedAt !== undefined ? (
                  <HtmlArtifact
                    key={item.htmlUpdatedAt}
                    target={target}
                    number={item.number}
                    updatedAt={item.htmlUpdatedAt}
                  />
                ) : item.markdown !== null ? (
                  <PullRequestMarkdown markdown={item.markdown} artifactUrl={artifactUrl} />
                ) : null}
                <Button
                  label={openOnProviderLabel(view.provider, messages)}
                  tone="text"
                  icon="arrow.up.right"
                  onPress={openLink}
                />
              </View>
            ) : null}
          </PullRequestCardGroup>
        );
      })}
      {page > 1 || data?.hasNextPage ? (
        <View className="flex-row justify-between">
          <Button
            label={gt`Previous`}
            disabled={page === 1}
            onPress={() => select(page - 1, null)}
          />
          <Button
            label={gt`Next`}
            disabled={!data?.hasNextPage}
            onPress={() => select(page + 1, null)}
          />
        </View>
      ) : null}
    </View>
  );
}
