/**
 * Read-only candidate inspection for a future capped Devnet initial-liquidity
 * test. This module intentionally has no wallet, signer, transaction, KMS,
 * database, filesystem, or mutation capability.
 *
 * A successful RPC read is evidence about a public address only. It is never
 * evidence that a run ID is fresh or that the caller controls the address, so
 * this preflight always reports NOT_AUTHORIZED.
 */

import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityBudget,
  type CappedDevnetInitialLiquiditySafetyReport,
} from './cappedInitialLiquidityPolicy.js';

/** The Solana Devnet genesis hash; an endpoint must match this value exactly. */
export const SOLANA_DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

export const CAPPED_DEVNET_INITIAL_LIQUIDITY_CANDIDATE_ACTIONS = Object.freeze([
  'CREATE_POOL',
  'OPEN_POSITION',
] as const);

/**
 * Minimal read-only surface required from an RPC adapter. Deliberately no
 * transaction, account-creation, airdrop, signer, or custody methods exist.
 */
export type CappedInitialLiquidityReadOnlyRpc = {
  getGenesisHash(): Promise<string>;
  getBalanceLamports(owner: PublicKey): Promise<bigint>;
  countTokenAccountsByOwner(owner: PublicKey, programId: PublicKey): Promise<number>;
};

export type CappedInitialLiquidityPreflightBudget = Omit<
  CappedDevnetInitialLiquidityBudget,
  'walletBalanceLamports'
>;

export type CappedInitialLiquidityPreflightRequest = {
  /** A public address only; this preflight cannot prove wallet custody. */
  publicWalletAddress: string;
  /** Candidate identifier. Durable state is deliberately not inspected here. */
  runId: string;
  /** Every planned lamport amount must be supplied by the caller. */
  budget: CappedInitialLiquidityPreflightBudget;
};

export type CappedInitialLiquidityPreflightBlockerCode =
  | 'INVALID_PUBLIC_WALLET'
  | 'GENESIS_HASH_UNAVAILABLE'
  | 'DEVNET_GENESIS_MISMATCH'
  | 'NATIVE_BALANCE_UNAVAILABLE'
  | 'INVALID_NATIVE_BALANCE_RESPONSE'
  | 'LEGACY_TOKEN_ACCOUNT_COUNT_UNAVAILABLE'
  | 'TOKEN_2022_ACCOUNT_COUNT_UNAVAILABLE'
  | 'INVALID_TOKEN_ACCOUNT_COUNT_RESPONSE'
  | 'TOKEN_ACCOUNTS_PRESENT'
  | 'WALLET_CUSTODY_UNVERIFIED'
  | 'DURABLE_STATE_UNVERIFIED'
  | 'POLICY_UNEXPECTEDLY_ALLOWED';

export type CappedInitialLiquidityPreflightBlocker = {
  code: CappedInitialLiquidityPreflightBlockerCode;
  message: string;
};

export type CappedInitialLiquidityPreflightReport = {
  mode: 'READ_ONLY_DEVNET_CAPPED_INITIAL_LIQUIDITY_PREFLIGHT';
  status: 'READ_ONLY';
  authorization: 'NOT_AUTHORIZED';
  executableAuthorization: false;
  expectedDevnetGenesisHash: typeof SOLANA_DEVNET_GENESIS_HASH;
  observedGenesisHash: string | null;
  devnetGenesisMatches: boolean;
  candidate: {
    publicWalletAddress: string | null;
    runId: string;
    proposedActions: readonly string[];
    budget: CappedInitialLiquidityPreflightBudget;
  };
  assets: {
    nativeBalanceLamports: bigint | null;
    legacyTokenAccountCount: number | null;
    token2022TokenAccountCount: number | null;
    totalTokenAccountCount: number | null;
  };
  custody: {
    status: 'UNVERIFIED';
    message: string;
  };
  durableState: {
    status: 'UNVERIFIED';
    runIdIsFresh: false;
    message: string;
  };
  policy: CappedDevnetInitialLiquiditySafetyReport;
  blockers: readonly CappedInitialLiquidityPreflightBlocker[];
  nextStep: string;
};

