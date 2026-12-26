import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as HttpBody from "effect/http/HttpBody";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

export const uploadAttachment = Effect.fn("Peer.uploadAttachment")(function* (
  httpClient: HttpClient.HttpClient,
  fileSystem: FileSystem.FileSystem,
  url: string,
  path: string,
  mimeType: string,
  sizeBytes: number,
) {
  const response = yield* httpClient
    .execute(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.setBody(HttpBody.stream(fileSystem.stream(path), mimeType, sizeBytes)),
      ),
    )
    .pipe(
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- the request error names the signed upload URL
          new ThreadHandoffError({
            reason: "failed",
            message: "The linked environment stopped answering mid-upload.",
          }),
      ),
    );
  if (response.status !== 204) {
    // The route answers a refusal with its reason as text.
    const detail = (yield* response.text.pipe(Effect.orElseSucceed(() => ""))).trim();
    return yield* new ThreadHandoffError({
      reason: "failed",
      message: `The linked environment refused the upload (HTTP ${response.status})${
        detail === "" ? "." : `: ${detail.slice(0, 300)}`
      }`,
    });
  }
});
