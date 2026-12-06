import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import {
  BasicFactory, GuardController, MetaTransactionSigner, RuntimeRBAC, TxAction,
  getOfficialAddress, getOfficialBasicMint, resolveOfficialNetwork, basicFactorySendGasLimit,
} from '@bloxchain/sdk';
import { createWalletClient, http, keccak256, stringToHex, toFunctionSelector, type Address, type Hex } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { pub } from '../ens/chain.ts';
import { rpcUrl } from '../ens/resolve.ts';

export const network = resolveOfficialNetwork(official as any, sepolia.id);
export const MINT = getOfficialBasicMint(network);
export const RBAC_DEFS = getOfficialAddress(network, 'RuntimeRBACDefinitions');
export const GUARD_DEFS = getOfficialAddress(network, 'GuardControllerDefinitions');
export const MINT_GAS = basicFactorySendGasLimit(network);
export const CATALOG = (official as any).catalog?.id as string;

export const INDEX = 0n;
export const SALT = keccak256(stringToHex('myana governed agent account'));
export const TIMELOCK = 86_400n;

export const SET_TEXT_SIG = 'setText(bytes,string,string)';
export const SET_TEXT = toFunctionSelector(`function ${SET_TEXT_SIG}`);
export const OPERATION = 'ENS_SET_TEXT';
export const OPERATION_TYPE = keccak256(stringToHex(OPERATION));

export const AGENT_ROLE = 'MYANA_AGENT';
export const RELAY_ROLE = 'MYANA_AGENT_RELAY';
export const roleHash = (name: string) => keccak256(stringToHex(name));
export const OWNER_ROLE = roleHash('OWNER_ROLE');
export const BROADCASTER_ROLE = roleHash('BROADCASTER_ROLE');
export const RECOVERY_ROLE = roleHash('RECOVERY_ROLE');

export const bit = (...a: number[]) => a.reduce((m, x) => m | (1 << x), 0);
export const SET_TEXT_ACTIONS = [
  TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.SIGN_META_APPROVE,
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_APPROVE,
];

export const chain = sepolia;
export const walletOf = (a: PrivateKeyAccount) => createWalletClient({ account: a, chain, transport: http(rpcUrl(), { timeout: 30000 }) });
export const factory = (a?: PrivateKeyAccount) => new BasicFactory(pub() as any, a && walletOf(a) as any, MINT.factory, chain, MINT_GAS);
export const guard = (addr: Address, a?: PrivateKeyAccount, readAs?: Address) => new GuardController(pub() as any, a && walletOf(a) as any, addr, chain, readAs);
export const rbac = (addr: Address, a?: PrivateKeyAccount, readAs?: Address) => new RuntimeRBAC(pub() as any, a && walletOf(a) as any, addr, chain, readAs);
export const signer = (addr: Address, a: PrivateKeyAccount) => new MetaTransactionSigner(pub() as any, walletOf(a) as any, addr, chain);

export const predictAccount = (owner: Address): Address =>
  BasicFactory.computeCloneAddress(MINT.factory, MINT.implementation, { deployer: owner, initialOwner: owner, index: INDEX, salt: SALT });

export type { Hex };
