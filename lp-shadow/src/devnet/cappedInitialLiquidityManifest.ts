/**
 * Offline-only manifest contract for a future, capped Devnet
 * initial-liquidity proxy run.
 *
 * This module has no filesystem, RPC, signer, wallet, transaction-builder,
 * database, or clock dependency. A valid manifest is a strict plan/record; it
 * is never authorization to construct or send a transaction.
 */

export const CAPPED_INITIAL_LIQUIDITY_MANIFEST_VERSION = 1 as const;

/** Must exactly match the genesis hash checked by the read-only preflight. */
export const CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH =
  'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

export const CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND =
  'DEVNET_CUSTOMIZABLE_PROXY' as const;

export const CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS = Object.freeze([
  'CREATE_POOL',
  'OPEN_POSITION',
] as const);

export type CappedInitialLiquidityManifestAction =
  (typeof CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS)[number];

export const CAPPED_INITIAL_LIQUIDITY_MANIFEST_STAGES = Object.freeze([
  'PRE_TRANSACTION',
  'POOL_CREATED',
  'POSITION_OPENED',
] as const);

export type CappedInitialLiquidityManifestStage =
  (typeof CAPPED_INITIAL_LIQUIDITY_MANIFEST_STAGES)[number];

export type CappedInitialLiquidityManifestBudget = {
  /** Public balance snapshot used by the future runner's final preflight. */
  walletBalanceLamports: bigint;
  /** Hard ceiling for liquidity plus every planned test overhead. */
  maxSpendLamports: bigint;
  /** Native SOL planned for the initial position. */
  liquidityLamports: bigint;
  /** Rent, setup, and fee allowance. Must be retained in the spend cap. */
  overheadLamports: bigint;
  /** Native SOL that must remain in the project wallet after the test. */
  minimumReserveLamports: bigint;
};

export type CappedInitialLiquidityManifestPlan = {
  strategy: 'SPOT';
  totalBinCount: 70;
  fundedBinCount: 69;
};

/**
 * All addresses a runner is permitted to use as principal-bearing artifacts.
 *
 * The two token mints are known before any transaction. Pool and position
 * addresses start empty and can be recorded only as their stages complete.
 * There is intentionally no destination/recipient allowlist: no external
 * destination is valid for this initial-liquidity proxy run.
 */
export type CappedInitialLiquidityManifestExpectedAddresses = {
  mintAddresses: readonly string[];
  poolAddresses: readonly string[];
  positionAddresses: readonly string[];
};

export type CappedInitialLiquidityManifestProgress = {
  stage: CappedInitialLiquidityManifestStage;
  completedActions: readonly CappedInitialLiquidityManifestAction[];
};

/**
 * Optional, record-only transaction signatures. Their presence is not proof
 * of chain confirmation and must not be treated as authorization for any
 * follow-up action.
 */
export type CappedInitialLiquidityManifestTransactionSignatures = {
  createPool?: string;
  openPosition?: string;
};

export type CappedInitialLiquidityManifest = {
  version: typeof CAPPED_INITIAL_LIQUIDITY_MANIFEST_VERSION;
  runId: string;
  expectedWalletAddress: string;
  devnetGenesisHash: typeof CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH;
  poolKind: typeof CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND;
  budget: CappedInitialLiquidityManifestBudget;
  initialPositionPlan: CappedInitialLiquidityManifestPlan;
  allowedActions: readonly CappedInitialLiquidityManifestAction[];
  expectedAddresses: CappedInitialLiquidityManifestExpectedAddresses;
  progress: CappedInitialLiquidityManifestProgress;
  transactionSignatures?: CappedInitialLiquidityManifestTransactionSignatures;
};

export type CappedInitialLiquidityManifestJsonBudget = {
  walletBalanceLamports: string;
  maxSpendLamports: string;
  liquidityLamports: string;
  overheadLamports: string;
  minimumReserveLamports: string;
};

export type CappedInitialLiquidityManifestJson = Omit<
  CappedInitialLiquidityManifest,
  'budget'
> & {
  budget: CappedInitialLiquidityManifestJsonBudget;
};

