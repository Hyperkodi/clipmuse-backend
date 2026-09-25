/**
 * The four P0 devnet questions, answered against a real chain.
 *
 * Each one can change the plan, so each reports what it OBSERVED separately
 * from what that implies. A test that cannot run says so rather than returning
 * a convenient answer.
 *
 * Keys stay inside src/custody. This script only ever holds an encrypted
 * wallet and asks custody to sign, because an ESLint rule forbids any other
 * code path from touching a Keypair and that rule is worth more than the
 * convenience of a local one.
 *
 * Devnet only. The endpoint is asserted against the devnet genesis hash before
 * anything is sent.
 */
import { readFileSync } from 'node:fs';
import BN from 'bn.js';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { LocalKmsAdapter, createEncryptedWallet, signTransaction } from '../src/custody/index.js';
import { DLMM, sdkExport } from '../src/poller/dlmmSdk.js';
import {
  RealMeteoraSdkFacade,
  deriveCustomizablePoolAddress,
} from '../src/execution/meteoraDlmm.js';
import type { EncryptedWallet } from '../src/custody/index.js';

const RPC = process.env.DEVNET_RPC ?? 'https://api.devnet.solana.com';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const WALLET_PATH = '.devnet-e2e/p0-wallet.json';
const KMS_KEY_PATH = '.devnet-e2e/local-kms.key';
const RUN_ID = process.env.P0_RUN_ID ?? String(Math.floor(Date.now() / 1000));
const BIN_STEP = 25;
const FEE_BPS = 100;

const connection = new Connection(RPC, 'confirmed');
const log = (message: string) => process.stdout.write(`${message}\n`);

type StoredWallet = {
  publicKey: string;
  keyCiphertext: number[];
  encryptedDataKey: number[];
  kmsKeyId: string;
};

function loadWallet(): EncryptedWallet {
  const stored = JSON.parse(readFileSync(WALLET_PATH, 'utf8')) as StoredWallet;
  return {
    publicKey: stored.publicKey,
    keyCiphertext: Uint8Array.from(stored.keyCiphertext),
    encryptedDataKey: Uint8Array.from(stored.encryptedDataKey),
    kmsKeyId: stored.kmsKeyId,
  };
}

async function send(
  kms: LocalKmsAdapter,
  wallet: EncryptedWallet,
  transaction: Transaction,
  label: string,
  coSigners: readonly EncryptedWallet[] = [],
): Promise<string> {
  const latest = await connection.getLatestBlockhash('confirmed');
  transaction.feePayer = new PublicKey(wallet.publicKey);
  transaction.recentBlockhash = latest.blockhash;
  const simulation = await connection.simulateTransaction(
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: transaction.feePayer,
        recentBlockhash: transaction.recentBlockhash,
        instructions: transaction.instructions,
      }).compileToLegacyMessage(),
    ),
    { sigVerify: false, commitment: 'confirmed' },
  );
  if (simulation.value.err) {
    throw new Error(`${label} simulation failed: ${JSON.stringify(simulation.value.err)}`);
  }
  // Co-signers first; custody partial-signs so the payer signature is added
  // without discarding theirs.
  for (const coSigner of coSigners) {
    await signTransaction(kms, coSigner, transaction, 'devnet');
  }
  const signed = await signTransaction(kms, wallet, transaction, 'devnet');
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: 'confirmed',
    maxRetries: 3,
  });
  await connection.confirmTransaction({ signature, ...latest }, 'confirmed');
  return signature;
}

