import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { deletePendingAttachmentUpload } from "@t3tools/client-runtime/state/attachments";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
} from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, mSource as m } from "gt-react";
import {
  compressImageToByteLimit,
  isHeicImageFile,
  prepareImageForAttachment,
} from "~/lib/imageCompression";
import { attachmentEnvironment } from "~/state/attachments";
import { readPreparedConnection } from "~/state/session";

type SupportedUploadImageMimeType = (typeof PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES)[number];

const SUPPORTED_UPLOAD_IMAGE_MIME_SET = new Set<string>(
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
);

function asSupportedUploadImageMimeType(mimeType: string): SupportedUploadImageMimeType | null {
  const normalized = mimeType.toLowerCase();
  return SUPPORTED_UPLOAD_IMAGE_MIME_SET.has(normalized)
    ? (normalized as SupportedUploadImageMimeType)
    : null;
}

const IMAGE_FILE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i;
const GENERIC_CLIPBOARD_NAME_RE = /^(?:image|pasted[-_\s]?image|screenshot)(?:\.[a-z0-9]+)?$/i;

export function isCanvasImageFile(file: Pick<File, "name" | "type">): boolean {
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
    return true;
  }
  if (isHeicImageFile(file)) {
    return true;
  }
  return (
    (file.type === "" || file.type === "application/octet-stream") &&
    IMAGE_FILE_EXTENSION_RE.test(file.name)
  );
}

export function extractImageFilesFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined,
): File[] {
  if (!dataTransfer) return [];
  const files: File[] = [];
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file && isCanvasImageFile(file)) {
        files.push(file);
      }
    }
  }
  if (files.length === 0 && dataTransfer.files && dataTransfer.files.length > 0) {
    for (const file of Array.from(dataTransfer.files)) {
      if (isCanvasImageFile(file)) {
        files.push(file);
      }
    }
  }
  return files;
}

export function deriveCanvasImageTitle(file: Pick<File, "name">, fallbackTitle: string): string {
  const raw = file.name.trim();
  if (!raw || GENERIC_CLIPBOARD_NAME_RE.test(raw)) {
    return fallbackTitle;
  }
  const withoutExtension = raw.replace(/\.[a-z0-9]{1,8}$/i, "").trim();
  return withoutExtension || fallbackTitle;
}

async function readImageDimensionsFromBlob(
  file: Blob,
): Promise<{ readonly width: number; readonly height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (size.width > 0 && size.height > 0) {
        return size;
      }
    } catch {
      // Fall back to HTMLImageElement decoding below.
    }
  }
  if (typeof Image === "undefined" || typeof URL === "undefined") {
    return { width: 800, height: 600 };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<{ readonly width: number; readonly height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => {
        resolve({
          width: img.naturalWidth > 0 ? img.naturalWidth : 800,
          height: img.naturalHeight > 0 ? img.naturalHeight : 600,
        });
      };
      img.onerror = () => resolve({ width: 800, height: 600 });
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export type CanvasImageUploadResult =
  | {
      readonly ok: true;
      readonly attachmentId: string;
      readonly width: number;
      readonly height: number;
      readonly title: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export async function uploadCanvasImageFile(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly file: File;
  readonly fallbackTitle: string;
}): Promise<CanvasImageUploadResult> {
  const prepared = await prepareImageForAttachment(input.file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
  if (!prepared.ok) {
    return {
      ok: false,
      error:
        prepared.reason === "too-large"
          ? m(msg`Image is too large to upload.`)
          : m(msg`Could not read this image file.`),
    };
  }

  let fileToUpload = prepared.file;
  let mimeType = asSupportedUploadImageMimeType(fileToUpload.type);
  if (mimeType === null) {
    const converted = await compressImageToByteLimit(
      fileToUpload,
      PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      { preferredMimeType: "image/jpeg" },
    );
    if (!converted.ok) {
      return {
        ok: false,
        error:
          converted.reason === "too-large"
            ? m(msg`Image is too large to upload.`)
            : m(msg`Could not read this image file.`),
      };
    }
    fileToUpload = converted.file;
    mimeType = asSupportedUploadImageMimeType(fileToUpload.type) ?? "image/png";
  }
  const dimensions = prepared.imageSize ?? (await readImageDimensionsFromBlob(fileToUpload));
  const title = deriveCanvasImageTitle(input.file, input.fallbackTitle);

  const minted = await runAtomCommand(
    input.registry,
    attachmentEnvironment.createUploadUrl,
    {
      environmentId: input.environmentId,
      input: {
        type: "image",
        name: fileToUpload.name || "image.png",
        mimeType,
        sizeBytes: fileToUpload.size,
      },
    },
    { label: "canvas:create-image-upload-url", reportFailure: false, reportDefect: true },
  );
  if (minted._tag === "Failure") {
    return {
      ok: false,
      error:
        thrownErrorMessage(squashAtomCommandFailure(minted), m) ??
        m(msg`Failed to prepare image upload.`),
    };
  }

  const preparedConnection = readPreparedConnection(input.environmentId);
  const httpBaseUrl = preparedConnection?.httpBaseUrl ?? null;
  const uploadUrl =
    httpBaseUrl !== null ? resolveAssetUrl(httpBaseUrl, minted.value.relativeUrl) : null;
  if (!uploadUrl) {
    deletePendingAttachmentUpload({
      registry: input.registry,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      attachmentId: minted.value.attachmentId,
    });
    return { ok: false, error: m(msg`The environment is not connected.`) };
  }

  try {
    const response = await fetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": mimeType },
      body: fileToUpload,
    });
    if (!response.ok) {
      throw new Error(m(msg`Upload rejected (${{ status: response.status }})`));
    }
  } catch (error) {
    deletePendingAttachmentUpload({
      registry: input.registry,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      attachmentId: minted.value.attachmentId,
    });
    return {
      ok: false,
      error: error instanceof Error ? error.message : m(msg`Failed to upload image.`),
    };
  }

  return {
    ok: true,
    attachmentId: minted.value.attachmentId,
    width: dimensions.width,
    height: dimensions.height,
    title,
  };
}
