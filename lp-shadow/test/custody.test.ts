import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CloudKmsAdapter,
  LocalKmsAdapter,
  createEncryptedWallet,
  signTransaction,
} from '../src/custody/index.js';

const masterKey = Buffer.alloc(32, 7).toString('base64');

describe('local envelope encryption', () => {
  it('requires an explicit 32-byte master key', () => {
    expect(() => LocalKmsAdapter.fromEnvironment({})).toThrow(/LPBOT_LOCAL_KMS_MASTER_KEY/);
    expect(() =>
      LocalKmsAdapter.fromEnvironment({ LPBOT_LOCAL_KMS_MASTER_KEY: 'not-base64' }),
    ).toThrow(/32 bytes/);
  });

  it('generates independent encrypted project wallets without exposing a signer', async () => {
    const kms = LocalKmsAdapter.fromEnvironment({ LPBOT_LOCAL_KMS_MASTER_KEY: masterKey });
    const first = await createEncryptedWallet(kms);
    const second = await createEncryptedWallet(kms);

    expect(new PublicKey(first.publicKey).toBase58()).toBe(first.publicKey);
    expect(first.publicKey).not.toBe(second.publicKey);
    expect(first.keyCiphertext).not.toEqual(second.keyCiphertext);
    expect(first.encryptedDataKey).not.toEqual(second.encryptedDataKey);
    expect(Object.keys(first).sort()).toEqual([
      'encryptedDataKey',
      'keyCiphertext',
      'kmsKeyId',
      'publicKey',
    ]);
  });

  it('reuses an owner-local development KMS file for resumable devnet proofs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lpbot-kms-'));
    try {
      const path = join(directory, 'master.key');
      const first = await LocalKmsAdapter.fromDevelopmentKeyFile(path);
      const wallet = await createEncryptedWallet(first);
      const second = await LocalKmsAdapter.fromDevelopmentKeyFile(path);
      const transaction = new VersionedTransaction(
        new TransactionMessage({
          payerKey: new PublicKey(wallet.publicKey),
          recentBlockhash: '11111111111111111111111111111111',
          instructions: [],
        }).compileToV0Message(),
      );
      await expect(signTransaction(second, wallet, transaction, 'devnet')).resolves.toBe(transaction);
      expect((await readFile(path)).byteLength).toBe(32);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('decrypts only long enough to sign and returns the signed transaction', async () => {
    const kms = LocalKmsAdapter.fromEnvironment({ LPBOT_LOCAL_KMS_MASTER_KEY: masterKey });
    const wallet = await createEncryptedWallet(kms);
    const message = new TransactionMessage({
      payerKey: new PublicKey(wallet.publicKey),
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [],
    }).compileToV0Message();
    const transaction = new VersionedTransaction(message);

    const signed = await signTransaction(kms, wallet, transaction, 'devnet');

    expect(signed).toBe(transaction);
    expect([...signed.signatures[0]!].some((byte) => byte !== 0)).toBe(true);
    expect(wallet.keyCiphertext).toEqual(expect.any(Uint8Array));
  });

  it('rejects ciphertext tampering before a signer can be constructed', async () => {
    const kms = LocalKmsAdapter.fromEnvironment({ LPBOT_LOCAL_KMS_MASTER_KEY: masterKey });
    const wallet = await createEncryptedWallet(kms);
    wallet.keyCiphertext[wallet.keyCiphertext.length - 1]! ^= 1;
    const transaction = new VersionedTransaction(
      new TransactionMessage({
        payerKey: new PublicKey(wallet.publicKey),
        recentBlockhash: '11111111111111111111111111111111',
        instructions: [],
      }).compileToV0Message(),
    );

    await expect(signTransaction(kms, wallet, transaction, 'devnet')).rejects.toThrow(/authenticate|decrypt/i);
    expect([...transaction.signatures[0]!].every((byte) => byte === 0)).toBe(true);
  });
});

describe('cloud KMS boundary', () => {
  it('stays an explicit stub until the deployment KMS is chosen', async () => {
    const adapter = new CloudKmsAdapter();
    await expect(adapter.generateDataKey()).rejects.toThrow(/TODO.*KMS/i);
    await expect(adapter.decryptDataKey(Uint8Array.of(1))).rejects.toThrow(/TODO.*KMS/i);
  });
});

describe('multi-signer transactions', () => {
  it('preserves a co-signature instead of discarding it', async () => {
    // Some Meteora instructions require a second signer: placing a limit order
    // needs the limit-order account itself to sign, and creating a position
    // needs the position account. Transaction.sign() resets the signature list
    // to only the signers it was handed, so the second custody call would
    // silently drop the first signature and the transaction would be rejected
    // on submission for a missing signature.
    const kms = LocalKmsAdapter.fromEnvironment({ LPBOT_LOCAL_KMS_MASTER_KEY: masterKey });
    const payer = await createEncryptedWallet(kms);
    const coSigner = await createEncryptedWallet(kms);
    const payerAddress = new PublicKey(payer.publicKey);
    const coSignerAddress = new PublicKey(coSigner.publicKey);

    const instruction = SystemProgram.transfer({
      fromPubkey: payerAddress,
      toPubkey: coSignerAddress,
      lamports: 1,
    });
    instruction.keys.push({
      pubkey: coSignerAddress,
      isSigner: true,
      isWritable: false,
    });
    const transaction = new Transaction().add(instruction);
    transaction.feePayer = payerAddress;
    transaction.recentBlockhash = PublicKey.default.toBase58();

    await signTransaction(kms, coSigner, transaction, 'devnet');
    const signed = await signTransaction(kms, payer, transaction, 'devnet');

    const present = signed.signatures.filter((entry) => entry.signature !== null);
    expect(present).toHaveLength(2);
    expect(signed.verifySignatures()).toBe(true);
  });
});
