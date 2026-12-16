import { expect, test } from "bun:test";
import { createLovableOcrExtractor } from "../functions/_shared/lovable-ocr-provider.ts";
import { readOcrProvider } from "../functions/_shared/ocr-provider.ts";

const scan = { buf: new Uint8Array([1, 2, 255]).buffer, mimeType: "application/pdf", fileName: "PRIVATE.pdf" };
const success = { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "page" }] };

test("Lovable requires explicit selection and its own server credential", () => {
  const ready = (env: Record<string, string>) => readOcrProvider(name => env[name]).ready;
  expect(ready({ LOVABLE_API_KEY: "test" })).toBe(false);
  expect(ready({ KATI_OCR_PROVIDER: "lovable", OPENAI_API_KEY: "test" })).toBe(false);
  expect(ready({ KATI_OCR_PROVIDER: "lovable", LOVABLE_API_KEY: "test" })).toBe(true);
});

test("one gateway request carries the PDF window or image and excludes its private filename", async () => {
  for (const mimeType of ["application/pdf", "image/png"]) {
    let calls = 0;
    const extract = createLovableOcrExtractor("test", async (url, init) => {
      calls++;
      expect(url).toBe("https://ai.gateway.lovable.dev/v1/messages");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test");
      expect(init?.redirect).toBe("error");
      const body = JSON.parse(String(init?.body));
      expect(String(init?.body)).not.toContain(scan.fileName);
      expect(body.messages[0].content[0]).toEqual({ type: mimeType === "application/pdf" ? "document" : "image",
        source: { type: "base64", media_type: mimeType, data: "AQL/" } });
      return Response.json(success);
    });
    expect((await extract({ ...scan, mimeType })).text).toBe("page");
    expect(calls).toBe(1);
  }
});

test("truncated, refused, malformed and throttled results publish no text or private diagnostics", async () => {
  for (const reply of [
    Response.json({ ...success, stop_reason: "max_tokens" }),
    Response.json({ ...success, stop_reason: "refusal" }),
    Response.json({ ...success, content: [...success.content, { type: "tool_use", input: "PRIVATE" }] }),
    new Response("PRIVATE", { status: 429 }),
  ]) {
    const result = await createLovableOcrExtractor("test", async () => reply)(scan);
    expect(result.text).toBe("");
    expect(result.debug.error).toBeTruthy();
    expect(JSON.stringify(result.debug)).not.toContain("PRIVATE");
  }
});

test("reasoning metadata is excluded from completed OCR text and diagnostics", async () => {
  for (const metadata of [
    { type: "thinking", thinking: "PRIVATE_REASONING", signature: "PRIVATE_SIGNATURE" },
    { type: "redacted_thinking", data: "PRIVATE_DATA" },
  ]) {
    const reply = { ...success, content: [metadata, ...success.content] };
    const result = await createLovableOcrExtractor("test", async () => Response.json(reply))(scan);
    expect(result.text).toBe("page");
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    const onlyMetadata = await createLovableOcrExtractor("test", async () =>
      Response.json({ ...success, content: [metadata] }))(scan);
    expect(onlyMetadata.text).toBe("");
  }
});
