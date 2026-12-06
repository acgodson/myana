// Live ENS reads on Sepolia through the Universal Resolver, which already follows ENSv2.
// All records of a name are read in one call (a resolver multicall wrapped in resolve()),
// because one request per record got rate-limited on the public node and records went missing.
// Results are cached for the life of the process.
import {
  BaseError, createPublicClient, decodeFunctionResult, encodeFunctionData, http, namehash, parseAbi, toHex, zeroAddress,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { normalize, packetToBytes } from 'viem/ens';
import type { Resolved } from './records.ts';

export const rpcUrl = () => process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const TIMEOUT = 8000;
const UNIVERSAL_RESOLVER = sepolia.contracts.ensUniversalResolver.address;

const urAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes, address)',
  'error ResolverNotFound(bytes name)',
]);
const resolverAbi = parseAbi([
  'function multicall(bytes[] data) returns (bytes[])',
  'function addr(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)',
]);

let client: ReturnType<typeof makeClient> | undefined;
const makeClient = () => createPublicClient({ chain: sepolia, transport: http(rpcUrl(), { timeout: TIMEOUT, retryCount: 2 }) });
export const sepoliaClient = () => (client ??= makeClient());

const cache = new Map<string, Promise<Resolved | null>>();

/** Address and the given text keys of one name. Null when the name is invalid, has no resolver or no records, or the read fails. */
export function resolveName(name: string, keys: string[]): Promise<Resolved | null> {
  const k = `${name}\n${keys.join('\n')}`;
  if (!cache.has(k)) cache.set(k, read(name, keys).catch(() => null));
  return cache.get(k)!;
}

/** The same read without the cache, for checking a record right after writing it. */
export const resolveFresh = (name: string, keys: string[]) => read(name, keys);

async function read(raw: string, keys: string[]): Promise<Resolved | null> {
  let name: string;
  try { name = normalize(raw); } catch { return null; }
  const node = namehash(name);
  const calls = [
    encodeFunctionData({ abi: resolverAbi, functionName: 'addr', args: [node] }),
    ...keys.map(key => encodeFunctionData({ abi: resolverAbi, functionName: 'text', args: [node, key] })),
  ];
  let data: Hex;
  try {
    [data] = await sepoliaClient().readContract({
      address: UNIVERSAL_RESOLVER, abi: urAbi, functionName: 'resolve',
      args: [toHex(packetToBytes(name)), encodeFunctionData({ abi: resolverAbi, functionName: 'multicall', args: [calls] })],
    });
  } catch (e) {
    if (e instanceof BaseError && e.message.includes('ResolverNotFound')) return null;  // not registered: nothing to retry
    throw e;
  }
  const results = decodeFunctionResult({ abi: resolverAbi, functionName: 'multicall', data });
  // A record the resolver does not support comes back as error bytes; it just counts as missing.
  const decode = (fn: 'addr' | 'text', x: Hex) => { try { return String(decodeFunctionResult({ abi: resolverAbi, functionName: fn, data: x })); } catch { return ''; } };
  const address = decode('addr', results[0]);
  const texts: Record<string, string> = {};
  keys.forEach((key, i) => { const v = decode('text', results[i + 1]).trim(); if (v) texts[key] = v; });
  const hasAddress = /^0x[0-9a-fA-F]{40}$/.test(address) && address !== zeroAddress;
  if (!hasAddress && !Object.keys(texts).length) return null;
  return { name, address: hasAddress ? address : undefined, texts };
}

export async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}
