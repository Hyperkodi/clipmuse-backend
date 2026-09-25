import { readFile } from 'node:fs/promises';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_CANONICAL_SERIALIZED_PAYLOAD_LENGTH_BYTES,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_SOLANA_U64,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  assessCappedInitialLiquidityStage0WalletAssetInventory,
  canonicalizeCappedInitialLiquidityStage0WalletAssetInventory,
  digestCappedInitialLiquidityStage0WalletAssetInventory,
  serializeCappedInitialLiquidityStage0WalletAssetInventory,
} from '../src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.js';

const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const legacyAccountAddress = '11111111111111111111111111111111';
const token2022AccountAddress = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const secondLegacyAccountAddress = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const uppercaseBase58AccountAddress = 'AxkB7Cah4Kzaau49UVcSjotmB33zsjm75y2uCXdkorYW';
const lowercaseBase58AccountAddress = 'aen1AkSxaeqE5HvcA928BUFk3DzMAhD7Ru41WUyDE6q';

const digest = (character: string) => `sha256:${character.repeat(64)}`;
const addressFromByte = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

function addressFromIndex(index: number): string {
  const bytes = new Uint8Array(32);
  bytes[28] = (index >>> 24) & 0xff;
  bytes[29] = (index >>> 16) & 0xff;
  bytes[30] = (index >>> 8) & 0xff;
  bytes[31] = index & 0xff;
  return new PublicKey(bytes).toBase58();
}

function rawAccount(
  address = legacyAccountAddress,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    address,
    mintAddress: projectWalletAddress,
    ownerAddress: projectWalletAddress,
    amountBaseUnits: 0n,
    state: 'INITIALIZED',
    lamports: 2_039_280n,
    accountDataDigest: digest(address === legacyAccountAddress ? 'a' : 'b'),
    accountDataLengthBytes: 165,
    delegateAddress: null,
    delegatedAmountBaseUnits: 0n,
    closeAuthorityAddress: null,
    isNative: false,
    ...overrides,
  };
}

function rawObservation(
  program: 'SPL_TOKEN' | 'TOKEN_2022',
  accounts: readonly Record<string, unknown>[] = [],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    program,
    programId: program === 'SPL_TOKEN'
      ? CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID
      : CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
    enumerationStatus: 'COMPLETE',
    contextSlot: 124n,
    contextBlockTimeUnixMs: 999_999n,
    enumeratedAccountCount: accounts.length,
    accounts,
    ...overrides,
  };
}

function rawSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    projectWalletAddress,
    observedAtUnixMs: 1_000_000n,
    observedSlot: 124n,
    programObservations: [
      rawObservation('SPL_TOKEN'),
      rawObservation('TOKEN_2022'),
    ],
  };
  return { ...base, ...overrides };
}

function assessInventory(inventory: unknown, trustedNowUnixMs = 1_000_000n) {
  return assessCappedInitialLiquidityStage0WalletAssetInventory({ inventory, trustedNowUnixMs });
}

