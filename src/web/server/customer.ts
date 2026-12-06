// The reference customer, dca.myana-agents.eth: its ENS records, Hedera account and governed account, each read live and failing soft.
import { existsSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { DEFAULT_LIMITS } from '../../defi/decide.ts';
import { ownerAccount, txUrl as etherscanTx } from '../../ens/chain.ts';
import { loadFleet } from '../../ens/fleet.ts';
import { resolveFresh } from '../../ens/resolve.ts';
import { delegateFile, delegateKey } from '../../ens/state.ts';
import { AGENT_ROLE, RELAY_ROLE, SET_TEXT, SET_TEXT_SIG, guard } from '../../govern/chain.ts';
import { observe } from '../../govern/setup.ts';
import { agentAccount } from '../../pay/agent.ts';
import { feeHbar } from '../../pay/quote.ts';

const etherscanAddress = (a: string) => `https://sepolia.etherscan.io/address/${a}`;
const soft = async <T>(read: () => Promise<T>) => {
  try { return { ok: true as const, ...(await read()) }; }
  catch (e) { return { ok: false as const, note: (e as Error).message.split('\n')[0].slice(0, 200) }; }
};

function names() {
  const f = loadFleet();
  const dca = f.agents.find(a => a.ownResolver) ?? f.agents[0];
  return { name: `${dca.label}.${f.label}.eth` };
}

const agentAddress = () => (existsSync(delegateFile()) ? privateKeyToAccount(delegateKey().key).address : undefined);

async function ens() {
  const { name } = names();
  const keys = ['agent-context', 'agent-status', 'agent-endpoint[web]', 'agent-endpoint[mcp]'];
  const r = await resolveFresh(name, keys);
  if (!r) throw new Error(`${name} has no records on Sepolia`);
  return { name, address: r.address, records: keys.filter(k => r.texts[k]).map(k => ({ key: k, value: r.texts[k] })), url: `https://sepolia.app.ens.domains/${name}` };
}

async function hedera() {
  const a = await agentAccount();
  if (!a) throw new Error('the agent has no Hedera account yet (fund it: ./bin/myana agent fund --hbar 10 --execute)');
  return { accountId: a.accountId, address: a.address, balanceHbar: a.balanceHbar, sauce: a.sauce ?? 0, associated: a.associated, url: `https://hashscan.io/testnet/account/${a.accountId}` };
}

async function governed() {
  const agent = agentAddress();
  if (!agent) throw new Error('no agent key yet (run: ./bin/myana govern setup --execute)');
  const owner = ownerAccount().address;
  const o = await observe(owner, agent);
  let targets: string[] = [];
  if (o.registered) targets = await guard(o.account, undefined, owner).getFunctionWhitelistTargets(SET_TEXT).catch(() => [] as string[]);
  return {
    account: o.account, url: etherscanAddress(o.account), minted: o.minted, officialClone: o.isClone,
    owner: { address: o.owner, roles: ['OWNER_ROLE', 'BROADCASTER_ROLE', 'RECOVERY_ROLE'], url: etherscanAddress(o.owner) },
    agent: { address: o.agent, roles: o.agentRole ? [AGENT_ROLE, RELAY_ROLE] : [], url: etherscanAddress(o.agent) },
    policy: { fn: SET_TEXT_SIG, selector: SET_TEXT, targets: targets.length ? targets : o.whitelisted ? [o.resolver] : [], resolver: o.resolver, name: o.name, key: 'agent-status', ensGrant: o.ensGrant },
    txs: Object.entries(o.state.txs).map(([step, hash]) => ({ step, hash, url: etherscanTx(hash) })),
  };
}

export async function customerView() {
  const [e, h, g] = await Promise.all([soft(ens), soft(hedera), soft(governed)]);
  return { name: names().name, key: agentAddress(), ens: e, hedera: h, governed: g, limits: DEFAULT_LIMITS, feeHbar: feeHbar() };
}
