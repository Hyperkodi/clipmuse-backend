import { readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * These modules are deliberately unwired data/evidence boundaries. Runtime
 * composition must not quietly make them reachable from a bot, service,
 * custody/execution path, script, or an older readiness/signing path.
 */
const PROTECTED_STAGE0_DATA_MODULES = Object.freeze([
  'src/devnet/cappedInitialLiquidityStage0PreReadinessScope.ts',
  'src/devnet/cappedInitialLiquidityStage0PreReadinessWorkSource.ts',
  'src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts',
  'src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.ts',
  'src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.ts',
  'src/devnet/cappedInitialLiquidityStage0WalletAssetInventoryRpc.ts',
  'src/devnet/cappedInitialLiquidityStage0DlmmPoolScan.ts',
] as const);

/**
 * The only current production links inside the protected data-only set. Keep
 * this intentionally narrow: any new link is a design review, not a silent
 * convenience import. Tests are intentionally outside this production list.
 */
const ALLOWED_PROTECTED_SOURCE_EDGES = Object.freeze([
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0PreReadinessWorkSource.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0PreReadinessScope.ts',
    kind: 'import' as const,
  },
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0PreReadinessScope.ts',
    kind: 'import' as const,
  },
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0PreReadinessScope.ts',
    kind: 'import' as const,
  },
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.ts',
    kind: 'import' as const,
  },
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.ts',
    kind: 'import' as const,
  },
  {
    importer: 'src/devnet/cappedInitialLiquidityStage0WalletAssetInventoryRpc.ts',
    target: 'src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.ts',
    kind: 'import' as const,
  },
] as const);

const RUNTIME_SCAN_ROOTS = Object.freeze(['src', 'scripts'] as const);
const SOURCE_EXTENSIONS = Object.freeze(['.ts', '.tsx', '.mts', '.cts'] as const);
const RUNTIME_JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));

/**
 * Explicit sentinels make the intended coverage obvious even though the scan
 * recursively covers all of src/ and scripts/. The readiness/signing entries
 * are included individually so a future relocation cannot silently narrow
 * this contract.
 */
const REQUIRED_RUNTIME_COVERAGE = Object.freeze([
  'src/bot/bot.ts',
  'src/bot/main.ts',
  'src/service/index.ts',
  'src/custody/index.ts',
  'src/execution/index.ts',
  'scripts/devnet-capped-preflight.ts',
  'scripts/devnet-custodial-e2e.ts',
  'src/index.ts',
  'src/replay/replay.ts',
  'src/report/run.ts',
  'src/devnet/cappedInitialLiquidityStage0ApprovedMessageRevalidation.ts',
  'src/devnet/cappedInitialLiquidityStage0PreSignReadiness.ts',
  'src/devnet/cappedInitialLiquidityStage0PreSignWorkSource.ts',
  'src/devnet/cappedInitialLiquidityStage0RunAssessment.ts',
  'src/devnet/cappedInitialLiquidityStage0RunAssessmentDynamicCollector.ts',
  'src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts',
  'src/devnet/cappedInitialLiquidityStage0RunReadiness.ts',
  'src/devnet/cappedInitialLiquidityStage0RunReadinessStore.ts',
  'src/devnet/cappedInitialLiquidityStage0RunState.ts',
  'src/devnet/cappedInitialLiquidityStage0RunStateStore.ts',
  'src/devnet/cappedInitialLiquidityStage0SignOnly.ts',
] as const);

type ProtectedModulePath = (typeof PROTECTED_STAGE0_DATA_MODULES)[number];
type ImportKind = 'import' | 're-export' | 'dynamic-import' | 'import-type';

type RuntimeSource = Readonly<{
  absolutePath: string;
  relativePath: string;
  contents: string;
}>;

type ProtectedImportOccurrence = Readonly<{
  importer: string;
  target: ProtectedModulePath;
  specifier: string;
  kind: ImportKind;
  line: number;
}>;

function slashPath(value: string): string {
  return value.split(sep).join('/');
}

function relativePath(absolutePath: string): string {
  return slashPath(relative(REPOSITORY_ROOT, absolutePath));
}

function normalizedAbsolutePath(value: string): string {
  const normalized = slashPath(resolve(value));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const protectedModuleByAbsolutePath = new Map<string, ProtectedModulePath>(
  PROTECTED_STAGE0_DATA_MODULES.map((modulePath) => [
    normalizedAbsolutePath(join(REPOSITORY_ROOT, modulePath)),
    modulePath,
  ]),
);

async function typeScriptFilesUnder(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nestedFiles = await Promise.all(entries.map(async (entry) => {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptFilesUnder(entryPath);
    return SOURCE_EXTENSIONS.includes(extname(entry.name) as (typeof SOURCE_EXTENSIONS)[number])
      ? [entryPath]
      : [];
  }));
  return nestedFiles.flat();
}

async function runtimeSourcesFromRepositoryRoot(): Promise<readonly RuntimeSource[]> {
  const files = (await Promise.all(
    RUNTIME_SCAN_ROOTS.map((root) => typeScriptFilesUnder(join(REPOSITORY_ROOT, root))),
  )).flat().sort((left, right) => codeUnitCompare(relativePath(left), relativePath(right)));

  return Promise.all(files.map(async (absolutePath) => ({
    absolutePath,
    relativePath: relativePath(absolutePath),
    contents: await readFile(absolutePath, 'utf8'),
  })));
}

function literalSpecifier(value: ts.Node | undefined): string | null {
  if (value !== undefined && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))) {
    return value.text;
  }
  return null;
}