export type CappedInitialLiquidityManifestBlockerCode =
  | 'ROOT_NOT_OBJECT'
  | 'UNKNOWN_FIELD'
  | 'EXTERNAL_DESTINATION_FORBIDDEN'
  | 'FIELD_REQUIRED'
  | 'FIELD_TYPE_INVALID'
  | 'VERSION_INVALID'
  | 'RUN_ID_INVALID'
  | 'RUN_ID_CURRENT_FORBIDDEN'
  | 'EXPECTED_WALLET_INVALID'
  | 'VALIDATION_CONTEXT_WALLET_INVALID'
  | 'EXPECTED_WALLET_MISMATCH'
  | 'DEVNET_GENESIS_MISMATCH'
  | 'POOL_KIND_STANDARD_FORBIDDEN'
  | 'POOL_KIND_INVALID'
  | 'BUDGET_INVALID'
  | 'LAMPORT_VALUE_NOT_BIGINT'
  | 'NEGATIVE_LAMPORT_VALUE'
  | 'MAX_SPEND_REQUIRED'
  | 'LIQUIDITY_REQUIRED'
  | 'OVERHEAD_REQUIRED'
  | 'MINIMUM_RESERVE_REQUIRED'
  | 'SPEND_CAP_EXCEEDED'
  | 'WALLET_BELOW_RESERVE'
  | 'RESERVE_WOULD_BE_BREACHED'
  | 'PLAN_INVALID'
  | 'ACTION_LIST_INVALID'
  | 'UNKNOWN_ACTION'
  | 'FORBIDDEN_ACTION'
  | 'ADDRESS_ALLOWLIST_INVALID'
  | 'ADDRESS_INVALID'
  | 'ADDRESS_DUPLICATED'
  | 'ADDRESS_ROLE_COLLISION'
  | 'PROGRESS_INVALID'
  | 'STAGE_ADDRESS_ASSIGNMENT_INVALID'
  | 'SIGNATURES_INVALID'
  | 'SIGNATURE_INVALID'
  | 'SIGNATURE_STAGE_INVALID'
  | 'SIGNATURE_DUPLICATED'
  | 'JSON_PARSE_FAILED'
  | 'JSON_ROOT_INVALID'
  | 'LAMPORT_STRING_REQUIRED'
  | 'MALFORMED_LAMPORT_STRING';

export type CappedInitialLiquidityManifestBlocker = {
  code: CappedInitialLiquidityManifestBlockerCode;
  path: string;
  message: string;
};

export type CappedInitialLiquidityManifestBudgetReport = {
  walletBalanceLamports: bigint;
  maxSpendLamports: bigint;
  liquidityLamports: bigint;
  overheadLamports: bigint;
  minimumReserveLamports: bigint;
  totalPlannedDebitLamports: bigint;
  projectedRemainingLamports: bigint;
  retainsMinimumReserve: boolean;
};

export type CappedInitialLiquidityManifestValidationReport = {
  status: 'VALID' | 'INVALID';
  manifest: CappedInitialLiquidityManifest | null;
  budget: CappedInitialLiquidityManifestBudgetReport | null;
  signaturesAreRecordOnly: true;
  blockers: readonly CappedInitialLiquidityManifestBlocker[];
};

/**
 * Optional static binding supplied by a future runner after it resolves its
 * configured project wallet. Keeping it an argument rather than a module
 * import makes the contract usable in tests and prevents hidden wallet state.
 */
export type CappedInitialLiquidityManifestValidationContext = {
  requiredExpectedWalletAddress?: string;
};

export type CappedInitialLiquidityManifestParseResult = {
  status: 'VALID' | 'INVALID';
  manifest: CappedInitialLiquidityManifest | null;
  budget: CappedInitialLiquidityManifestBudgetReport | null;
  signaturesAreRecordOnly: true;
  blockers: readonly CappedInitialLiquidityManifestBlocker[];
};

export class CappedInitialLiquidityManifestValidationError extends Error {
  readonly report: CappedInitialLiquidityManifestValidationReport;

  constructor(report: CappedInitialLiquidityManifestValidationReport) {
    super('Capped Devnet initial-liquidity manifest is invalid.');
    this.name = 'CappedInitialLiquidityManifestValidationError';
    this.report = report;
  }
}

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const DECIMAL_LAMPORT_STRING_PATTERN = /^(?:0|[1-9][0-9]*)$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_INDEX = new Map(
  [...BASE58_ALPHABET].map((character, index) => [character, index]),
);

