export interface PdfPreviewProps {
  readonly uri: string;
  /** Mints a fresh URL for Retry, since a reconnect can move the environment to a new address. */
  readonly refreshUri?: () => Promise<string | null>;
}
