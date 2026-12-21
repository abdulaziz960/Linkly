import { CHAT_ATTACHMENT_FILE_FIELD, CHAT_ATTACHMENT_PAYLOAD_FIELD } from "../../lib/chat-attachment-limits";

/** The bytes of a picked file or a recording, which the review card keeps as a data URL to preview it. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]*)(?:;[^,]*)?;base64,([\s\S]*)$/.exec(dataUrl);
  if (!match) return null;
  let binary: string;
  try {
    binary = atob(match[2]);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: match[1] || "application/octet-stream" });
}

export function attachmentFormData(payload: unknown, file: Blob, fileName: string): FormData {
  const form = new FormData();
  form.set(CHAT_ATTACHMENT_PAYLOAD_FIELD, JSON.stringify(payload));
  form.set(CHAT_ATTACHMENT_FILE_FIELD, file, fileName);
  return form;
}

export type UploadResult = { status: number; contentType: string; body: unknown };

/**
 * POSTs a form and reports how much of it has gone up, from 0 to 1. fetch cannot report upload progress; XMLHttpRequest
 * can. Resolves with status 0 when the connection fails or `timeoutMs` passes without an answer.
 */
export function postWithUploadProgress(url: string, form: FormData, onUploaded: (share: number) => void, timeoutMs: number): Promise<UploadResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = timeoutMs;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onUploaded(event.loaded / event.total);
    };
    // Every byte is up: what is left is the server passing the file on to WhatsApp.
    xhr.upload.onload = () => onUploaded(1);
    const failed = () => resolve({ status: 0, contentType: "", body: null });
    xhr.onerror = failed;
    xhr.ontimeout = failed;
    xhr.onabort = failed;
    xhr.onload = () => {
      const contentType = xhr.getResponseHeader("content-type") || "";
      let body: unknown = null;
      if (contentType.includes("json")) {
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = null;
        }
      }
      resolve({ status: xhr.status, contentType, body });
    };
    xhr.send(form);
  });
}