const ROOT_FIELDS = new Set([
  'version',
  'runId',
  'expectedWalletAddress',
  'devnetGenesisHash',
  'poolKind',
  'budget',
  'initialPositionPlan',
  'allowedActions',
  'expectedAddresses',
  'progress',
  'transactionSignatures',
]);
const BUDGET_FIELDS = new Set([
  'walletBalanceLamports',
  'maxSpendLamports',
  'liquidityLamports',
  'overheadLamports',
  'minimumReserveLamports',
]);
const PLAN_FIELDS = new Set(['strategy', 'totalBinCount', 'fundedBinCount']);
const EXPECTED_ADDRESS_FIELDS = new Set([
  'mintAddresses',
  'poolAddresses',
  'positionAddresses',
]);
const PROGRESS_FIELDS = new Set(['stage', 'completedActions']);
const SIGNATURE_FIELDS = new Set(['createPool', 'openPosition']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDangerousFieldName(field: string): boolean {
  return /destination|recipient|beneficiary|withdraw|sweep|rebalance|exit|cleanup|founder/i.test(field);
}

function addBlocker(
  blockers: CappedInitialLiquidityManifestBlocker[],
  code: CappedInitialLiquidityManifestBlockerCode,
  path: string,
  message: string,
): void {
  blockers.push({ code, path, message });
}

function rejectUnknownFields(
  value: Record<string, unknown>,
  allowedFields: ReadonlySet<string>,
  path: string,
  blockers: CappedInitialLiquidityManifestBlocker[],
): void {
  for (const key of Object.keys(value)) {
    if (allowedFields.has(key)) continue;
    if (isDangerousFieldName(key)) {
      addBlocker(
        blockers,
        'EXTERNAL_DESTINATION_FORBIDDEN',
        `${path}.${key}`,
        'External destinations and cleanup controls are forbidden in this manifest.',
      );
      continue;
    }
    addBlocker(blockers, 'UNKNOWN_FIELD', `${path}.${key}`, 'This field is not part of manifest version 1.');
  }
}

function readRequiredString(
  value: Record<string, unknown>,
  field: string,
  path: string,
  blockers: CappedInitialLiquidityManifestBlocker[],
): string | null {
  const candidate = value[field];
  if (candidate === undefined || candidate === null) {
    addBlocker(blockers, 'FIELD_REQUIRED', `${path}.${field}`, 'This field is required.');
    return null;
  }
  if (typeof candidate !== 'string') {
    addBlocker(blockers, 'FIELD_TYPE_INVALID', `${path}.${field}`, 'This field must be a string.');
    return null;
  }
  return candidate;
}

function readRequiredArray(
  value: Record<string, unknown>,
  field: string,
  path: string,
  blockers: CappedInitialLiquidityManifestBlocker[],
): readonly unknown[] | null {
  const candidate = value[field];
  if (candidate === undefined || candidate === null) {
    addBlocker(blockers, 'FIELD_REQUIRED', `${path}.${field}`, 'This field is required.');
    return null;
  }
  if (!Array.isArray(candidate)) {
    addBlocker(blockers, 'FIELD_TYPE_INVALID', `${path}.${field}`, 'This field must be an array.');
    return null;
  }
  return candidate;
}

function readRequiredRecord(
  value: Record<string, unknown>,
  field: string,
  path: string,
  blockers: CappedInitialLiquidityManifestBlocker[],
): Record<string, unknown> | null {
  const candidate = value[field];
  if (candidate === undefined || candidate === null) {
    addBlocker(blockers, 'FIELD_REQUIRED', `${path}.${field}`, 'This field is required.');
    return null;
  }
  if (!isRecord(candidate)) {
    addBlocker(blockers, 'FIELD_TYPE_INVALID', `${path}.${field}`, 'This field must be an object.');
    return null;
  }
  return candidate;
}

/** Decodes a short Base58 value without introducing a signer/RPC dependency. */
function decodeBase58(value: string, maximumLength: number): Uint8Array | null {
  if (value.length === 0 || value.length > maximumLength) return null;
  let decoded = 0n;
  for (const character of value) {
    const digit = BASE58_INDEX.get(character);
    if (digit === undefined) return null;
    decoded = decoded * 58n + BigInt(digit);
  }

  const body: number[] = [];
  while (decoded > 0n) {
    body.unshift(Number(decoded & 0xffn));
    decoded >>= 8n;
  }
  let leadingZeroes = 0;
  for (const character of value) {
    if (character !== '1') break;
    leadingZeroes += 1;
  }
  return new Uint8Array([...new Array<number>(leadingZeroes).fill(0), ...body]);
}

function isValidPublicAddress(value: string): boolean {
  return decodeBase58(value, 44)?.length === 32;
}

function isValidTransactionSignature(value: string): boolean {
  return decodeBase58(value, 88)?.length === 64;
}

function isExactStringList(
  value: readonly unknown[] | null,
  expected: readonly string[],
): boolean {
  return value !== null &&
    value.length === expected.length &&
    value.every((item, index) => item === expected[index]);
}

function isKnownAction(value: string): value is CappedInitialLiquidityManifestAction {
  return (CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS as readonly string[]).includes(value);
}

function isForbiddenAction(value: string): boolean {
  return ['WITHDRAW', 'REBALANCE', 'EXIT', 'SWEEP', 'FEE_SETTLEMENT', 'TRANSFER'].includes(value);
}

function parseStage(value: unknown): CappedInitialLiquidityManifestStage | null {
  return (CAPPED_INITIAL_LIQUIDITY_MANIFEST_STAGES as readonly string[]).includes(value as string)
    ? value as CappedInitialLiquidityManifestStage
    : null;
}

function normalizeBigint(
  budget: Record<string, unknown>,
  field: keyof CappedInitialLiquidityManifestBudget,
  blockers: CappedInitialLiquidityManifestBlocker[],
): bigint {
  const value = budget[field];
  if (typeof value !== 'bigint') {
    addBlocker(
      blockers,
      'LAMPORT_VALUE_NOT_BIGINT',
      `budget.${field}`,
      'Lamport values must be bigint values in memory.',
    );
    return 0n;
  }
  if (value < 0n) {
    addBlocker(
      blockers,
      'NEGATIVE_LAMPORT_VALUE',
      `budget.${field}`,
      'Lamport values must be non-negative.',
    );
  }
  return value;
}

function validateBudget(
  rawBudget: Record<string, unknown> | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): CappedInitialLiquidityManifestBudgetReport | null {
  if (!rawBudget) return null;
  rejectUnknownFields(rawBudget, BUDGET_FIELDS, 'budget', blockers);
  for (const field of BUDGET_FIELDS) {
    if (!(field in rawBudget)) {
      addBlocker(blockers, 'BUDGET_INVALID', `budget.${field}`, 'This budget field is required.');
    }
  }
  const budget = {
    walletBalanceLamports: normalizeBigint(rawBudget, 'walletBalanceLamports', blockers),
    maxSpendLamports: normalizeBigint(rawBudget, 'maxSpendLamports', blockers),
    liquidityLamports: normalizeBigint(rawBudget, 'liquidityLamports', blockers),
    overheadLamports: normalizeBigint(rawBudget, 'overheadLamports', blockers),
    minimumReserveLamports: normalizeBigint(rawBudget, 'minimumReserveLamports', blockers),
  };
  if (budget.maxSpendLamports <= 0n) {
    addBlocker(blockers, 'MAX_SPEND_REQUIRED', 'budget.maxSpendLamports', 'The maximum spend cap must be positive.');
  }
  if (budget.liquidityLamports <= 0n) {
    addBlocker(blockers, 'LIQUIDITY_REQUIRED', 'budget.liquidityLamports', 'Planned liquidity must be positive.');
  }
  if (budget.overheadLamports <= 0n) {
    addBlocker(blockers, 'OVERHEAD_REQUIRED', 'budget.overheadLamports', 'A positive rent-and-fee allowance is required.');
  }
  if (budget.minimumReserveLamports <= 0n) {
    addBlocker(blockers, 'MINIMUM_RESERVE_REQUIRED', 'budget.minimumReserveLamports', 'The retained wallet reserve must be positive.');
  }

  const totalPlannedDebitLamports = budget.liquidityLamports + budget.overheadLamports;
  const projectedRemainingLamports = budget.walletBalanceLamports - totalPlannedDebitLamports;
  const retainsMinimumReserve = projectedRemainingLamports >= budget.minimumReserveLamports;
  if (totalPlannedDebitLamports > budget.maxSpendLamports) {
    addBlocker(
      blockers,
      'SPEND_CAP_EXCEEDED',
      'budget.maxSpendLamports',
      'Planned liquidity plus overhead exceeds the hard spend cap.',
    );
  }
  if (budget.walletBalanceLamports < budget.minimumReserveLamports) {
    addBlocker(
      blockers,
      'WALLET_BELOW_RESERVE',
      'budget.walletBalanceLamports',
      'The observed wallet balance is already below the retained reserve.',
    );
  }
  if (!retainsMinimumReserve) {
    addBlocker(
      blockers,
      'RESERVE_WOULD_BE_BREACHED',
      'budget',
      'Planned liquidity plus overhead would breach the retained reserve.',
    );
  }
  return { ...budget, totalPlannedDebitLamports, projectedRemainingLamports, retainsMinimumReserve };
}

function validateInitialPositionPlan(
  rawPlan: Record<string, unknown> | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): void {
  if (!rawPlan) return;
  rejectUnknownFields(rawPlan, PLAN_FIELDS, 'initialPositionPlan', blockers);
  if (
    rawPlan.strategy !== 'SPOT' ||
    rawPlan.totalBinCount !== 70 ||
    rawPlan.fundedBinCount !== 69
  ) {
    addBlocker(
      blockers,
      'PLAN_INVALID',
      'initialPositionPlan',
      'This proxy run permits only the intended 70-bin, 69-funded-bin Spot initial position.',
    );
  }
}

type ValidatedAddresses = {
  mintAddresses: readonly string[];
  poolAddresses: readonly string[];
  positionAddresses: readonly string[];
};

function validateAddressList(
  rawValue: readonly unknown[] | null,
  path: string,
  requiredLength: number,
  lengthIssueCode: 'ADDRESS_ALLOWLIST_INVALID' | 'STAGE_ADDRESS_ASSIGNMENT_INVALID',
  blockers: CappedInitialLiquidityManifestBlocker[],
): readonly string[] {
  if (rawValue === null) return [];
  if (rawValue.length !== requiredLength) {
    addBlocker(
      blockers,
      lengthIssueCode,
      path,
      `This stage requires exactly ${requiredLength} address${requiredLength === 1 ? '' : 'es'} in this allowlist.`,
    );
  }
  const addresses: string[] = [];
  const seen = new Set<string>();
  for (const [index, rawAddress] of rawValue.entries()) {
    const itemPath = `${path}[${index}]`;
    if (typeof rawAddress !== 'string') {
      addBlocker(blockers, 'ADDRESS_INVALID', itemPath, 'An allowlisted address must be a Base58 string.');
      continue;
    }
    addresses.push(rawAddress);
    if (!isValidPublicAddress(rawAddress)) {
      addBlocker(blockers, 'ADDRESS_INVALID', itemPath, 'An allowlisted address must be a 32-byte Solana public key.');
    }
    if (seen.has(rawAddress)) {
      addBlocker(blockers, 'ADDRESS_DUPLICATED', itemPath, 'An allowlisted address must not appear twice.');
    }
    seen.add(rawAddress);
  }
  return addresses;
}

function validateExpectedAddresses(
  rawExpectedAddresses: Record<string, unknown> | null,
  stage: CappedInitialLiquidityManifestStage | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): ValidatedAddresses {
  if (!rawExpectedAddresses) {
    return { mintAddresses: [], poolAddresses: [], positionAddresses: [] };
  }
  rejectUnknownFields(rawExpectedAddresses, EXPECTED_ADDRESS_FIELDS, 'expectedAddresses', blockers);
  const rawMintAddresses = readRequiredArray(rawExpectedAddresses, 'mintAddresses', 'expectedAddresses', blockers);
  const rawPoolAddresses = readRequiredArray(rawExpectedAddresses, 'poolAddresses', 'expectedAddresses', blockers);
  const rawPositionAddresses = readRequiredArray(rawExpectedAddresses, 'positionAddresses', 'expectedAddresses', blockers);
  const requiredPoolLength = stage === 'PRE_TRANSACTION' || stage === null ? 0 : 1;
  const requiredPositionLength = stage === 'POSITION_OPENED' ? 1 : 0;
  const mintAddresses = validateAddressList(
    rawMintAddresses,
    'expectedAddresses.mintAddresses',
    2,
    'ADDRESS_ALLOWLIST_INVALID',
    blockers,
  );
  const poolAddresses = validateAddressList(
    rawPoolAddresses,
    'expectedAddresses.poolAddresses',
    requiredPoolLength,
    'STAGE_ADDRESS_ASSIGNMENT_INVALID',
    blockers,
  );
  const positionAddresses = validateAddressList(
    rawPositionAddresses,
    'expectedAddresses.positionAddresses',
    requiredPositionLength,
    'STAGE_ADDRESS_ASSIGNMENT_INVALID',
    blockers,
  );
  const allRoles: Array<[string, readonly string[]]> = [
    ['mintAddresses', mintAddresses],
    ['poolAddresses', poolAddresses],
    ['positionAddresses', positionAddresses],
  ];
  const seen = new Map<string, string>();
  for (const [role, addresses] of allRoles) {
    for (const address of addresses) {
      const priorRole = seen.get(address);
      if (priorRole) {
        addBlocker(
          blockers,
          'ADDRESS_ROLE_COLLISION',
          `expectedAddresses.${role}`,
          `Address ${address} is assigned to both ${priorRole} and ${role}.`,
        );
      }
      seen.set(address, role);
    }
  }
  return { mintAddresses, poolAddresses, positionAddresses };
}

function validateAllowedActions(
  rawActions: readonly unknown[] | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): void {
  if (rawActions === null) return;
  for (const [index, value] of rawActions.entries()) {
    const path = `allowedActions[${index}]`;
    if (typeof value !== 'string') {
      addBlocker(blockers, 'ACTION_LIST_INVALID', path, 'Each allowed action must be a string.');
      continue;
    }
    if (isForbiddenAction(value)) {
      addBlocker(blockers, 'FORBIDDEN_ACTION', path, `${value} is never allowed for this proxy run.`);
    } else if (!isKnownAction(value)) {
      addBlocker(blockers, 'UNKNOWN_ACTION', path, `${value} is not a recognized initial-liquidity action.`);
    }
  }
  if (!isExactStringList(rawActions, CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS)) {
    addBlocker(
      blockers,
      'ACTION_LIST_INVALID',
      'allowedActions',
      'Allowed actions must be exactly CREATE_POOL followed by OPEN_POSITION.',
    );
  }
}

function validateProgress(
  rawProgress: Record<string, unknown> | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): CappedInitialLiquidityManifestStage | null {
  if (!rawProgress) return null;
  rejectUnknownFields(rawProgress, PROGRESS_FIELDS, 'progress', blockers);
  const rawStage = readRequiredString(rawProgress, 'stage', 'progress', blockers);
  const stage = rawStage === null ? null : parseStage(rawStage);
  if (rawStage !== null && stage === null) {
    addBlocker(blockers, 'PROGRESS_INVALID', 'progress.stage', 'Stage must be PRE_TRANSACTION, POOL_CREATED, or POSITION_OPENED.');
  }
  const completedActions = readRequiredArray(rawProgress, 'completedActions', 'progress', blockers);
  if (stage !== null) {
    const expectedActions = stage === 'PRE_TRANSACTION'
      ? []
      : stage === 'POOL_CREATED'
        ? ['CREATE_POOL']
        : CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS;
    if (!isExactStringList(completedActions, expectedActions)) {
      addBlocker(
        blockers,
        'PROGRESS_INVALID',
        'progress.completedActions',
        `Completed actions do not match the ${stage} stage.`,
      );
    }
  }
  return stage;
}

function validateSignatures(
  rawSignatures: unknown,
  stage: CappedInitialLiquidityManifestStage | null,
  blockers: CappedInitialLiquidityManifestBlocker[],
): void {
  if (rawSignatures === undefined) return;
  if (!isRecord(rawSignatures)) {
    addBlocker(blockers, 'SIGNATURES_INVALID', 'transactionSignatures', 'Transaction signatures must be an object when present.');
    return;
  }
  rejectUnknownFields(rawSignatures, SIGNATURE_FIELDS, 'transactionSignatures', blockers);
  const createPool = rawSignatures.createPool;
  const openPosition = rawSignatures.openPosition;
  for (const [field, value] of [
    ['createPool', createPool],
    ['openPosition', openPosition],
  ] as const) {
    if (value === undefined) continue;
    if (typeof value !== 'string' || !isValidTransactionSignature(value)) {
      addBlocker(
        blockers,
        'SIGNATURE_INVALID',
        `transactionSignatures.${field}`,
        'A transaction signature must be a valid 64-byte Base58 string.',
      );
    }
  }
  if (typeof createPool === 'string' && typeof openPosition === 'string' && createPool === openPosition) {
    addBlocker(
      blockers,
      'SIGNATURE_DUPLICATED',
      'transactionSignatures',
      'Pool-creation and position-opening signatures must be recorded separately.',
    );
  }
  if (stage === 'PRE_TRANSACTION' && (createPool !== undefined || openPosition !== undefined)) {
    addBlocker(
      blockers,
      'SIGNATURE_STAGE_INVALID',
      'transactionSignatures',
      'A pre-transaction manifest cannot record transaction signatures.',
    );
  }
  if (stage === 'POOL_CREATED' && openPosition !== undefined) {
    addBlocker(
      blockers,
      'SIGNATURE_STAGE_INVALID',
      'transactionSignatures.openPosition',
      'An open-position signature cannot be recorded before the position stage.',
    );
  }
}

/**
 * Validate an in-memory manifest. Bigint lamports are required here so a
 * JavaScript number can never silently lose precision at the safety boundary.
 */
export function validateCappedInitialLiquidityManifest(
  input: unknown,
  context: CappedInitialLiquidityManifestValidationContext = {},
): CappedInitialLiquidityManifestValidationReport {
  const blockers: CappedInitialLiquidityManifestBlocker[] = [];
  if (!isRecord(input)) {
    addBlocker(blockers, 'ROOT_NOT_OBJECT', '$', 'Manifest must be a non-array object.');
    return {
      status: 'INVALID',
      manifest: null,
      budget: null,
      signaturesAreRecordOnly: true,
      blockers,
    };
  }

  rejectUnknownFields(input, ROOT_FIELDS, '$', blockers);

  if (input.version !== CAPPED_INITIAL_LIQUIDITY_MANIFEST_VERSION) {
    addBlocker(blockers, 'VERSION_INVALID', 'version', 'Manifest version must be exactly 1.');
  }
  const runId = readRequiredString(input, 'runId', '$', blockers);
  if (runId !== null) {
    if (!RUN_ID_PATTERN.test(runId)) {
      addBlocker(blockers, 'RUN_ID_INVALID', 'runId', 'Run ID must be 3-64 letters, digits, underscores, or hyphens.');
    }
    if (runId.toLowerCase() === 'current') {
      addBlocker(blockers, 'RUN_ID_CURRENT_FORBIDDEN', 'runId', 'Run ID "current" is forbidden.');
    }
  }
  const expectedWalletAddress = readRequiredString(input, 'expectedWalletAddress', '$', blockers);
  if (expectedWalletAddress !== null && !isValidPublicAddress(expectedWalletAddress)) {
    addBlocker(
      blockers,
      'EXPECTED_WALLET_INVALID',
      'expectedWalletAddress',
      'Expected wallet must be a valid 32-byte Solana public key.',
    );
  }
  const requiredExpectedWalletAddress = context.requiredExpectedWalletAddress;
  if (requiredExpectedWalletAddress !== undefined) {
    if (!isValidPublicAddress(requiredExpectedWalletAddress)) {
      addBlocker(
        blockers,
        'VALIDATION_CONTEXT_WALLET_INVALID',
        'context.requiredExpectedWalletAddress',
        'The validation context must supply a valid configured project-wallet address.',
      );
    } else if (expectedWalletAddress !== requiredExpectedWalletAddress) {
      addBlocker(
        blockers,
        'EXPECTED_WALLET_MISMATCH',
        'expectedWalletAddress',
        'Manifest wallet does not match the configured project-wallet address.',
      );
    }
  }
  const devnetGenesisHash = readRequiredString(input, 'devnetGenesisHash', '$', blockers);
  if (devnetGenesisHash !== null && devnetGenesisHash !== CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH) {
    addBlocker(
      blockers,
      'DEVNET_GENESIS_MISMATCH',
      'devnetGenesisHash',
      'Manifest must be bound to the exact Solana Devnet genesis hash.',
    );
  }
  const poolKind = readRequiredString(input, 'poolKind', '$', blockers);
  if (poolKind === 'STANDARD') {
    addBlocker(
      blockers,
      'POOL_KIND_STANDARD_FORBIDDEN',
      'poolKind',
      'Devnet cannot reproduce the reviewed Standard preset; this manifest must remain a customizable proxy.',
    );
  } else if (poolKind !== CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND) {
    addBlocker(
      blockers,
      'POOL_KIND_INVALID',
      'poolKind',
      'Pool kind must be DEVNET_CUSTOMIZABLE_PROXY.',
    );
  }

  const budget = validateBudget(readRequiredRecord(input, 'budget', '$', blockers), blockers);
  validateInitialPositionPlan(readRequiredRecord(input, 'initialPositionPlan', '$', blockers), blockers);
  validateAllowedActions(readRequiredArray(input, 'allowedActions', '$', blockers), blockers);
  const stage = validateProgress(readRequiredRecord(input, 'progress', '$', blockers), blockers);
  validateExpectedAddresses(
    readRequiredRecord(input, 'expectedAddresses', '$', blockers),
    stage,
    blockers,
  );
  validateSignatures(input.transactionSignatures, stage, blockers);

  return {
    status: blockers.length === 0 ? 'VALID' : 'INVALID',
    manifest: blockers.length === 0 ? input as CappedInitialLiquidityManifest : null,
    budget,
    signaturesAreRecordOnly: true,
    blockers,
  };
}

function parseLamportString(
  rawBudget: Record<string, unknown>,
  field: keyof CappedInitialLiquidityManifestJsonBudget,
  blockers: CappedInitialLiquidityManifestBlocker[],
): bigint {
  const value = rawBudget[field];
  const path = `budget.${field}`;
  if (typeof value !== 'string') {
    addBlocker(blockers, 'LAMPORT_STRING_REQUIRED', path, 'Serialized lamports must be decimal strings.');
    return 0n;
  }
  if (!DECIMAL_LAMPORT_STRING_PATTERN.test(value)) {
    addBlocker(
      blockers,
      'MALFORMED_LAMPORT_STRING',
      path,
      'Serialized lamports must be canonical non-negative decimal strings.',
    );
    return 0n;
  }
  return BigInt(value);
}

function convertJsonBudget(
  rawRoot: Record<string, unknown>,
  blockers: CappedInitialLiquidityManifestBlocker[],
): Record<string, unknown> | null {
  const rawBudget = rawRoot.budget;
  if (!isRecord(rawBudget)) return null;
  return {
    ...rawBudget,
    walletBalanceLamports: parseLamportString(rawBudget, 'walletBalanceLamports', blockers),
    maxSpendLamports: parseLamportString(rawBudget, 'maxSpendLamports', blockers),
    liquidityLamports: parseLamportString(rawBudget, 'liquidityLamports', blockers),
    overheadLamports: parseLamportString(rawBudget, 'overheadLamports', blockers),
    minimumReserveLamports: parseLamportString(rawBudget, 'minimumReserveLamports', blockers),
  };
}

/**
 * Parse JSON safely into an in-memory bigint manifest. No file is read or
 * written; callers supply the JSON string themselves.
 */
export function deserializeCappedInitialLiquidityManifest(
  serializedManifest: string,
  context: CappedInitialLiquidityManifestValidationContext = {},
): CappedInitialLiquidityManifestParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serializedManifest) as unknown;
  } catch {
    const blockers: CappedInitialLiquidityManifestBlocker[] = [];
    addBlocker(blockers, 'JSON_PARSE_FAILED', '$', 'Manifest JSON could not be parsed.');
    return {
      status: 'INVALID',
      manifest: null,
      budget: null,
      signaturesAreRecordOnly: true,
      blockers,
    };
  }
  if (!isRecord(parsed)) {
    const blockers: CappedInitialLiquidityManifestBlocker[] = [];
    addBlocker(blockers, 'JSON_ROOT_INVALID', '$', 'Manifest JSON root must be an object.');
    return {
      status: 'INVALID',
      manifest: null,
      budget: null,
      signaturesAreRecordOnly: true,
      blockers,
    };
  }
  const parseBlockers: CappedInitialLiquidityManifestBlocker[] = [];
  const convertedBudget = convertJsonBudget(parsed, parseBlockers);
  const inMemoryCandidate: unknown = convertedBudget === null
    ? parsed
    : { ...parsed, budget: convertedBudget };
  const report = validateCappedInitialLiquidityManifest(inMemoryCandidate, context);
  const blockers = [...parseBlockers, ...report.blockers];
  return {
    status: blockers.length === 0 ? 'VALID' : 'INVALID',
    manifest: blockers.length === 0 ? report.manifest : null,
    budget: report.budget,
    signaturesAreRecordOnly: true,
    blockers,
  };
}

