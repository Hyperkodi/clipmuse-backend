import { describe, expect, it } from 'vitest';
import {
  addedPoolVaultAmounts,
  hasLiquidityInstruction,
  type ProvisionTransaction,
} from '../src/research/initialProvision.js';

const transaction: ProvisionTransaction = {
  blockTime: 1_700_000_000,
  meta: {
    logMessages: ['Program log: Instruction: AddLiquidityByStrategy2'],
    preTokenBalances: [
      { accountIndex: 5, mint: 'SOL', owner: 'pool', uiTokenAmount: { uiAmountString: '0' } },
      { accountIndex: 8, mint: 'TOKEN', owner: 'pool', uiTokenAmount: { uiAmountString: '5' } },
    ],
    postTokenBalances: [
      { accountIndex: 5, mint: 'SOL', owner: 'pool', uiTokenAmount: { uiAmountString: '10' } },
      { accountIndex: 8, mint: 'TOKEN', owner: 'pool', uiTokenAmount: { uiAmountString: '1005' } },
      { accountIndex: 9, mint: 'TOKEN', owner: 'founder', uiTokenAmount: { uiAmountString: '1' } },
    ],
  },
};

describe('initial provision transaction decoding', () => {
  it('recognizes add and remove instructions from program logs', () => {
    expect(hasLiquidityInstruction(transaction, 'ADD')).toBe(true);
    expect(hasLiquidityInstruction(transaction, 'REMOVE')).toBe(false);
    expect(hasLiquidityInstruction({
      ...transaction,
      meta: { ...transaction.meta!, logMessages: ['Instruction: RemoveLiquidityByRange2'] },
    }, 'REMOVE')).toBe(true);
  });

  it('extracts only positive pool-owned vault deltas', () => {
    expect(addedPoolVaultAmounts(transaction, 'pool')).toEqual([
      { mint: 'SOL', amount: 10 },
      { mint: 'TOKEN', amount: 1_000 },
    ]);
  });
});
