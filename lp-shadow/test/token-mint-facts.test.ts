import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  classifyDefaultAccountState,
  classifyMintCloseAuthority,
  classifyPausable,
  classifyPermanentDelegate,
  classifyPermissionedBurn,
  classifyTransferFee,
  classifyTransferHook,
  normalizeAuthority,
} from '../src/tokenSafety/facts.js';

const realKey = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const zeroKey = PublicKey.default;

describe('normalizeAuthority - the zero-key trap', () => {
  it('treats an absent authority as absent', () => {
    expect(normalizeAuthority(null)).toBeNull();
    expect(normalizeAuthority(undefined)).toBeNull();
  });

  it('treats the zero pubkey as revoked, not as an address', () => {
    // Several Token-2022 getters return the zero pubkey for a revoked
    // authority instead of null. Reading that as a real address refuses
    // correctly-hardened tokens, which is the live bug in v1.
    expect(normalizeAuthority(zeroKey)).toBeNull();
  });

  it('passes a real authority through as base58', () => {
    expect(normalizeAuthority(realKey)).toBe(realKey.toBase58());
  });
});

describe('transfer fee liveness', () => {
  const inert = {
    transferFeeConfigAuthority: null,
    feeMaxAtomic: '0',
  };

  it('is active whenever any schedule can charge a fee', () => {
    expect(classifyTransferFee({ ...inert, feeMaxAtomic: '1' })).toBe('ACTIVE');
  });

  it('is active for a fee scheduled in a future epoch, without consulting a clock', () => {
    // Authorities revoked and the current epoch charges nothing, but a future
    // schedule is already committed. Clock-free by construction, so a stale
    // epoch cannot read this as harmless.
    expect(classifyTransferFee({ ...inert, feeMaxAtomic: '1000000000' })).toBe('ACTIVE');
  });

  it('is armable while an authority can raise the fee later', () => {
    expect(classifyTransferFee({ ...inert, transferFeeConfigAuthority: realKey.toBase58() }))
      .toBe('DORMANT_BUT_ARMABLE');
  });

  it('is permanently inert only when zero-rate and the authority is revoked', () => {
    expect(classifyTransferFee(inert)).toBe('PERMANENTLY_INERT');
  });
});

describe('permanent delegate liveness', () => {
  it('is active when a delegate can seize balances', () => {
    expect(classifyPermanentDelegate({ delegate: realKey.toBase58() })).toBe('ACTIVE');
  });

  it('is permanently inert once revoked, because nothing can reinstate it', () => {
    expect(classifyPermanentDelegate({ delegate: null })).toBe('PERMANENTLY_INERT');
  });
});

describe('transfer hook liveness', () => {
  it('is active when a hook program is installed', () => {
    expect(classifyTransferHook({ authority: null, programId: realKey.toBase58() })).toBe('ACTIVE');
  });

  it('is armable when no hook is installed but an authority can install one', () => {
    // This is the case that blocks withdrawal after we deposit.
    expect(classifyTransferHook({ authority: realKey.toBase58(), programId: null }))
      .toBe('DORMANT_BUT_ARMABLE');
  });

  it('is permanently inert when both the hook and its authority are gone', () => {
    expect(classifyTransferHook({ authority: null, programId: null })).toBe('PERMANENTLY_INERT');
  });
});

describe('pausable liveness', () => {
  it('is active while paused', () => {
    expect(classifyPausable({ authority: null, paused: true })).toBe('ACTIVE');
  });

  it('is armable while an authority can pause later', () => {
    expect(classifyPausable({ authority: realKey.toBase58(), paused: false }))
      .toBe('DORMANT_BUT_ARMABLE');
  });

  it('is permanently inert when unpaused with no authority', () => {
    expect(classifyPausable({ authority: null, paused: false })).toBe('PERMANENTLY_INERT');
  });
});

describe('default account state liveness', () => {
  it('is active when accounts default to frozen', () => {
    expect(classifyDefaultAccountState(2, null)).toBe('ACTIVE');
  });

  it('is armable when a freeze authority could switch the default', () => {
    expect(classifyDefaultAccountState(1, realKey.toBase58())).toBe('DORMANT_BUT_ARMABLE');
  });

  it('is permanently inert when initialized with no freeze authority', () => {
    expect(classifyDefaultAccountState(1, null)).toBe('PERMANENTLY_INERT');
  });

  it('refuses to guess at a state byte it does not recognise', () => {
    expect(classifyDefaultAccountState(0, null)).toBe('UNKNOWN');
    expect(classifyDefaultAccountState(3, null)).toBe('UNKNOWN');
    expect(classifyDefaultAccountState(255, realKey.toBase58())).toBe('UNKNOWN');
  });
});

describe('remaining armable authorities', () => {
  it('classifies a live mint close authority as armable', () => {
    expect(classifyMintCloseAuthority({ closeAuthority: realKey.toBase58() }))
      .toBe('DORMANT_BUT_ARMABLE');
    expect(classifyMintCloseAuthority({ closeAuthority: null })).toBe('PERMANENTLY_INERT');
  });

  it('classifies a live permissioned burn authority as armable', () => {
    expect(classifyPermissionedBurn({ authority: realKey.toBase58() }))
      .toBe('DORMANT_BUT_ARMABLE');
    expect(classifyPermissionedBurn({ authority: null })).toBe('PERMANENTLY_INERT');
  });
});