/** Convert a validated in-memory manifest to a JSON-safe representation. */
export function toCappedInitialLiquidityManifestJson(
  manifest: CappedInitialLiquidityManifest,
  context: CappedInitialLiquidityManifestValidationContext = {},
): CappedInitialLiquidityManifestJson {
  const report = validateCappedInitialLiquidityManifest(manifest, context);
  if (report.status !== 'VALID' || report.manifest === null) {
    throw new CappedInitialLiquidityManifestValidationError(report);
  }
  return {
    ...report.manifest,
    budget: {
      walletBalanceLamports: report.manifest.budget.walletBalanceLamports.toString(),
      maxSpendLamports: report.manifest.budget.maxSpendLamports.toString(),
      liquidityLamports: report.manifest.budget.liquidityLamports.toString(),
      overheadLamports: report.manifest.budget.overheadLamports.toString(),
      minimumReserveLamports: report.manifest.budget.minimumReserveLamports.toString(),
    },
  };
}

/** Serialize a validated manifest without performing any filesystem I/O. */
export function serializeCappedInitialLiquidityManifest(
  manifest: CappedInitialLiquidityManifest,
  context: CappedInitialLiquidityManifestValidationContext = {},
): string {
  return JSON.stringify(toCappedInitialLiquidityManifestJson(manifest, context));
}
