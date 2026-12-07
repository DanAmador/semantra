import { describe, expect, it } from 'vitest';

import { withApiPrefix } from './server';

describe('withApiPrefix', () => {
  it('appends /api/v1 to a base url without prefix', () => {
    expect(withApiPrefix('https://api.drevolan.com')).toBe('https://api.drevolan.com/api/v1');
    expect(withApiPrefix('http://localhost:4000')).toBe('http://localhost:4000/api/v1');
  });

  it('keeps existing /api/v1 prefix without duplicating', () => {
    expect(withApiPrefix('https://api.drevolan.com/api/v1')).toBe('https://api.drevolan.com/api/v1');
    expect(withApiPrefix('https://api.drevolan.com/api/v1/')).toBe('https://api.drevolan.com/api/v1');
  });

  it('prepends https:// to bare hostnames from Render fromService (host property)', () => {
    expect(withApiPrefix('semantic-graph-api.onrender.com')).toBe(
      'https://semantic-graph-api.onrender.com/api/v1'
    );
    expect(withApiPrefix('semantic-graph-api.onrender.com/api/v1')).toBe(
      'https://semantic-graph-api.onrender.com/api/v1'
    );
  });

  it('preserves root-relative paths like /api/v1', () => {
    expect(withApiPrefix('/api/v1')).toBe('/api/v1');
  });
});
