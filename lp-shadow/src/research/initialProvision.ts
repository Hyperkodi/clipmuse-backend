export type RpcTokenBalance = {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { uiAmountString: string };
};

export type ProvisionTransaction = {
  blockTime: number | null;
  meta: {
    preTokenBalances?: RpcTokenBalance[];
    postTokenBalances?: RpcTokenBalance[];
    logMessages?: string[] | null;
  } | null;
};

export type PoolVaultDelta = { mint: string; amount: number };

export function hasLiquidityInstruction(
  transaction: ProvisionTransaction,
  kind: 'ADD' | 'REMOVE',
): boolean {
  const pattern = kind === 'ADD' ? /Instruction: AddLiquidity/i : /Instruction: RemoveLiquidity/i;
  return transaction.meta?.logMessages?.some((line) => pattern.test(line)) ?? false;
}

/** Extract positive token deltas in vaults owned by the DLMM pair account. */
export function addedPoolVaultAmounts(
  transaction: ProvisionTransaction,
  poolAddress: string,
): PoolVaultDelta[] {
  if (!transaction.meta) return [];
  const previous = new Map(
    (transaction.meta.preTokenBalances ?? []).map((balance) => [
      `${balance.accountIndex}|${balance.mint}`,
      Number(balance.uiTokenAmount.uiAmountString),
    ]),
  );
  const byMint = new Map<string, number>();
  for (const balance of transaction.meta.postTokenBalances ?? []) {
    if (balance.owner !== poolAddress) continue;
    const after = Number(balance.uiTokenAmount.uiAmountString);
    const before = previous.get(`${balance.accountIndex}|${balance.mint}`) ?? 0;
    const delta = after - before;
    if (Number.isFinite(delta) && delta > 0) {
      byMint.set(balance.mint, (byMint.get(balance.mint) ?? 0) + delta);
    }
  }
  return [...byMint.entries()].map(([mint, amount]) => ({ mint, amount }));
}
