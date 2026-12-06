import {
  createWalletClient, encodeAbiParameters, http, keccak256, namehash, parseAbi, stringToHex, toHex,
  type Address, type Hex,
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize, packetToBytes } from 'viem/ens';
import { rpcUrl, sepoliaClient } from './resolve.ts';

export const ETH_REGISTRAR: Address = '0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3';
export const ETH_REGISTRY: Address = '0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4';
export const MOCK_USDC: Address = '0x240b0316Df57887DBBE58b586508b19e633a14aa';
export const FACTORY: Address = '0xDa70306C98E97eCe36F997a21368e53298572991';
export const RESOLVER_IMPL: Address = '0x115eb53F0c60696633855F90b138178Fb40b2b2C';
export const USER_REGISTRY_IMPL: Address = '0x0822d199699f0a9D378617817a1439663234a126';

export const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;
export const SUBNAME_ROLES = ((1n << 20n) | (1n << 24n) | (1n << 28n)) * (1n + (1n << 128n)) | (1n << 16n);
export const YEAR = 31_536_000n;
export const NO_REFERRER = toHex(0n, { size: 32 });

export const abi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function commitmentAt(bytes32) view returns (uint64)',
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'function proxyLogic() view returns (address)',
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function getExpiry(uint256 anyId) view returns (uint64)',
  'function getTokenId(uint256 anyId) view returns (uint256)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function getSubregistry(string label) view returns (address)',
  'function getResolver(string label) view returns (address)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function setText(bytes name, string key, string value)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) returns (bytes[])',
  'function grantSetterRoles(bytes setter, address account) returns (bool)',
  'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)',
  'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
]);
export const registryInitAbi = parseAbi(['function initialize((address account, uint256 roleBitmap)[] grants)']);

export const pub = sepoliaClient;
export const wallet = (account: PrivateKeyAccount) => createWalletClient({ account, chain: sepolia, transport: http(rpcUrl(), { timeout: 30000 }) });
export const txUrl = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
export const dnsName = (n: string) => toHex(packetToBytes(normalize(n)));
export const labelId = (label: string) => BigInt(keccak256(stringToHex(label)));

export function ownerAccount(): PrivateKeyAccount {
  const key = process.env.ENS_PRIVATE_KEY ?? process.env.HEDERA_PRIVATE_KEY;
  if (!key) throw new Error('set ENS_PRIVATE_KEY or HEDERA_PRIVATE_KEY in .env (a 0x-prefixed secp256k1 key)');
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('the ENS owner key must be 0x followed by 64 hex characters');
  return privateKeyToAccount(key as Hex);
}

export type Layout = { parent: string; mainResolver: Address; ownResolver: Address; subRegistry: Address };

export function predictor(owner: Address, proxyLogic: Address) {
  return (salt: bigint): Address => {
    const outer = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [owner, salt]));
    const init = `0x3d604d80600a3d3981f3363d3d373d3d3d363d73${proxyLogic.slice(2)}5af43d82803e903d91602b57fd5bf3${outer.slice(2)}` as Hex;
    return ('0x' + keccak256(`0xff${FACTORY.slice(2)}${outer.slice(2)}${keccak256(init).slice(2)}`).slice(26)) as Address;
  };
}

export const resolverSalt = (owner: Address, parent: string, version: bigint) => BigInt(keccak256(encodeAbiParameters(
  [{ type: 'bytes32' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }], [keccak256(stringToHex('OwnedResolver')), owner, namehash(parent), version])));
export const registrySalt = (parent: string) => BigInt(keccak256(encodeAbiParameters(
  [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }], [keccak256(stringToHex('UserRegistry')), namehash(parent), 0n])));

export async function layout(owner: Address, label: string): Promise<Layout> {
  const proxyLogic = await pub().readContract({ address: FACTORY, abi, functionName: 'proxyLogic' }) as Address;
  const predict = predictor(owner, proxyLogic);
  const parent = `${label}.eth`;
  return {
    parent,
    mainResolver: predict(resolverSalt(owner, parent, 0n)),
    ownResolver: predict(resolverSalt(owner, parent, 1n)),
    subRegistry: predict(registrySalt(parent)),
  };
}

export async function settled<T>(read: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try { const v = await read(); if (v || i >= tries) return v; }
    catch (e) { if (i >= tries) throw e; }
    await new Promise(r => setTimeout(r, 4000));
  }
}
