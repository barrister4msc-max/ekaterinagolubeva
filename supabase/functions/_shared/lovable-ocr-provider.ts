import { arrayBufferToBase64, diagnosticMime } from "./gemini-ocr-provider.ts";

const model = "anthropic/claude-haiku-5-5";
const endpoint = "https://ai.gateway.lovable.dev/v1/messages";

export function createLovableOcrExtractor(key: string, fetcher: typeof fetch = fetch) {
  return async (params: {
    buf: ArrayBuffer;
    mimeType: string;
    fileName: string;
    signal?: AbortSignal;
  }): Promise<{ text: string; debug: Record<string, unknown> }> => {
    const { buf, mimeType, signal } = params;
    const debug = { provider: "lovable", model, mimeType: diagnosticMime(mimeType), byteLength: buf.byteLength };
    if (!key) return { text: "", debug: { ...debug, error: "provider_not_configured" } };
    if (!["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
      return { text: "", debug: { ...debug, error: "ocr_format_unsupported" } };
    }
    const timeout = AbortSignal.timeout(90_000);
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model, max_tokens: 8192,
          messages: [{ role: "user", content: [
            { type: mimeType === "application/pdf" ? "document" : "image",
              source: { type: "base64", media_type: mimeType, data: arrayBufferToBase64(buf) } },
            { type: "text", text: "Извлеки весь читаемый текст с изображения/скана. Верни только текст. Если текста нет — верни пустую строку." },
          ] }],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { text: "", debug: { ...debug, http_status: response.status, error: "provider_http_error" } };
      }
      const data = await response.json();
      if (data?.type !== "message" || data.role !== "assistant" || data.stop_reason !== "end_turn" ||
          !Array.isArray(data.content) || !data.content.length || data.error) {
        return { text: "", debug: { ...debug, error: "ocr_response_incomplete" } };
      }
      const parts: string[] = [];
      for (const block of data.content) {
        // Reasoning metadata is not part of the extracted document.
        if (block?.type === "thinking" || block?.type === "redacted_thinking") continue;
        if (block?.type !== "text" || typeof block.text !== "string") {
          return { text: "", debug: { ...debug, error: "ocr_response_invalid" } };
        }
        parts.push(block.text);
      }
      const text = parts.join("\n").trim();
      return { text, debug: { ...debug, candidate_text_length: text.length } };
    } catch {
      throw new Error("ocr_provider_exception");
    }
  };
}
