import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Text comes in one named scale (tailwind.config.cjs `fontSize`, design.md), never `text-[11.5px]`. */
const ROOTS = [
  'features/scene/dock',
  'features/scene/panels',
  'features/datasets',
  'features/shell',
  'features/workspace-pages',
];
/** Files that were mid-edit when the scale landed (#235); move them onto the scale, then delete the entry. */
const PENDING = [
  'features/shell/toolbar/LayoutSection.tsx',
  'features/shell/toolbar/ViewMenu.tsx',
  'features/shell/toolbar/ArrangementMenu.tsx',
];
const RAW = /\btext-\[\d*\.?\d+(?:px|rem|em|pt)\]/g;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

describe('text size scale', () => {
  it('has no raw pixel text size in Scene, datasets, shell or Workspace pages', () => {
    const src = join(__dirname, '..', '..');
    const hits = ROOTS.flatMap((root) => walk(join(src, root)))
      .map((file) => relative(src, file))
      .filter((file) => !PENDING.includes(file))
      .flatMap((file) => {
        const found = readFileSync(join(src, file), 'utf8').match(RAW);
        return found ? [`${file}: ${[...new Set(found)].join(' ')}`] : [];
      });
    expect(hits).toEqual([]);
  });
});
