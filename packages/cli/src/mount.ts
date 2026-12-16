// Node host for `@ path` mounts; the resolver itself lives in @scope/core.
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { expandMounts as expandWith, type Expanded, type MountHost } from '@scope/core';

export { sourceOf, type Expanded, type MountProblem, type MountedLine as SrcLine } from '@scope/core';

export const nodeMountHost: MountHost = {
  read(file) {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  },
  resolve: (from, ref) => resolve(dirname(from), ref),
  name: (f) => relative(process.cwd(), f) || f,
};

/** Read `file` and inline all of its mounts, recursively. Never throws for mount problems. */
export function expandMounts(file: string): Expanded {
  return expandWith(resolve(file), nodeMountHost);
}
