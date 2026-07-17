"use client";

import * as tus from "tus-js-client";
import { createClient } from "./client";

export const MEDIA_BUCKET = "bowin-media";
const CHUNK_SIZE = 6 * 1024 * 1024;

export async function uploadMedia(
  file: File,
  objectName: string,
  onProgress?: (percentage: number) => void,
) {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");

  const endpoint = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable`;
  const apiKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

  await new Promise<void>((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint,
      retryDelays: [0, 1000, 3000, 5000],
      headers: {
        authorization: `Bearer ${session.access_token}`,
        apikey: apiKey,
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: CHUNK_SIZE,
      metadata: {
        bucketName: MEDIA_BUCKET,
        objectName,
        contentType: file.type,
        cacheControl: "3600",
      },
      onError(error) {
        reject(error);
      },
      onProgress(uploaded, total) {
        if (total > 0) onProgress?.((uploaded / total) * 100);
      },
      onSuccess() {
        resolve();
      },
    });

    void upload.findPreviousUploads().then((previousUploads) => {
      if (previousUploads[0]) upload.resumeFromPreviousUpload(previousUploads[0]);
      upload.start();
    }, reject);
  });
}

export function extensionForVideo(contentType: string) {
  if (contentType.includes("quicktime")) return "mov";
  if (contentType.includes("mp4")) return "mp4";
  if (contentType.includes("x-m4v")) return "m4v";
  return "webm";
}
