import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { Impit } from 'impit';
import {
  closeDbClient,
  getCorrectedSlugUpdate,
  slugify,
  validateOpenDataUrl,
  validateOpenSgidTableName,
  validateUrl,
} from './utilities.mjs';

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
  it('finds a layer on a later organization search page even when its parent does not match the query', async (t) => {
    const serviceUrl = 'https://example.com/arcgis/rest/services/water/FeatureServer';
    const feature = { properties: { title: 'Water Infrastructure', url: serviceUrl } };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (request) => {
      const url = new URL(request.url);
      requests.push(url);
      if (url.hostname === 'layer-test.maps.arcgis.com') {
        return Response.json({ id: 'layer-test-org' });
      }
      if (url.hostname === 'example.com') {
        return Response.json({ layers: [{ name: 'Dam Inventory' }, { name: 'Other' }] });
      }
      if (url.searchParams.has('q')) {
        return Response.json({ features: [], links: [] });
      }
      if (!url.searchParams.has('startindex')) {
        return Response.json({
          features: [],
          links: [
            {
              rel: 'next',
              href: 'https://hub.arcgis.com/api/search/v1/collections/all/items?filter=orgid%3D%27layer-test-org%27&limit=100&startindex=101',
            },
          ],
        });
      }
      return Response.json({ features: [feature], links: [] });
    });

    const result = await validateOpenDataUrl('https://opendata.gis.utah.gov/datasets/layer-test::dam-inventory');

    assert.equal(result.valid, true);
    assert.equal(result.data.properties.title, 'Water Infrastructure');
    assert(requests.some((url) => url.searchParams.get('startindex') === '101'));
  });

  it('uses the custom slug instead of the item title', async (t) => {
    const feature = {
      properties: { title: 'Example Dataset', typeKeywords: ['slug|custom-test|renamed-dataset'] },
    };
    t.mock.method(globalThis, 'fetch', async (request) => {
      const url = new URL(request.url);
      if (url.hostname === 'custom-test.maps.arcgis.com') {
        return Response.json({ id: 'custom-test-org' });
      }
      return Response.json({ features: [feature], links: [] });
    });

    assert.equal(
      (await validateOpenDataUrl('https://opendata.gis.utah.gov/datasets/custom-test::renamed-dataset')).valid,
      true,
    );
    assert.equal(
      (await validateOpenDataUrl('https://opendata.gis.utah.gov/datasets/custom-test::example-dataset')).valid,
      false,
    );
  });

  it('reports an inaccessible service rather than claiming the dataset is missing', async (t) => {
    t.mock.method(globalThis, 'fetch', async (request) => {
      const url = new URL(request.url);
      if (url.hostname === 'error-test.maps.arcgis.com') {
        return Response.json({ id: 'error-test-org' });
      }
      if (url.hostname === 'example.com') {
        return Response.json({ error: { message: 'service unavailable' } });
      }
      return Response.json({
        features: [
          { properties: { title: 'Water', url: 'https://example.com/arcgis/rest/services/error/FeatureServer' } },
        ],
        links: [],
      });
    });

    const result = await validateOpenDataUrl('https://opendata.gis.utah.gov/datasets/error-test::missing-layer');

    assert.equal(result.valid, false);
    assert.match(result.message, /service unavailable/);
  });

  it('reports an incomplete organization search rather than claiming the dataset is missing', async (t) => {
    t.mock.method(globalThis, 'fetch', async (request) => {
      const url = new URL(request.url);
      if (url.hostname === 'incomplete-test.maps.arcgis.com') {
        return Response.json({ id: 'incomplete-test-org' });
      }
      return Response.json({ features: [], links: [], numberMatched: url.searchParams.has('q') ? 0 : 101 });
    });

    const result = await validateOpenDataUrl('https://opendata.gis.utah.gov/datasets/incomplete-test::missing-layer');

    assert.equal(result.valid, false);
    assert.match(result.message, /only 0 of 101 items/);
  });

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

describe('getCorrectedSlugUpdate', () => {
  it('preserves an existing correction when the API does not provide a custom slug', () => {
    assert.equal(getCorrectedSlugUpdate('Cattle Guards', []), undefined);
    assert.equal(getCorrectedSlugUpdate(undefined, ['slug|utah|custom']), undefined);
  });

  it('uses authoritative custom slugs and clears a correction when it matches the name', () => {
    assert.equal(getCorrectedSlugUpdate('Cattle Guards', ['slug|utah|cattle-guards-1']), 'cattle-guards-1');
    assert.equal(getCorrectedSlugUpdate('Cattle Guards', ['slug|utah|cattle-guards']), '');
  });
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
