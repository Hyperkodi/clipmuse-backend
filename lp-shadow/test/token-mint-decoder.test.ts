import {
  ACCOUNT_SIZE,
  ACCOUNT_TYPE_SIZE,
  AccountType,
  ExtensionType,
  getTypeLen,
  MINT_SIZE,
  MintLayout,
  PermanentDelegateLayout,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey, SystemProgram, type AccountInfo } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { decodeTokenMintAccount, decodeTokenMintDetails } from '../src/tokenSafety/index.js';

type TestExtension = { type: ExtensionType; data?: Buffer };

/** A TLV entry written verbatim, so a fixture can declare a length it does not supply. */
type RawExtension = { id: number; declaredLength: number; payload?: Buffer };

const publicKey = (byte: number) => new PublicKey(Uint8Array.from({ length: 32 }, () => byte));

function encodeMintBase(
  data: Buffer,
  options: {
    mintAuthority?: PublicKey | null;
    freezeAuthority?: PublicKey | null;
    initialized?: boolean;
  },
): void {
  MintLayout.encode(
    {
      mintAuthorityOption: options.mintAuthority ? 1 : 0,
      mintAuthority: options.mintAuthority ?? PublicKey.default,
      supply: 1_000_000n,
      decimals: 6,
      isInitialized: options.initialized ?? true,
      freezeAuthorityOption: options.freezeAuthority ? 1 : 0,
      freezeAuthority: options.freezeAuthority ?? PublicKey.default,
    },
    data,
  );
}

function mintAccount(
  owner: PublicKey,
  options: {
    mintAuthority?: PublicKey | null;
    freezeAuthority?: PublicKey | null;
    initialized?: boolean;
    extensions?: TestExtension[];
  } = {},
): AccountInfo<Buffer> {
  const extensions = options.extensions ?? [];
  const extensionLength = extensions.reduce(
    (length, extension) => length + 4 + getTypeLen(extension.type),
    0,
  );
  const data = Buffer.alloc(
    extensions.length ? ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE + extensionLength : MINT_SIZE,
  );
  encodeMintBase(data, options);

  if (extensions.length) {
    data[ACCOUNT_SIZE] = AccountType.Mint;
    let offset = ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE;
    for (const extension of extensions) {
      const length = getTypeLen(extension.type);
      data.writeUInt16LE(extension.type, offset);
      data.writeUInt16LE(length, offset + 2);
      extension.data?.copy(data, offset + 4);
      offset += 4 + length;
    }
  }

  return { data, executable: false, lamports: 1, owner, rentEpoch: 0 };
}

/**
 * Writes TLV headers exactly as given, without consulting getTypeLen. Required
 * for hostile fixtures: getTypeLen throws for variable-length and unknown ids,
 * and cannot express a declared length that disagrees with the payload.
 */
function rawMintAccount(
  owner: PublicKey,
  options: {
    mintAuthority?: PublicKey | null;
    freezeAuthority?: PublicKey | null;
    entries: RawExtension[];
  },
): AccountInfo<Buffer> {
  const bodyLength = options.entries.reduce(
    (length, entry) => length + 4 + (entry.payload?.length ?? 0),
    0,
  );
  const data = Buffer.alloc(ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE + bodyLength);
  encodeMintBase(data, options);
  data[ACCOUNT_SIZE] = AccountType.Mint;

  let offset = ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE;
  for (const entry of options.entries) {
    data.writeUInt16LE(entry.id, offset);
    data.writeUInt16LE(entry.declaredLength, offset + 2);
    entry.payload?.copy(data, offset + 4);
    offset += 4 + (entry.payload?.length ?? 0);
  }

  return { data, executable: false, lamports: 1, owner, rentEpoch: 0 };
}