describe('capped Devnet Stage 0 wallet asset-inventory evidence', () => {
  it('canonicalizes an explicitly complete empty legacy SPL and Token-2022 inventory', () => {
    const raw = rawSnapshot({
      programObservations: [
        rawObservation('TOKEN_2022'),
        rawObservation('SPL_TOKEN'),
      ],
    });
    const canonical = canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(raw);
    const serialized = serializeCappedInitialLiquidityStage0WalletAssetInventory(raw);
    const assessment = assessInventory(raw);

    expect(canonical).not.toBeNull();
    expect(canonical?.programObservations.map((item) => item.program)).toEqual([
      'SPL_TOKEN',
      'TOKEN_2022',
    ]);
    expect(Object.isFrozen(canonical)).toBe(true);
    expect(Object.isFrozen(canonical?.programObservations)).toBe(true);
    expect(Object.isFrozen(canonical?.programObservations[0]?.accounts)).toBe(true);
    expect(serialized).toBe(JSON.stringify({
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
      observedAtUnixMs: '1000000',
      observedSlot: '124',
      programObservations: [
        {
          accounts: [],
          contextBlockTimeUnixMs: '999999',
          contextSlot: '124',
          enumeratedAccountCount: 0,
          enumerationStatus: 'COMPLETE',
          program: 'SPL_TOKEN',
          programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
        },
        {
          accounts: [],
          contextBlockTimeUnixMs: '999999',
          contextSlot: '124',
          enumeratedAccountCount: 0,
          enumerationStatus: 'COMPLETE',
          program: 'TOKEN_2022',
          programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
        },
      ],
      projectWalletAddress,
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    }));
    expect(assessment).toEqual({
      status: 'CLEAN',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      inventoryDigest: digestCappedInitialLiquidityStage0WalletAssetInventory(raw),
      projectWalletAddress,
      observedAtUnixMs: 1_000_000n,
      observedSlot: 124n,
      legacySplTokenAccountCount: 0,
      token2022TokenAccountCount: 0,
      blockers: [],
    });
  });

  it('binds complete account evidence deterministically and treats a zero-balance account as observed', () => {
    const first = rawAccount(legacyAccountAddress, { amountBaseUnits: 0n });
    const second = rawAccount(secondLegacyAccountAddress, { amountBaseUnits: 7n });
    const forward = rawSnapshot({
      programObservations: [
        rawObservation('SPL_TOKEN', [second, first]),
        rawObservation('TOKEN_2022'),
      ],
    });
    const reverse = rawSnapshot({
      programObservations: [
        rawObservation('SPL_TOKEN', [first, second]),
        rawObservation('TOKEN_2022'),
      ],
    });
    const canonical = canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(forward);
    const assessment = assessInventory(forward);

    expect(canonical?.programObservations[0].accounts.map((item) => item.address)).toEqual([
      legacyAccountAddress,
      secondLegacyAccountAddress,
    ]);
    expect(serializeCappedInitialLiquidityStage0WalletAssetInventory(forward)).toBe(
      serializeCappedInitialLiquidityStage0WalletAssetInventory(reverse),
    );
    expect(digestCappedInitialLiquidityStage0WalletAssetInventory(forward)).toBe(
      digestCappedInitialLiquidityStage0WalletAssetInventory(reverse),
    );
    expect(assessment.status).toBe('BLOCKED');
    expect(assessment.blockers.map((item) => item.code)).toEqual(['TOKEN_ACCOUNTS_OBSERVED']);
    expect(assessment.legacySplTokenAccountCount).toBe(2);
    expect(Object.keys(assessment).sort()).not.toContain('accounts');
    expect(assessment.executionAuthorization).toBe('NOT_GRANTED');
    expect(assessment.signingAuthorization).toBe('NOT_GRANTED');
    expect(assessment.broadcastAuthorization).toBe('NOT_GRANTED');
  });

  it('orders mixed-case Base58 account addresses by explicit code unit', () => {
    const reversed = rawSnapshot({
      programObservations: [
        rawObservation('SPL_TOKEN', [
          rawAccount(lowercaseBase58AccountAddress),
          rawAccount(uppercaseBase58AccountAddress),
        ]),
        rawObservation('TOKEN_2022'),
      ],
    });
    const canonical = canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(reversed);

    expect(canonical?.programObservations[0].accounts.map((item) => item.address)).toEqual([
      uppercaseBase58AccountAddress,
      lowercaseBase58AccountAddress,
    ]);
  });

  it('rejects evidence whose declared aggregate account-data length exceeds the shared limit', () => {
    const accountCount = Math.floor(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES /
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
    ) + 1;
    const oversizedAggregate = rawSnapshot({
      programObservations: [
        rawObservation(
          'SPL_TOKEN',
          Array.from({ length: accountCount }, (_unused, index) => rawAccount(addressFromByte(index + 1), {
            accountDataLengthBytes:
              CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
          })),
        ),
        rawObservation('TOKEN_2022'),
      ],
    });

    expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(oversizedAggregate)).toBeNull();
    expect(assessInventory(oversizedAggregate).blockers.map((item) => item.code)).toEqual([
      'INVENTORY_INVALID',
    ]);
  });

  it('rejects out-of-range u64 slots, lamports, and token amounts before decimal serialization', () => {
    const oversizedValues = [
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_SOLANA_U64 + 1n,
      10n ** 10_000n,
    ];

    for (const oversized of oversizedValues) {
      const cases: readonly unknown[] = [
        rawSnapshot({ observedSlot: oversized }),
        rawSnapshot({
          programObservations: [
            rawObservation('SPL_TOKEN', [], { contextSlot: oversized }),
            rawObservation('TOKEN_2022', [], { contextSlot: oversized }),
          ],
        }),
        rawSnapshot({
          programObservations: [
            rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
              amountBaseUnits: oversized,
            })]),
            rawObservation('TOKEN_2022'),
          ],
        }),
        rawSnapshot({
          programObservations: [
            rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
              lamports: oversized,
            })]),
            rawObservation('TOKEN_2022'),
          ],
        }),
        rawSnapshot({
          programObservations: [
            rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
              delegateAddress: projectWalletAddress,
              delegatedAmountBaseUnits: oversized,
            })]),
            rawObservation('TOKEN_2022'),
          ],
        }),
      ];

      for (const value of cases) {
        expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
        expect(serializeCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
        expect(digestCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
        expect(assessInventory(value).blockers.map((item) => item.code)).toEqual(['INVENTORY_INVALID']);
      }
    }
  });

  it('rejects a canonical snapshot that would exceed one bounded durable-record payload', () => {
    const accountCount = Math.floor(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_CANONICAL_SERIALIZED_PAYLOAD_LENGTH_BYTES / 256,
    ) + 1;
    const oversizedPayload = rawSnapshot({
      programObservations: [
        rawObservation(
          'SPL_TOKEN',
          Array.from({ length: accountCount }, (_unused, index) => rawAccount(addressFromIndex(index), {
            accountDataLengthBytes: 1,
          })),
        ),
        rawObservation('TOKEN_2022'),
      ],
    });

    expect(accountCount).toBeLessThan(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES,
    );
    expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(oversizedPayload)).toBeNull();
    expect(serializeCappedInitialLiquidityStage0WalletAssetInventory(oversizedPayload)).toBeNull();
    expect(digestCappedInitialLiquidityStage0WalletAssetInventory(oversizedPayload)).toBeNull();
    expect(assessInventory(oversizedPayload).blockers.map((item) => item.code)).toEqual([
      'INVENTORY_INVALID',
    ]);
  });

  it('requires a current server-owned trusted-now value before an empty inventory is clean', () => {
    const raw = rawSnapshot();
    const future = assessInventory(raw, 999_998n);
    const stale = assessInventory(
      raw,
      999_999n + CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS + 1n,
    );
    const observedInFuture = assessInventory(rawSnapshot({
      observedAtUnixMs: 1_000_001n,
    }), 1_000_000n);
    const observedStale = assessInventory(rawSnapshot({
      observedAtUnixMs: 999_999n,
    }), 999_999n + CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS + 1n);
    const invalidTrustedNow = assessInventory(raw, -1n);
    const missingTrustedNow = assessCappedInitialLiquidityStage0WalletAssetInventory(raw);

    expect(future.status).toBe('BLOCKED');
    expect(future.blockers.map((item) => item.code)).toEqual(['INVENTORY_BLOCK_TIME_IN_FUTURE']);
    expect(stale.status).toBe('BLOCKED');
    expect(stale.blockers.map((item) => item.code)).toEqual(['INVENTORY_BLOCK_TIME_STALE']);
    expect(observedInFuture.status).toBe('BLOCKED');
    expect(observedInFuture.blockers.map((item) => item.code)).toEqual([
      'INVENTORY_OBSERVED_AT_IN_FUTURE',
    ]);
    expect(observedStale.status).toBe('BLOCKED');
    expect(observedStale.blockers.map((item) => item.code)).toEqual([
      'INVENTORY_OBSERVED_AT_STALE',
    ]);
    expect(invalidTrustedNow.status).toBe('BLOCKED');
    expect(invalidTrustedNow.blockers.map((item) => item.code)).toEqual(['TRUSTED_NOW_INVALID']);
    expect(missingTrustedNow.status).toBe('BLOCKED');
    expect(missingTrustedNow.blockers.map((item) => item.code)).toEqual(['ASSESSMENT_INPUT_INVALID']);
    expect(future.executionAuthorization).toBe('NOT_GRANTED');
    expect(stale.signingAuthorization).toBe('NOT_GRANTED');
    expect(missingTrustedNow.broadcastAuthorization).toBe('NOT_GRANTED');
  });

  it('preserves non-atomic raw evidence but fails closed before calling it clean', () => {
    const slotMismatch = rawSnapshot({
      programObservations: [
        rawObservation('SPL_TOKEN', [], {
          contextSlot: 123n,
          contextBlockTimeUnixMs: 999_998n,
        }),
        rawObservation('TOKEN_2022'),
      ],
    });
    const slotAssessment = assessInventory(slotMismatch);
    const timeMismatch = rawSnapshot({
      programObservations: [
        rawObservation('SPL_TOKEN', [], { contextBlockTimeUnixMs: 999_998n }),
        rawObservation('TOKEN_2022'),
      ],
    });
    const timeAssessment = assessInventory(timeMismatch);

    expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(slotMismatch)).not.toBeNull();
    expect(digestCappedInitialLiquidityStage0WalletAssetInventory(slotMismatch)).toMatch(
      /^sha256:[a-f0-9]{64}$/,
    );
    expect(slotAssessment.status).toBe('BLOCKED');
    expect(slotAssessment.inventoryDigest).toBe(
      digestCappedInitialLiquidityStage0WalletAssetInventory(slotMismatch),
    );
    expect(slotAssessment.blockers.map((item) => item.code)).toEqual([
      'PROGRAM_CONTEXT_SLOT_MISMATCH',
    ]);
    expect(timeAssessment.status).toBe('BLOCKED');
    expect(timeAssessment.blockers.map((item) => item.code)).toEqual([
      'PROGRAM_CONTEXT_BLOCK_TIME_MISMATCH',
    ]);
    expect(slotAssessment.executionAuthorization).toBe('NOT_GRANTED');
    expect(slotAssessment.signingAuthorization).toBe('NOT_GRANTED');
    expect(slotAssessment.broadcastAuthorization).toBe('NOT_GRANTED');
  });

  it('fails closed for incomplete enumeration, unavailable block time, malformed rows, and duplicate accounts', () => {
    const duplicate = rawAccount(legacyAccountAddress);
    const cases: readonly unknown[] = [
      rawSnapshot({
        programObservations: [rawObservation('SPL_TOKEN')],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [], { enumerationStatus: 'UNKNOWN' }),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [], { contextBlockTimeUnixMs: null }),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress)], {
            enumeratedAccountCount: 0,
          }),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
            ownerAddress: token2022AccountAddress,
          })]),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [duplicate, { ...duplicate }]),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress)]),
          rawObservation('TOKEN_2022', [rawAccount(legacyAccountAddress)]),
        ],
      }),
      rawSnapshot({
        observedSlot: 125n,
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
            accountDataDigest: 'not-a-digest',
          })]),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [rawAccount(legacyAccountAddress, {
            state: 'UNINITIALIZED',
          })]),
          rawObservation('TOKEN_2022'),
        ],
      }),
      rawSnapshot({
        programObservations: [
          rawObservation('SPL_TOKEN', [], { extra: true }),
          rawObservation('TOKEN_2022'),
        ],
      }),
    ];

    for (const value of cases) {
      expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
      expect(serializeCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
      expect(digestCappedInitialLiquidityStage0WalletAssetInventory(value)).toBeNull();
      const assessment = assessInventory(value);
      expect(assessment.status).toBe('BLOCKED');
      expect(assessment.blockers.map((item) => item.code)).toEqual(['INVENTORY_INVALID']);
      expect(assessment.inventoryDigest).toBeNull();
      expect(assessment.executionAuthorization).toBe('NOT_GRANTED');
    }
  });

  it('keeps the evidence domain independent of persistence, network, signing, and transaction submission', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
    expect(source).not.toContain('localeCompare');
  });
});
