// Public mode: the public base URL, who is asking, request bodies, and the operator password.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { take } from './limits.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_BODY = 64 * 1024;

export const publicUrl = () => process.env.MYANA_PUBLIC_URL?.replace(/\/+$/, '') || undefined;

export function visitor(req: IncomingMessage) {
  const forwarded = req.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0].trim();
  return (publicUrl() && first) || req.socket.remoteAddress || 'unknown';
}

export async function readText(req: IncomingMessage) {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) throw new HttpError(413, 'request too large (64 KB at most)');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request too large (64 KB at most)');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export const operatorRequired = () => Boolean(process.env.MYANA_OPERATOR_PASSWORD);

const digest = (s: string) => createHash('sha256').update(s).digest();

export function checkOperator(req: IncomingMessage) {
  const password = process.env.MYANA_OPERATOR_PASSWORD;
  if (!password) return;
  const given = req.headers['x-myana-operator'];
  if (typeof given !== 'string' || !given) throw new HttpError(403, 'operator only: this spends from Myana\'s own testnet keys');
  if (!timingSafeEqual(digest(given), digest(password))) {
    take('operator', visitor(req))();
    throw new HttpError(403, 'wrong operator password');
  }
}
