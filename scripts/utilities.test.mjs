import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { Impit } from 'impit';
import { closeDbClient, slugify, validateOpenDataUrl, validateOpenSgidTableName, validateUrl } from './utilities.mjs';

describe('validateUrl', () => {
  describe('blocked automated requests', () => {
    it('validates with the standard client when browser impersonation is forbidden', async (t) => {
      t.mock.method(Impit.prototype, 'fetch', async () => new Response(null, { status: 403, statusText: 'Forbidden' }));
      const standardFetch = t.mock.method(globalThis, 'fetch', async () => new Response('page'));

      const result = await validateUrl('https://example.com/page/');

      assert.deepEqual(result, { valid: true });
      assert.equal(standardFetch.mock.calls.length, 1);
      assert.equal(standardFetch.mock.calls[0].arguments[0], 'https://example.com/page/');
    });

    for (const [status, statusText] of [
      [403, 'Forbidden'],
      [404, 'Not Found'],
    ]) {
      it(`still rejects a ${status} from the standard client`, async (t) => {
        t.mock.method(
          Impit.prototype,
          'fetch',
          async () => new Response(null, { status: 403, statusText: 'Forbidden' }),
        );
        const standardFetch = t.mock.method(
          globalThis,
          'fetch',
          async () => new Response(null, { status, statusText }),
        );

        const result = await validateUrl('https://example.com/page/');

        assert.deepEqual(result, {
          valid: false,
          message: `failed request with status: ${statusText} (${status})`,
        });
        assert.equal(standardFetch.mock.calls.length, 1);
      });
    }

    it('reports a failed standard request instead of accepting the original 403', async (t) => {
      t.mock.method(Impit.prototype, 'fetch', async () => new Response(null, { status: 403, statusText: 'Forbidden' }));
      t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('request timed out');
      });

      const result = await validateUrl('https://example.com/page/');

      assert.deepEqual(result, {
        valid: false,
        message: 'failed request with error: request timed out',
      });
    });

    it('does not retry a missing page with another client', async (t) => {
      t.mock.method(Impit.prototype, 'fetch', async () => new Response(null, { status: 404, statusText: 'Not Found' }));
      const standardFetch = t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('unexpected standard request');
      });

      const result = await validateUrl('https://example.com/missing/');

      assert.equal(result.valid, false);
      assert.match(result.message, /404/);
      assert.equal(standardFetch.mock.calls.length, 0);
    });
  });

  it('handles a valid url', async () => {
    const result = await validateUrl('https://www.google.com');
    assert(result.valid);
  });

  it('follows redirects', async () => {
    const result = await validateUrl('https://google.com');
    assert(result.valid);
  });

  it('handles a Cloudflare-protected url', async () => {
    const result = await validateUrl('https://utahavalanchecenter.org/');
    assert(result.valid);
  });

  it('handles a 404 url', async () => {
    const result = await validateUrl('https://www.google.com/404');
    assert(!result.valid);
    assert.match(result.message, /404/);
  });

  it('handles a bad url', async () => {
    const result = await validateUrl('notAUrl');
    assert(!result.valid);
    assert.match(result.message, /invalid url/);
  });

  it('handles a timed out request', async () => {
    const result = await validateUrl('https://abadurl.hello');
    assert(!result.valid);
    assert.match(result.message, /failed request/);
  });
});

after(async () => {
  // ensure DB client is destroyed so the test process can exit cleanly
  await closeDbClient();
});

describe('validateOpenSgidTableName', () => {
  it('handles a valid table', async () => {
    const result = await validateOpenSgidTableName('county_boundaries', 'boundaries');
    assert(result.valid);
  });

  it('handles an invalid table', async () => {
    const result = await validateOpenSgidTableName('bad_table', 'boundaries');
    assert(!result.valid);
    assert.match(result.message, /table/);
  });

  it('handles an invalid schema', async () => {
    const result = await validateOpenSgidTableName('county_boundaries', 'schema');
    assert(!result.valid);
    assert.match(result.message, /schema/);
  });
});

describe('validateOpenDataUrl', () => {
  const tests = [
    ['https://opendata.gis.utah.gov/datasets/utah::utah-blm-monuments-and-ncas', true],
    ['https://data.wfrc.org/datasets/access-to-opportunities-work-related-taz-based/about', false],
    ['https://opendata.gis.utah.gov/datasets/utahDNR::utah-geochronology', true],
    ['https://data-uplan.opendata.arcgis.com/datasets/functional-class-alrs', false],
    ['https://opendata.gis.utah.gov/datasets/utahDNR::dam-inventory/about', true],
    ['https://opendata.gis.utah.gov/datasets/utahDNR::utah-dam-inventory', false],
  ];

  for (const test of tests) {
    it(`should return ${test[1]} for ${test[0]}`, async () => {
      const result = await validateOpenDataUrl(test[0]);
      assert.equal(result.valid, test[1]);
    });
  }
});

describe('slugify', () => {
  const tests = [
    ['Utah H3 Hexes Level 5', 'utah-h3-hexes-level-5'],
    ["Name with an apostrophe hell'o", 'name-with-an-apostrophe-hello'],
  ];

  for (const [input, expected] of tests) {
    it(`slugifies ${input} to ${expected}`, () => {
      assert.equal(slugify(input), expected);
    });
  }
});
