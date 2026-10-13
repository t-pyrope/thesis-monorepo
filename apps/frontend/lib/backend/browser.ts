export function traditionalBrowserOrigin(): string | null {
  if (process.env.NEXT_PUBLIC_BACKEND_MODE !== "traditional") return null;
  const value = process.env.TRADITIONAL_BACKEND_URL;
  if (!value) throw new Error("TRADITIONAL_BACKEND_URL is required");
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Traditional backend URL must be an HTTP(S) origin");
  }
  return url.origin;
}

export function browserRequest(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const origin = traditionalBrowserOrigin();

  return fetch(origin ? `${origin}${path}` : `/api${path}`, {
    ...init,
    credentials: origin ? "include" : "same-origin",
    cache: "no-store",
  });
}