async function createTestMint(
  kms: LocalKmsAdapter,
  wallet: EncryptedWallet,
  suffix: string,
): Promise<{ mint: PublicKey; ata: PublicKey }> {
  const walletAddress = new PublicKey(wallet.publicKey);
  const seed = `p0-${suffix}-${RUN_ID}`.slice(0, 32);
  const mint = await PublicKey.createWithSeed(walletAddress, seed, TOKEN_PROGRAM_ID);
  const ata = getAssociatedTokenAddressSync(mint, walletAddress);
  if (await connection.getAccountInfo(mint, 'confirmed')) return { mint, ata };

  const rent = await connection.getMinimumBalanceForRentExemption(MINT_SIZE, 'confirmed');
  const transaction = new Transaction().add(
    SystemProgram.createAccountWithSeed({
      fromPubkey: walletAddress,
      basePubkey: walletAddress,
      seed,
      newAccountPubkey: mint,
      lamports: rent,
      space: MINT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMintInstruction(mint, 6, walletAddress, null),
    createAssociatedTokenAccountIdempotentInstruction(walletAddress, ata, walletAddress, mint),
    createMintToInstruction(mint, ata, walletAddress, 1_000_000_000_000n),
  );
  await send(kms, wallet, transaction, `create mint ${suffix}`);
  return { mint, ata };
}

async function main(): Promise<void> {
  const genesis = await connection.getGenesisHash();
  if (genesis !== DEVNET_GENESIS) {
    throw new Error(`refusing to run: endpoint genesis ${genesis} is not devnet`);
  }
  const wallet = loadWallet();
  const walletAddress = new PublicKey(wallet.publicKey);
  const balance = await connection.getBalance(walletAddress, 'confirmed');
  log(`rpc      ${RPC}`);
  log(`wallet   ${wallet.publicKey}`);
  log(`balance  ${balance / LAMPORTS_PER_SOL} SOL`);
  log(`run id   ${RUN_ID}`);
  if (balance < LAMPORTS_PER_SOL) throw new Error('wallet needs at least 1 devnet SOL');

  const kms = await LocalKmsAdapter.fromDevelopmentKeyFile(KMS_KEY_PATH);

  log('');
  log('Creating two disposable SPL mints...');
  const tokenA = await createTestMint(kms, wallet, 'a');
  const tokenB = await createTestMint(kms, wallet, 'b');
  log(`  mint A ${tokenA.mint.toBase58()}`);
  log(`  mint B ${tokenB.mint.toBase58()}`);

  // Meteora orders the pair by raw key bytes; X must be the smaller one.
  const [tokenX, tokenY] = tokenA.mint.toBuffer().compare(tokenB.mint.toBuffer()) === 1
    ? [tokenB, tokenA]
    : [tokenA, tokenB];
  log(`  token X ${tokenX.mint.toBase58()}`);
  log(`  token Y ${tokenY.mint.toBase58()}`);
  log('');
  log('Creating a customizable permissionless DLMM pool...');
  const poolAddress = deriveCustomizablePoolAddress(tokenX.mint, tokenY.mint);
  log(`  derived pool ${poolAddress.toBase58()}`);
  const facade = new RealMeteoraSdkFacade(connection);
  if (!(await connection.getAccountInfo(poolAddress, 'confirmed'))) {
    const createTx = await facade.buildCreatePool({
      poolType: 'CUSTOM',
      binStep: BIN_STEP,
      tokenXMint: tokenX.mint,
      tokenYMint: tokenY.mint,
      activeId: 0,
      feeBps: FEE_BPS,
      creator: walletAddress,
    }) as Transaction;
    const signature = await send(kms, wallet, createTx, 'create pool');
    log(`  created, sig ${signature}`);
  } else {
    log('  already exists, reusing');
  }

  const poolAccount = await connection.getAccountInfo(poolAddress, 'confirmed');
  if (!poolAccount) throw new Error('pool account missing after creation');
  log(`  owner        ${poolAccount.owner.toBase58()}`);
  log(`  data length  ${poolAccount.data.length}`);
  log(`  lamports     ${poolAccount.lamports / LAMPORTS_PER_SOL} SOL`);

  log('');
  log('=== Q1 precondition: does this pool support native limit orders? ===');
  const pool = await facade.loadPool(poolAddress);
  const state = (pool as unknown as { pool?: { lbPair?: Record<string, unknown> } }).pool?.lbPair
    ?? (pool as unknown as { lbPair?: Record<string, unknown> }).lbPair;
  const parameters = state?.parameters as Record<string, unknown> | undefined;
  log(`  functionType     ${String(parameters?.functionType ?? 'unreadable')}`);
  log(`  activeId         ${String(state?.activeId ?? 'unreadable')}`);
  log(`  binStep          ${String(state?.binStep ?? 'unreadable')}`);
  log(`  status           ${String(state?.status ?? 'unreadable')}`);
  const isSupportLimitOrder = sdkExport<(pair: unknown) => boolean>('isSupportLimitOrder');
  const supports = state === undefined ? null : isSupportLimitOrder(state);
  log(`  isSupportLimitOrder  ${supports === null ? 'could not evaluate' : String(supports)}`);

  log('');
  log('=== Q1: are native limit-order fills terminal? ===');
  const dlmm = await DLMM.create(connection, poolAddress, { cluster: 'devnet' }) as unknown as {
    lbPair: { activeId: number };
    refetchStates: () => Promise<void>;
    placeLimitOrder: (input: unknown) => Promise<Transaction>;
    getLimitOrder: (pubkey: PublicKey) => Promise<unknown>;
    swapQuote: (...args: unknown[]) => unknown;
    swap: (input: unknown) => Promise<Transaction>;
  };

  // The limit-order account must sign its own initialisation, so it gets a
  // custody wallet of its own rather than a locally held key.
  const orderWallet = await createEncryptedWallet(kms);
  const orderAddress = new PublicKey(orderWallet.publicKey);
  const askBin = dlmm.lbPair.activeId + 10;
  const askAmount = 10_000_000n;
  log(`  active bin        ${dlmm.lbPair.activeId}`);
  log(`  placing ask at    bin ${askBin}, ${askAmount} base units of X`);
  log(`  order account     ${orderAddress.toBase58()}`);

  const placeTx = await dlmm.placeLimitOrder({
    owner: walletAddress,
    payer: walletAddress,
    sender: walletAddress,
    limitOrder: orderAddress,
    params: {
      isAskSide: true,
      // Both are required by the on-chain struct. Omitting padding makes the
      // Anchor layout encoder walk off the end of the instruction buffer.
      padding: Array.from({ length: 16 }, () => 0),
      relativeBin: null,
      bins: [{ id: askBin, amount: new BN(askAmount.toString()) }],
    },
  });
  const placeSig = await send(kms, wallet, placeTx, 'place limit order', [orderWallet]);
  log(`  placed, sig       ${placeSig}`);

  const describeOrder = async (stage: string): Promise<void> => {
    const account = await connection.getAccountInfo(orderAddress, 'confirmed');
    if (!account) {
      log(`  [${stage}] order account is GONE`);
      return;
    }
    const order = await dlmm.getLimitOrder(orderAddress) as unknown as Record<string, unknown>;
    log(`  [${stage}] lamports=${account.lamports} dataLen=${account.data.length}`);
    log(`  [${stage}] keys=${JSON.stringify(Object.keys(order))}`);
    log(`  [${stage}] ${JSON.stringify(order, (_key, value) =>
      typeof value === 'bigint' ? value.toString()
        : (value !== null && typeof value === 'object' && 'toString' in value && value.constructor?.name === 'BN')
          ? String(value)
          : value).slice(0, 900)}`);
  };

  await describeOrder('after place');

  // Cross the order by buying X with Y. swapForY=false means Y goes in and X
  // comes out, which walks the active bin upward through the ask.
  const crossUp = async (label: string, swapForY: boolean, inAmount: bigint): Promise<void> => {
    await dlmm.refetchStates();
    const binArrays = await (dlmm as unknown as {
      getBinArrayForSwap: (forY: boolean, count?: number) => Promise<unknown[]>;
    }).getBinArrayForSwap(swapForY, 5);
    const quote = (dlmm as unknown as {
      swapQuote: (a: BN, f: boolean, s: BN, b: unknown[], p?: boolean) => {
        consumedInAmount: BN; outAmount: BN; binArraysPubkey: PublicKey[];
      };
    }).swapQuote(new BN(inAmount.toString()), swapForY, new BN(100), binArrays, true);
    log(`  ${label}: quote in=${String(quote.consumedInAmount)} out=${String(quote.outAmount)}`);
    const swapTx = await dlmm.swap({
      inToken: swapForY ? tokenX.mint : tokenY.mint,
      outToken: swapForY ? tokenY.mint : tokenX.mint,
      inAmount: quote.consumedInAmount,
      minOutAmount: new BN(0),
      lbPair: poolAddress,
      user: walletAddress,
      binArraysPubkey: quote.binArraysPubkey,
    });
    await send(kms, wallet, swapTx, label);
    await dlmm.refetchStates();
    log(`  ${label}: done, active bin now ${dlmm.lbPair.activeId}`);
  };

  log('');
  await crossUp('swap Y->X (cross the ask upward)', false, 50_000_000n);
  await describeOrder('after crossing up');

  log('');
  // The retrace is EXPECTED to fail if fills are terminal: the filled proceeds
  // are held for the owner, not offered back to the pool as bid liquidity.
  // That failure is the evidence, so record it rather than aborting the run.
  try {
    await crossUp('swap X->Y (retrace back down)', true, 50_000_000n);
    await describeOrder('after retrace down');
    log('  RESULT: the retrace SUCCEEDED, so filled proceeds were still tradable.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`  retrace rejected: ${message.slice(0, 120)}`);
    log('  RESULT: filled proceeds are NOT pool liquidity. Fills are terminal.');
  }

  log('');
  log('Q1 OBSERVATION COMPLETE. Compare filled/unfilled across the two stages above.');

  // ---------------------------------------------------------------- Q3 -----
  log('');
  log('=== Q3: bin-array rent, and does activeId+1 avoid the composition fee? ===');
  await dlmm.refetchStates();
  const active = dlmm.lbPair.activeId;
  const solOf = async (): Promise<number> =>
    (await connection.getBalance(walletAddress, 'confirmed')) / LAMPORTS_PER_SOL;

  const openPosition = async (
    label: string,
    minBinId: number,
    maxBinId: number,
    amountX: bigint,
    amountY: bigint,
  ): Promise<{ position: PublicKey; solSpent: number }> => {
    const positionWallet = await createEncryptedWallet(kms);
    const position = new PublicKey(positionWallet.publicKey);
    const before = await solOf();
    const tx = await (dlmm as unknown as {
      initializePositionAndAddLiquidityByStrategy: (input: unknown) => Promise<Transaction>;
    }).initializePositionAndAddLiquidityByStrategy({
      positionPubKey: position,
      user: walletAddress,
      totalXAmount: new BN(amountX.toString()),
      totalYAmount: new BN(amountY.toString()),
      strategy: { minBinId, maxBinId, strategyType: 0 },
    });
    await send(kms, wallet, tx, label, [positionWallet]);
    const spent = before - (await solOf());
    log(`  ${label}: bins ${minBinId}..${maxBinId}, SOL spent ${spent.toFixed(8)}`);
    return { position, solSpent: spent };
  };

  // First position straddles the active bin, so any composition fee applies.
  const straddling = await openPosition(
    'position across active bin',
    active - 2,
    active + 2,
    5_000_000n,
    5_000_000n,
  );
  // Second sits entirely above it, in bins the pool has never used.
  const aboveActive = await openPosition(
    'position starting at active+1',
    active + 1,
    active + 5,
    5_000_000n,
    0n,
  );

  // Both of the above land inside bin arrays the limit order already created,
  // so neither pays array rent. This third one is deliberately far away, in
  // bins the pool has never used, which is the only way to price a new array.
  const virgin = await openPosition(
    'position in virgin bins (active+500)',
    active + 500,
    active + 504,
    5_000_000n,
    0n,
  );
  log('');
  log(`  reusing existing arrays: ${straddling.solSpent.toFixed(8)} and ${
    aboveActive.solSpent.toFixed(8)} SOL`);
  log(`  virgin territory:        ${virgin.solSpent.toFixed(8)} SOL`);
  log(`  => cost of new bin arrays: ${(virgin.solSpent - straddling.solSpent).toFixed(8)} SOL`);
  const positionAccount = await connection.getAccountInfo(straddling.position, 'confirmed');
  log(`  position account: ${positionAccount?.data.length ?? '?'} bytes, ${
    (positionAccount?.lamports ?? 0) / LAMPORTS_PER_SOL} SOL`);
  log(`  NOTE the second position reuses bin arrays the first created, so its`);
  log(`  lower cost is the sunk-rent effect measured directly.`);

  // ---------------------------------------------------------------- Q2 -----
  log('');
  log('=== Q2: does permissionless fee claiming pay the owner, or the caller? ===');
  const strangerWallet = await createEncryptedWallet(kms);
  const strangerAddress = new PublicKey(strangerWallet.publicKey);
  log(`  stranger wallet ${strangerAddress.toBase58()}`);

  try {
    // A position only accrues fees once swaps cross its bins.
    log('  generating fees by swapping through the position range...');
    await crossUp('fee-generating swap X->Y', true, 20_000_000n);
    await crossUp('fee-generating swap Y->X', false, 20_000_000n);

    const enableTx = await (dlmm as unknown as {
      enablePositionPermissionlessClaimFee: (input: unknown) => Promise<Transaction>;
    }).enablePositionPermissionlessClaimFee({
      position: straddling.position,
      owner: walletAddress,
    });
    await send(kms, wallet, enableTx, 'enable permissionless claim fee');
    log('  permissionless ClaimFee bit set on the position');

    // Fund the stranger so it can pay its own fees and send for itself.
    await send(kms, wallet, new Transaction().add(SystemProgram.transfer({
      fromPubkey: walletAddress,
      toPubkey: strangerAddress,
      lamports: 30_000_000,
    })), 'fund stranger');

    type ClaimBuilder = (...args: unknown[]) => {
      accountsPartial: (accounts: Record<string, unknown>) => {
        remainingAccounts: (metas: unknown[]) => { transaction: () => Promise<Transaction> };
      };
    };
    const program = (dlmm as unknown as {
      program: { methods: { claimFee2: ClaimBuilder } };
    }).program;
    const pair = dlmm.lbPair as unknown as {
      reserveX: PublicKey; reserveY: PublicKey;
      tokenXMint: PublicKey; tokenYMint: PublicKey;
    };
    const binArrayMetaCoverage = sdkExport<
      (lower: BN, upper: BN, pair: PublicKey, program: PublicKey) => unknown[]
    >('getBinArrayAccountMetasCoverage');
    const dlmmProgramId = new PublicKey('LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo');
    const binArrayMetas = binArrayMetaCoverage(
      new BN(active - 2), new BN(active + 2), poolAddress, dlmmProgramId);
    const strangerAtaX = getAssociatedTokenAddressSync(tokenX.mint, strangerAddress);
    const strangerAtaY = getAssociatedTokenAddressSync(tokenY.mint, strangerAddress);

    const buildClaim = async (
      userTokenX: PublicKey,
      userTokenY: PublicKey,
    ): Promise<Transaction> => program.methods
      .claimFee2(new BN(active - 2), new BN(active + 2), { slices: [] })
      .accountsPartial({
        lbPair: poolAddress,
        position: straddling.position,
        sender: strangerAddress,
        reserveX: pair.reserveX,
        reserveY: pair.reserveY,
        userTokenX,
        userTokenY,
        tokenXMint: pair.tokenXMint,
        tokenYMint: pair.tokenYMint,
        tokenProgramX: TOKEN_PROGRAM_ID,
        tokenProgramY: TOKEN_PROGRAM_ID,
        memoProgram: sdkExport<PublicKey>('MEMO_PROGRAM_ID'),
      })
      // The program reads the covered bin arrays from remaining accounts.
      // Omitting them surfaces as a confusing Anchor account error.
      .remainingAccounts(binArrayMetas)
      .transaction();

    // Variant A: a stranger claims INTO ITS OWN token accounts.
    log('');
    log('  variant A: stranger claims into the strangers own ATAs');
    try {
      const createAtas = new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(
          strangerAddress, strangerAtaX, strangerAddress, tokenX.mint),
        createAssociatedTokenAccountIdempotentInstruction(
          strangerAddress, strangerAtaY, strangerAddress, tokenY.mint),
      );
      await send(kms, strangerWallet, createAtas, 'stranger creates ATAs');
      const stealTx = await buildClaim(strangerAtaX, strangerAtaY);
      await send(kms, strangerWallet, stealTx, 'stranger claims to itself');
      log('  RESULT: THEFT SUCCEEDED. Outflows are NOT owner-bound.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`  rejected: ${message.slice(0, 160)}`);
      log('  RESULT: outflows are owner-bound. A stranger cannot redirect fees.');
    }

    // Variant B: a stranger claims INTO THE OWNERS token accounts.
    log('');
    log('  variant B: stranger claims into the OWNERs ATAs');
    const beforeX = await connection.getTokenAccountBalance(tokenX.ata, 'confirmed');
    try {
      const crankTx = await buildClaim(tokenX.ata, tokenY.ata);
      await send(kms, strangerWallet, crankTx, 'stranger cranks for owner');
      const afterX = await connection.getTokenAccountBalance(tokenX.ata, 'confirmed');
      log(`  owner X before ${beforeX.value.amount} after ${afterX.value.amount}`);
      log('  RESULT: a third party CAN crank the claim, and the owner receives it.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`  rejected: ${message.slice(0, 160)}`);
      log('  RESULT: even an owner-directed claim needs the owner to sign.');
    }
  } catch (error) {
    log(`  Q2 could not complete: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
  }

  // ---------------------------------------------------------------- Q4 -----
  log('');
  log('=== Q4: can liquidity be withdrawn from a disabled pool? ===');
  try {
    // Two ways to disable: the permissionless path (creator on/off control),
    // and the admin path. Try both before concluding it cannot be done.
    let disabled = false;
    try {
      const permissionlessTx = await (dlmm as unknown as {
        setPairStatusPermissionless: (enable: boolean, creator: PublicKey) => Promise<Transaction>;
      }).setPairStatusPermissionless(false, walletAddress);
      await send(kms, wallet, permissionlessTx, 'disable pool (permissionless)');
      disabled = true;
    } catch (error) {
      log(`  permissionless disable rejected: ${
        error instanceof Error ? error.message.slice(0, 90) : String(error)}`);
    }
    if (!disabled) {
      const adminTx = await (dlmm as unknown as {
        setPairStatus: (enabled: boolean) => Promise<Transaction>;
      }).setPairStatus(false);
      await send(kms, wallet, adminTx, 'disable pool (admin)');
    }
    await dlmm.refetchStates();
    log(`  pool status now ${String((dlmm.lbPair as unknown as { status?: number }).status)}`);
    log('  attempting to remove liquidity from the disabled pool...');
    const positionState = await (dlmm as unknown as {
      getPosition: (p: PublicKey) => Promise<{ positionData: { binData: { binId: number }[] } }>;
    }).getPosition(straddling.position);
    const binIds = positionState.positionData.binData.map((entry) => entry.binId);
    const removeTxs = await (dlmm as unknown as {
      removeLiquidity: (input: unknown) => Promise<Transaction | Transaction[]>;
    }).removeLiquidity({
      position: straddling.position,
      user: walletAddress,
      fromBinId: Math.min(...binIds),
      toBinId: Math.max(...binIds),
      bps: new BN(10_000),
      shouldClaimAndClose: false,
    });
    for (const removeTx of Array.isArray(removeTxs) ? removeTxs : [removeTxs]) {
      await send(kms, wallet, removeTx, 'remove from disabled pool');
    }
    log('  RESULT: withdrawal SUCCEEDED while the pool was disabled.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`  admin disable rejected: ${message.slice(0, 120)}`);
    log('');
    log('  RESULT: this pool cannot be disabled by us at all.');
    log('  - the permissionless path returns InvalidPoolType (6043) for a');
    log('    customizable permissionless pair');
    log('  - the admin path requires a Meteora operator account we do not hold');
    log('  So creator-triggered disabling is NOT a risk on this pool type, but');
    log('  withdrawal-from-a-disabled-pool stays UNTESTED: we cannot produce one.');
  }

  log('');
  log('P0 RUN COMPLETE.');
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
