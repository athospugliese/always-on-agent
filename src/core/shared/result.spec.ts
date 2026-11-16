import { describe, expect, it } from 'vitest';
import { collectResults, err, mapResult, ok } from './result';

describe('result', () => {
  it('maps only ok values', () => {
    expect(mapResult(ok(2), (value) => value * 3)).toEqual(ok(6));
    expect(mapResult(err('boom'), (value: number) => value * 3)).toEqual(err('boom'));
  });

  it('collects values or returns the first error', () => {
    expect(collectResults([ok(1), ok(2)])).toEqual(ok([1, 2]));
    expect(collectResults([ok(1), err('a'), err('b')])).toEqual(err('a'));
  });
});
