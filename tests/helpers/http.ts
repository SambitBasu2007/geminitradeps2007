import type { VercelRequest, VercelResponse } from "@vercel/node";

export interface FakeResponse {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  status(code: number): FakeResponse;
  json(body: unknown): FakeResponse;
  setHeader(name: string, value: string): FakeResponse;
}

export function makeRes(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    body: undefined,
    headers: {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
  };
  return res;
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}

export function makeReq(options: RequestOptions = {}): VercelRequest {
  return {
    method: options.method ?? "GET",
    headers: options.headers ?? {},
    query: options.query ?? {},
    body: options.body,
  } as unknown as VercelRequest;
}

export function asRes(res: FakeResponse): VercelResponse {
  return res as unknown as VercelResponse;
}
