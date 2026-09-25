import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Em dashes are banned across this repository. The rule matters most in the
 * strings a user actually reads, but it is enforced everywhere so nobody has
 * to judge which strings those are: a comment gets copied into a message far
 * more often than anyone intends.
 *
 * En dashes are caught too. They are visually near-identical at chat sizes and
 * would otherwise become the obvious way around this test.
 */
// Built from character codes so this file does not trip its own rule while
// defining it. The guard therefore polices itself like any other source file.
const EM_DASH = String.fromCharCode(0x2014);
const EN_DASH = String.fromCharCode(0x2013);
const AMPERSAND = String.fromCharCode(0x26);

const BANNED = Object.freeze([
  { name: 'em dash', needle: EM_DASH, replaceWith: 'a hyphen, comma, colon, or full stop' },
  { name: 'en dash', needle: EN_DASH, replaceWith: 'a hyphen, or the word "to" in a range' },
  { name: 'escaped em dash', needle: '\u2014', replaceWith: 'a hyphen' },
  { name: 'escaped en dash', needle: '\u2013', replaceWith: 'a hyphen' },
  { name: 'HTML em dash entity', needle: `${AMPERSAND}mdash;`, replaceWith: 'a hyphen' },
  { name: 'HTML en dash entity', needle: `${AMPERSAND}ndash;`, replaceWith: 'a hyphen' },
]);

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCAN_ROOTS = Object.freeze(['src', 'test', 'scripts', 'docs']);
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.md', '.toml']);
const SKIP_DIRECTORIES = new Set(['node_modules', 'generated', '.git']);

function sourceFilesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_DIRECTORIES.has(entry.name)) continue;
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...sourceFilesUnder(entryPath));
    } else if (SCAN_EXTENSIONS.has(extname(entry.name))) {
      found.push(entryPath);
    }
  }
  return found;
}

describe('typography rules', () => {
  it('contains no em dashes or en dashes anywhere in the repository', () => {
    const files = SCAN_ROOTS.flatMap((root) => sourceFilesUnder(join(REPOSITORY_ROOT, root)));
    const offences: string[] = [];

    for (const file of files) {
      const contents = readFileSync(file, 'utf8');
      const lines = contents.split('\n');
      for (const rule of BANNED) {
        if (!contents.includes(rule.needle)) continue;
        lines.forEach((line, index) => {
          if (line.includes(rule.needle)) {
            offences.push(
              `${relative(REPOSITORY_ROOT, file)}:${index + 1} contains an ${rule.name}; use ${rule.replaceWith}`,
            );
          }
        });
      }
    }

    expect(files.length).toBeGreaterThan(100);
    expect(offences).toEqual([]);
  });
});