describe('live token mint decoder', () => {
  it('decodes a legacy SPL mint and its authorities', () => {
    const mintAuthority = publicKey(1);
    const freezeAuthority = publicKey(2);
    const facts = decodeTokenMintAccount(
      publicKey(3),
      mintAccount(TOKEN_PROGRAM_ID, { mintAuthority, freezeAuthority }),
    );

    expect(facts.program).toBe('LEGACY_SPL');
    expect(facts.mintAuthority).toBe(mintAuthority.toBase58());
    expect(facts.freezeAuthority).toBe(freezeAuthority.toBase58());
    expect(facts.tlv.presentIds).toEqual([]);
    expect(facts.extensions.permanentDelegate).toBeNull();
  });

  it('returns exact decimals, atomic supply, human supply, and token program for readiness', () => {
    const mint = publicKey(8);
    const details = decodeTokenMintDetails(mint, mintAccount(TOKEN_PROGRAM_ID));

    expect(details).toMatchObject({
      mintAddress: mint.toBase58(),
      programId: TOKEN_PROGRAM_ID.toBase58(),
      decimals: 6,
      supplyAtomic: '1000000',
      supplyTokens: '1',
      safety: { program: 'LEGACY_SPL' },
    });
  });

  it('records the observed slot when one is supplied', () => {
    const details = decodeTokenMintDetails(publicKey(9), mintAccount(TOKEN_PROGRAM_ID), {
      slot: 4242,
    });

    expect(details.safety.observedAtSlot).toBe(4242);
  });

  it('reports an installed permanent delegate as active', () => {
    const delegate = publicKey(4);
    const delegateData = Buffer.alloc(getTypeLen(ExtensionType.PermanentDelegate));
    PermanentDelegateLayout.encode({ delegate }, delegateData);

    const facts = decodeTokenMintAccount(
      publicKey(5),
      mintAccount(TOKEN_2022_PROGRAM_ID, {
        extensions: [{ type: ExtensionType.PermanentDelegate, data: delegateData }],
      }),
    );

    expect(facts.extensions.permanentDelegate).toEqual({
      delegate: delegate.toBase58(),
      liveness: 'ACTIVE',
    });
  });

  it('reports a hook program that is actually installed as active', () => {
    // TransferHook layout is authority then programId, 32 bytes each.
    const hookProgram = publicKey(11);
    const payload = Buffer.concat([PublicKey.default.toBuffer(), hookProgram.toBuffer()]);

    const facts = decodeTokenMintAccount(
      publicKey(12),
      mintAccount(TOKEN_2022_PROGRAM_ID, {
        extensions: [{ type: ExtensionType.TransferHook, data: payload }],
      }),
    );

    expect(facts.extensions.transferHook).toEqual({
      authority: null,
      programId: hookProgram.toBase58(),
      liveness: 'ACTIVE',
    });
  });

  it('reports allocated-but-hardened extensions as permanently inert', () => {
    // Zero-filled payloads mean revoked authorities and no hook program. v1
    // read these as "has transfer hook / has transfer fee" and refused a token
    // that had done exactly what hardening guidance asks for.
    const facts = decodeTokenMintAccount(
      publicKey(13),
      mintAccount(TOKEN_2022_PROGRAM_ID, {
        extensions: [
          { type: ExtensionType.TransferHook },
          { type: ExtensionType.TransferFeeConfig },
        ],
      }),
    );

    expect(facts.extensions.transferHook?.liveness).toBe('PERMANENTLY_INERT');
    expect(facts.extensions.transferFee?.liveness).toBe('PERMANENTLY_INERT');
    expect(facts.extensions.transferFee?.effectiveBps).toBe(0);
  });

  it('reports a revoked permanent delegate as absent rather than as the zero address', () => {
    const facts = decodeTokenMintAccount(
      publicKey(14),
      mintAccount(TOKEN_2022_PROGRAM_ID, {
        extensions: [{ type: ExtensionType.PermanentDelegate }],
      }),
    );

    expect(facts.extensions.permanentDelegate).toEqual({
      delegate: null,
      liveness: 'PERMANENTLY_INERT',
    });
  });

  it('records non-transferable from the extension being present at all', () => {
    const facts = decodeTokenMintAccount(
      publicKey(15),
      mintAccount(TOKEN_2022_PROGRAM_ID, {
        extensions: [{ type: ExtensionType.NonTransferable }],
      }),
    );

    expect(facts.extensions.nonTransferable).toBe(true);
    expect(facts.tlv.presentIds).toContain(9);
  });

  it('refuses to decode a permanent delegate whose payload was never supplied', () => {
    // The bypass, end to end through the real decode path: the SDK would
    // return the zero pubkey here, which normalizes to "no delegate".
    const facts = decodeTokenMintAccount(
      publicKey(16),
      rawMintAccount(TOKEN_2022_PROGRAM_ID, {
        entries: [{ id: 12, declaredLength: 32 }],
      }),
    );

    expect(facts.tlv.wellFormed).toBe(false);
    expect(facts.tlv.structuralFault?.kind).toBe('TRUNCATED_ENTRY');
    expect(facts.extensions.permanentDelegate).toBeNull();
  });

  it('refuses a declared length that disagrees with the known fixed length', () => {
    const facts = decodeTokenMintAccount(
      publicKey(17),
      rawMintAccount(TOKEN_2022_PROGRAM_ID, {
        entries: [{ id: 12, declaredLength: 16, payload: Buffer.alloc(16, 7) }],
      }),
    );

    expect(facts.tlv.wellFormed).toBe(false);
    expect(facts.tlv.structuralFault?.kind).toBe('LENGTH_MISMATCH');
  });

  it('surfaces an unrecognised extension id instead of ignoring it', () => {
    const facts = decodeTokenMintAccount(
      publicKey(18),
      rawMintAccount(TOKEN_2022_PROGRAM_ID, {
        entries: [{ id: 9999, declaredLength: 4, payload: Buffer.alloc(4, 1) }],
      }),
    );

    expect(facts.tlv.wellFormed).toBe(true);
    expect(facts.tlv.unknownIds).toEqual([9999]);
  });

  it('rejects accounts outside the two supported token programs', () => {
    expect(() =>
      decodeTokenMintAccount(publicKey(6), mintAccount(SystemProgram.programId)),
    ).toThrow(/unsupported token mint owner/i);
  });

  it('rejects an uninitialized mint', () => {
    expect(() =>
      decodeTokenMintAccount(
        publicKey(7),
        mintAccount(TOKEN_PROGRAM_ID, { initialized: false }),
      ),
    ).toThrow(/not initialized/i);
  });
});
