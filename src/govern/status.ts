// The agent reports what it just did by setting its own ENS agent-status record through the governed account.
import { existsSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { ownerAccount, settled, txUrl } from '../ens/chain.ts';
import { delegateFile, delegateKey } from '../ens/state.ts';
import { guard } from './chain.ts';
import { SEND, intent } from './demo.ts';
import { sendChecked } from './meta.ts';
import { observe } from './setup.ts';

export type Published = { name?: string; account?: string; url?: string; skipped?: string };

export async function publishStatus(value: string): Promise<Published> {
  if (!existsSync(delegateFile())) return { skipped: 'no agent key yet (run: myana govern setup --execute)' };
  const agent = privateKeyToAccount(delegateKey().key);
  const o = await observe(ownerAccount().address, agent.address);
  if (!o.minted || !o.agentRole || !o.ensGrant) return { skipped: 'the governed account is not set up (run: myana govern setup --execute)' };
  const signed = await settled(() => intent(o, agent, o.resolver, o.name, value));
  const r = await sendChecked('status', () => guard(o.account, agent).requestAndApproveExecution(signed, { from: agent.address, gas: SEND.allowed }), o.account, () => {});
  return { name: o.name, account: o.account, url: txUrl(r.transactionHash) };
}