function sourcePathCandidates(importerAbsolutePath: string, specifier: string): readonly string[] {
  if (!specifier.startsWith('.')) return [];

  const resolvedSpecifier = resolve(dirname(importerAbsolutePath), specifier);
  const extension = extname(resolvedSpecifier);
  const extensionless = RUNTIME_JS_EXTENSIONS.has(extension)
    ? resolvedSpecifier.slice(0, -extension.length)
    : resolvedSpecifier;

  return [
    resolvedSpecifier,
    ...SOURCE_EXTENSIONS.map((sourceExtension) => `${extensionless}${sourceExtension}`),
    ...SOURCE_EXTENSIONS.map((sourceExtension) => join(extensionless, `index${sourceExtension}`)),
  ].map(normalizedAbsolutePath);
}

function protectedTargetForSpecifier(
  importerAbsolutePath: string,
  specifier: string,
): ProtectedModulePath | null {
  for (const candidate of sourcePathCandidates(importerAbsolutePath, specifier)) {
    const protectedModule = protectedModuleByAbsolutePath.get(candidate);
    if (protectedModule !== undefined) return protectedModule;
  }
  return null;
}

function findProtectedImports(source: RuntimeSource): readonly ProtectedImportOccurrence[] {
  const parsed = ts.createSourceFile(
    source.absolutePath,
    source.contents,
    ts.ScriptTarget.Latest,
    true,
  );
  const occurrences: ProtectedImportOccurrence[] = [];

  function add(kind: ImportKind, specifier: string | null, node: ts.Node): void {
    if (specifier === null) return;
    const target = protectedTargetForSpecifier(source.absolutePath, specifier);
    if (target === null) return;
    occurrences.push({
      importer: source.relativePath,
      target,
      specifier,
      kind,
      line: parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1,
    });
  }

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) {
      add('import', literalSpecifier(node.moduleSpecifier), node);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      add('re-export', literalSpecifier(node.moduleSpecifier), node);
    } else if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      add('dynamic-import', literalSpecifier(node.arguments[0]), node);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add('import-type', literalSpecifier(node.argument.literal), node);
    }
    ts.forEachChild(node, visit);
  }

  visit(parsed);
  return occurrences;
}

function occurrenceKey(importer: string, target: string, kind: ImportKind): string {
  return `${kind}: ${importer} -> ${target}`;
}

function describeOccurrence(occurrence: ProtectedImportOccurrence): string {
  return [
    `${occurrence.importer}:${occurrence.line}`,
    `${occurrence.kind} ${JSON.stringify(occurrence.specifier)}`,
    `-> ${occurrence.target}`,
  ].join(' ');
}

describe('capped Devnet Stage 0 data-module runtime boundary', () => {
  it('keeps the unwired data-only modules out of runtime roots and older readiness/signing paths', async () => {
    const sources = await runtimeSourcesFromRepositoryRoot();
    const scannedPaths = sources.map((source) => source.relativePath);

    expect(scannedPaths).toEqual(expect.arrayContaining([
      ...PROTECTED_STAGE0_DATA_MODULES,
      ...REQUIRED_RUNTIME_COVERAGE,
    ]));

    const protectedImports = sources.flatMap(findProtectedImports);
    const allowedOccurrences = new Set(
      ALLOWED_PROTECTED_SOURCE_EDGES.map(({ importer, target, kind }) =>
        occurrenceKey(importer, target, kind),
      ),
    );
    const actualAllowedOccurrences = protectedImports
      .filter((occurrence) => allowedOccurrences.has(
        occurrenceKey(occurrence.importer, occurrence.target, occurrence.kind),
      ))
      .map((occurrence) => occurrenceKey(occurrence.importer, occurrence.target, occurrence.kind))
      .sort();
    const expectedAllowedOccurrences = [...allowedOccurrences].sort();
    const forbiddenImports = protectedImports
      .filter((occurrence) => !allowedOccurrences.has(
        occurrenceKey(occurrence.importer, occurrence.target, occurrence.kind),
      ))
      .map(describeOccurrence)
      .sort();

    expect(actualAllowedOccurrences).toEqual(expectedAllowedOccurrences);
    expect(forbiddenImports).toEqual([]);
  });
});