type ReadResult<T> =
  | { ok: true; value: T }
  | { ok: false };

const durableStateMessage =
  'Durable run, custody, and execution state was not inspected by this read-only preflight.';

function asReadResult<T>(result: PromiseSettledResult<T>): ReadResult<T> {
  return result.status === 'fulfilled'
    ? { ok: true, value: result.value }
    : { ok: false };
}

function parsePublicWallet(publicWalletAddress: string): PublicKey | null {
  const candidate = publicWalletAddress.trim();
  if (!candidate) return null;
  try {
    return new PublicKey(candidate);
  } catch {
    return null;
  }
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function makePolicyReport(input: {
  publicWalletAddress: string;
  runId: string;
  budget: CappedInitialLiquidityPreflightBudget;
  walletBalanceLamports: bigint;
  isDevnet: boolean;
  hasUnexpectedWalletAssets: boolean;
  additionalDirtyReasons: readonly string[];
}): CappedDevnetInitialLiquiditySafetyReport {
  return assessCappedDevnetInitialLiquiditySafety({
    expectedWalletAddress: input.publicWalletAddress,
    actualWalletAddress: input.publicWalletAddress,
    runId: input.runId,
    isDevnet: input.isDevnet,
    actions: CAPPED_DEVNET_INITIAL_LIQUIDITY_CANDIDATE_ACTIONS,
    sweepRequested: false,
    state: {
      // This module cannot inspect custody or durable execution state, so it
      // must never claim that any candidate run is fresh.
      runIdIsFresh: false,
      hasExistingPoolForRun: false,
      hasExistingPositionForRun: false,
      hasPendingIntentForRun: false,
      hasUnexpectedWalletAssets: input.hasUnexpectedWalletAssets,
      additionalDirtyReasons: input.additionalDirtyReasons,
    },
    budget: {
      ...input.budget,
      walletBalanceLamports: input.walletBalanceLamports,
    },
  });
}

function makeBaseReport(input: {
  publicWalletAddress: string | null;
  runId: string;
  budget: CappedInitialLiquidityPreflightBudget;
  observedGenesisHash: string | null;
  devnetGenesisMatches: boolean;
  nativeBalanceLamports: bigint | null;
  legacyTokenAccountCount: number | null;
  token2022TokenAccountCount: number | null;
  policy: CappedDevnetInitialLiquiditySafetyReport;
  blockers: readonly CappedInitialLiquidityPreflightBlocker[];
}): CappedInitialLiquidityPreflightReport {
  const totalTokenAccountCount =
    input.legacyTokenAccountCount === null || input.token2022TokenAccountCount === null
      ? null
      : input.legacyTokenAccountCount + input.token2022TokenAccountCount;
  return {
    mode: 'READ_ONLY_DEVNET_CAPPED_INITIAL_LIQUIDITY_PREFLIGHT',
    status: 'READ_ONLY',
    authorization: 'NOT_AUTHORIZED',
    executableAuthorization: false,
    expectedDevnetGenesisHash: SOLANA_DEVNET_GENESIS_HASH,
    observedGenesisHash: input.observedGenesisHash,
    devnetGenesisMatches: input.devnetGenesisMatches,
    candidate: {
      publicWalletAddress: input.publicWalletAddress,
      runId: input.runId.trim(),
      proposedActions: CAPPED_DEVNET_INITIAL_LIQUIDITY_CANDIDATE_ACTIONS,
      budget: input.budget,
    },
    assets: {
      nativeBalanceLamports: input.nativeBalanceLamports,
      legacyTokenAccountCount: input.legacyTokenAccountCount,
      token2022TokenAccountCount: input.token2022TokenAccountCount,
      totalTokenAccountCount,
    },
    custody: {
      status: 'UNVERIFIED',
      message: 'A public RPC read cannot prove control of this wallet or bind it to configured custody.',
    },
    durableState: {
      status: 'UNVERIFIED',
      runIdIsFresh: false,
      message: durableStateMessage,
    },
    policy: input.policy,
    blockers: input.blockers,
    nextStep:
      'Use a separately reviewed custody and durable-state gate before any transaction can be constructed.',
  };
}

/**
 * Inspects a public Devnet wallet and candidate budget without making any
 * change. It is intentionally fail-closed: even a healthy public wallet and
 * a matching Devnet endpoint remain NOT_AUTHORIZED until a separate runner
 * verifies custody and persistent run state.
 */
export async function inspectCappedDevnetInitialLiquidityCandidate(
  rpc: CappedInitialLiquidityReadOnlyRpc,
  request: CappedInitialLiquidityPreflightRequest,
): Promise<CappedInitialLiquidityPreflightReport> {
  const publicWallet = parsePublicWallet(request.publicWalletAddress);
  const normalizedWalletAddress = publicWallet?.toBase58() ?? null;
  const initialBlockers: CappedInitialLiquidityPreflightBlocker[] = [
    {
      code: 'WALLET_CUSTODY_UNVERIFIED',
      message: 'This tool reads a public address only; wallet custody is unverified.',
    },
    {
      code: 'DURABLE_STATE_UNVERIFIED',
      message: durableStateMessage,
    },
  ];

  if (!publicWallet) {
    const blockers = [
      {
        code: 'INVALID_PUBLIC_WALLET' as const,
        message: 'Enter a valid Solana public wallet address; no RPC calls were made.',
      },
      ...initialBlockers,
    ];
    const policy = makePolicyReport({
      publicWalletAddress: '',
      runId: request.runId,
      budget: request.budget,
      walletBalanceLamports: 0n,
      isDevnet: false,
      hasUnexpectedWalletAssets: false,
      additionalDirtyReasons: [durableStateMessage, 'Public wallet address could not be parsed.'],
    });
    return makeBaseReport({
      publicWalletAddress: null,
      runId: request.runId,
      budget: request.budget,
      observedGenesisHash: null,
      devnetGenesisMatches: false,
      nativeBalanceLamports: null,
      legacyTokenAccountCount: null,
      token2022TokenAccountCount: null,
      policy,
      blockers,
    });
  }

  const [genesisResult, balanceResult, legacyAccountsResult, token2022AccountsResult] =
    await Promise.allSettled([
      rpc.getGenesisHash(),
      rpc.getBalanceLamports(publicWallet),
      rpc.countTokenAccountsByOwner(publicWallet, TOKEN_PROGRAM_ID),
      rpc.countTokenAccountsByOwner(publicWallet, TOKEN_2022_PROGRAM_ID),
    ]);
  const genesis = asReadResult(genesisResult);
  const balance = asReadResult(balanceResult);
  const legacyAccounts = asReadResult(legacyAccountsResult);
  const token2022Accounts = asReadResult(token2022AccountsResult);
  const blockers = [...initialBlockers];

  const observedGenesisHash = genesis.ok && typeof genesis.value === 'string'
    ? genesis.value
    : null;
  const devnetGenesisMatches = observedGenesisHash === SOLANA_DEVNET_GENESIS_HASH;
  if (!genesis.ok || observedGenesisHash === null) {
    blockers.push({
      code: 'GENESIS_HASH_UNAVAILABLE',
      message: 'The RPC did not return a usable genesis hash, so Devnet cannot be verified.',
    });
  } else if (!devnetGenesisMatches) {
    blockers.push({
      code: 'DEVNET_GENESIS_MISMATCH',
      message: 'The RPC endpoint genesis hash does not exactly match Solana Devnet.',
    });
  }

  const nativeBalanceLamports = balance.ok && typeof balance.value === 'bigint'
    ? balance.value
    : null;
  if (!balance.ok) {
    blockers.push({
      code: 'NATIVE_BALANCE_UNAVAILABLE',
      message: 'The RPC did not return the public wallet native-SOL balance.',
    });
  } else if (nativeBalanceLamports === null) {
    blockers.push({
      code: 'INVALID_NATIVE_BALANCE_RESPONSE',
      message: 'The RPC native-SOL balance was not a bigint lamport value.',
    });
  }

  const legacyTokenAccountCount = legacyAccounts.ok && isNonNegativeSafeInteger(legacyAccounts.value)
    ? legacyAccounts.value
    : null;
  const token2022TokenAccountCount =
    token2022Accounts.ok && isNonNegativeSafeInteger(token2022Accounts.value)
      ? token2022Accounts.value
      : null;
  if (!legacyAccounts.ok) {
    blockers.push({
      code: 'LEGACY_TOKEN_ACCOUNT_COUNT_UNAVAILABLE',
      message: 'The RPC could not count legacy SPL token accounts for this wallet.',
    });
  } else if (legacyTokenAccountCount === null) {
    blockers.push({
      code: 'INVALID_TOKEN_ACCOUNT_COUNT_RESPONSE',
      message: 'The RPC legacy SPL token-account count was not a non-negative safe integer.',
    });
  }
  if (!token2022Accounts.ok) {
    blockers.push({
      code: 'TOKEN_2022_ACCOUNT_COUNT_UNAVAILABLE',
      message: 'The RPC could not count Token-2022 accounts for this wallet.',
    });
  } else if (token2022TokenAccountCount === null) {
    blockers.push({
      code: 'INVALID_TOKEN_ACCOUNT_COUNT_RESPONSE',
      message: 'The RPC Token-2022 account count was not a non-negative safe integer.',
    });
  }
  const totalTokenAccountCount = legacyTokenAccountCount === null || token2022TokenAccountCount === null
    ? null
    : legacyTokenAccountCount + token2022TokenAccountCount;
  if (totalTokenAccountCount !== null && totalTokenAccountCount > 0) {
    blockers.push({
      code: 'TOKEN_ACCOUNTS_PRESENT',
      message: 'The public wallet has token accounts; a future durable-state gate must inspect them.',
    });
  }

  const additionalDirtyReasons = [durableStateMessage];
  if (!genesis.ok || observedGenesisHash === null) {
    additionalDirtyReasons.push('Devnet genesis could not be verified from the RPC response.');
  } else if (!devnetGenesisMatches) {
    additionalDirtyReasons.push('RPC endpoint does not match the exact Devnet genesis hash.');
  }
  if (nativeBalanceLamports === null) {
    additionalDirtyReasons.push('Native-SOL balance could not be verified.');
  }
  if (totalTokenAccountCount === null) {
    additionalDirtyReasons.push('Token-account counts could not be fully verified.');
  }

  const policy = makePolicyReport({
    publicWalletAddress: publicWallet.toBase58(),
    runId: request.runId,
    budget: request.budget,
    walletBalanceLamports: nativeBalanceLamports ?? 0n,
    isDevnet: devnetGenesisMatches,
    hasUnexpectedWalletAssets: totalTokenAccountCount !== null && totalTokenAccountCount > 0,
    additionalDirtyReasons,
  });
  if (policy.status === 'ALLOWED') {
    blockers.push({
      code: 'POLICY_UNEXPECTEDLY_ALLOWED',
      message: 'The read-only preflight cannot grant executable authorization.',
    });
  }

  return makeBaseReport({
    publicWalletAddress: normalizedWalletAddress,
    runId: request.runId,
    budget: request.budget,
    observedGenesisHash,
    devnetGenesisMatches,
    nativeBalanceLamports,
    legacyTokenAccountCount,
    token2022TokenAccountCount,
    policy,
    blockers,
  });
}
