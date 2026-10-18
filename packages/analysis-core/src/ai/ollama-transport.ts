import { request } from "undici";

// Disable HTTP header/body deadlines for local inference, which may run for a
// long time without returning headers. Keep the OpenAI transport unchanged.
export async function postOllama(
  url: string,
  init: { headers: Record<string, string>; body: string },
): Promise<Response> {
  const response = await request(url, {
    method: "POST",
    headers: init.headers,
    body: init.body,
    headersTimeout: 0,
    bodyTimeout: 0,
  });
  const text = await response.body.text();
  return new Response(text || null, { status: response.statusCode });
}
