/**
 * Public, read-only Devnet candidate inspection. This script accepts only a
 * public wallet address and explicit lamport budgets; it does not load .env,
 * private keys, custody material, or a transaction builder.
 */

import { Connection, type PublicKey } from '@solana/web3.js';
import {
  inspectCappedDevnetInitialLiquidityCandidate,
  type CappedInitialLiquidityPreflightBudget,
  type CappedInitialLiquidityReadOnlyRpc,
} from '../src/devnet/cappedInitialLiquidityPreflight.js';

const USAGE = [
  'usage: pnpm devnet:preflight -- <public-wallet> <run-id>',
  '<max-spend-lamports> <liquidity-lamports> <overhead-lamports>',
  '<minimum-reserve-lamports> [rpc-endpoint]',
].join(' ');

function parseLamports(label: string, value: string | undefined): bigint {
  if (value === undefined || !/^-?\d+$/.test(value)) {
    throw new Error(`${label} must be an explicit base-10 integer lamport amount.`);
  }
  return BigInt(value);
}

function json(value: unknown): string {
  return JSON.stringify(value, (_key, nestedValue: unknown) => (
    typeof nestedValue === 'bigint' ? nestedValue.toString() : nestedValue
  ), 2);
}

async function main(): Promise<void> {
  // pnpm may preserve the argument separator for package scripts on Windows.
  // Accept either form while still requiring every budget amount explicitly.
  const cliArgs = process.argv.slice(2);
  const args = cliArgs[0] === '--' ? cliArgs.slice(1) : cliArgs;
  const [
    publicWalletAddress,
    runId,
    maxSpendLamportsText,
    liquidityLamportsText,
    overheadLamportsText,
    minimumReserveLamportsText,
    endpoint = 'https://api.devnet.solana.com',
  ] = args;
  if (
    args.length < 6 ||
    args.length > 7 ||
    publicWalletAddress === undefined ||
    runId === undefined ||
    maxSpendLamportsText === undefined ||
    liquidityLamportsText === undefined ||
    overheadLamportsText === undefined ||
    minimumReserveLamportsText === undefined
  ) {
    throw new Error(USAGE);
  }

  const budget: CappedInitialLiquidityPreflightBudget = {
    maxSpendLamports: parseLamports('max-spend-lamports', maxSpendLamportsText),
    liquidityLamports: parseLamports('liquidity-lamports', liquidityLamportsText),
    overheadLamports: parseLamports('overhead-lamports', overheadLamportsText),
    minimumReserveLamports: parseLamports('minimum-reserve-lamports', minimumReserveLamportsText),
  };
  const connection = new Connection(endpoint, 'confirmed');
  const rpc: CappedInitialLiquidityReadOnlyRpc = {
    getGenesisHash: () => connection.getGenesisHash(),
    async getBalanceLamports(owner: PublicKey): Promise<bigint> {
      return BigInt(await connection.getBalance(owner, 'confirmed'));
    },
    async countTokenAccountsByOwner(owner: PublicKey, programId: PublicKey): Promise<number> {
      const accounts = await connection.getTokenAccountsByOwner(owner, { programId }, 'confirmed');
      return accounts.value.length;
    },
  };

  const report = await inspectCappedDevnetInitialLiquidityCandidate(rpc, {
    publicWalletAddress,
    runId,
    budget,
  });
  console.log(json(report));
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown read-only preflight error.';
  console.log(json({
    mode: 'READ_ONLY_DEVNET_CAPPED_INITIAL_LIQUIDITY_PREFLIGHT',
    status: 'READ_ONLY',
    authorization: 'NOT_AUTHORIZED',
    executableAuthorization: false,
    blockers: [{ code: 'CLI_INPUT_OR_RPC_ERROR', message }],
    usage: USAGE,
  }));
  process.exitCode = 2;
}
