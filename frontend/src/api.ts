import { storage } from "@/src/utils/storage";

export const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL as string;
export const API_URL = `${BACKEND_URL}/api`;
const TOKEN_KEY = "auth_token";

let memToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function loadToken() {
  memToken = (await storage.secureGet(TOKEN_KEY, null)) as string | null;
  return memToken;
}

export async function saveToken(token: string | null) {
  memToken = token;
  if (token) await storage.secureSet(TOKEN_KEY, token);
  else await storage.secureRemove(TOKEN_KEY);
}

export function getToken() {
  return memToken;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function parseDetail(data: any, fallback: string): string {
  const d = data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d.length) {
    const m = String(d[0]?.msg ?? fallback);
    return m.replace(/^Value error, /, "");
  }
  return fallback;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (memToken) headers.Authorization = `Bearer ${memToken}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "No connection. Check your internet and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && memToken && !path.startsWith("/auth/login")) onUnauthorized?.();
    throw new ApiError(res.status, parseDetail(data, "Something went wrong"));
  }
  return data as T;
}

export function mediaUrl(path?: string | null, withToken = false) {
  if (!path) return null;
  const url = `${BACKEND_URL}${path}`;
  return withToken && memToken ? `${url}&token=${encodeURIComponent(memToken)}` : url;
}
