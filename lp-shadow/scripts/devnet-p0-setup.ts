/**
 * Prepares the devnet wallet for the P0 tests, and reports its funding state.
 *
 * The key is generated and held inside src/custody, never here: an ESLint rule
 * forbids any other code path from touching a Keypair, and that rule is worth
 * more than the convenience of a local one. This script only ever sees an
 * encrypted wallet and a public address.
 *
 * Re-runnable. It reuses the stored wallet if one exists, so funding it is not
 * wasted work.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Connection, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { LocalKmsAdapter, createEncryptedWallet } from '../src/custody/index.js';
import type { EncryptedWallet } from '../src/custody/index.js';

const RPC = process.env.DEVNET_RPC ?? 'https://api.devnet.solana.com';
const DIRECTORY = '.devnet-e2e';
const WALLET_PATH = `${DIRECTORY}/p0-wallet.json`;
const KMS_KEY_PATH = `${DIRECTORY}/local-kms.key`;
const TARGET_SOL = 2;

type StoredWallet = {
  publicKey: string;
  keyCiphertext: number[];
  encryptedDataKey: number[];
  kmsKeyId: string;
};

function store(wallet: EncryptedWallet): void {
  const serialisable: StoredWallet = {
    publicKey: wallet.publicKey,
    keyCiphertext: [...wallet.keyCiphertext],
    encryptedDataKey: [...wallet.encryptedDataKey],
    kmsKeyId: wallet.kmsKeyId,
  };
  writeFileSync(WALLET_PATH, JSON.stringify(serialisable));
}

async function loadOrCreate(): Promise<string> {
  mkdirSync(DIRECTORY, { recursive: true });
  if (existsSync(WALLET_PATH)) {
    const stored = JSON.parse(readFileSync(WALLET_PATH, 'utf8')) as StoredWallet;
    return stored.publicKey;
  }
  const kms = await LocalKmsAdapter.fromDevelopmentKeyFile(KMS_KEY_PATH);
  const wallet = await createEncryptedWallet(kms);
  store(wallet);
  return wallet.publicKey;
}

async function main(): Promise<void> {
  const connection = new Connection(RPC, 'confirmed');
  const address = await loadOrCreate();
  const balance = await connection.getBalance(new PublicKey(address));
  const sol = balance / LAMPORTS_PER_SOL;

  process.stdout.write(`rpc      ${RPC}\n`);
  process.stdout.write(`wallet   ${WALLET_PATH} (gitignored)\n`);
  process.stdout.write(`address  ${address}\n`);
  process.stdout.write(`balance  ${sol} SOL\n\n`);

  if (sol >= TARGET_SOL) {
    process.stdout.write('READY. The P0 tests can run.\n');
    return;
  }

  process.stdout.write(`NEEDS FUNDING. Send at least ${TARGET_SOL} devnet SOL to the address above.\n\n`);
  process.stdout.write('  Web faucet:  https://faucet.solana.com\n');
  process.stdout.write(`  Or the CLI:  solana airdrop 2 ${address} --url devnet\n\n`);
  process.stdout.write('Devnet SOL is free and worthless. Re-run this script to confirm.\n');
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
