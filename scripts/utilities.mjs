import * as changeCase from 'change-case';
import { GoogleAuth, auth } from 'google-auth-library';
import { GoogleSpreadsheet } from 'google-spreadsheet';
import { Impit } from 'impit';
import knex from 'knex';
import ky from 'ky';
import random from 'lodash.random';

const impit = new Impit({
  browser: 'chrome',
  ignoreTlsErrors: true,
});

export async function validateUrl(url) {
  try {
    new URL(url);
  } catch (error) {
    return {
      valid: false,
      message: `invalid url: ${error.message}`,
    };
  }

  let response;
  try {
    const options = {
      signal: AbortSignal.timeout(15000),
    };
    response = await impit.fetch(url, options);
    if (response.status === 403) {
      // Some sites reject the impersonated browser but allow a standard HTTP client.
      response = await fetch(url, options);
    }
  } catch (error) {
    return {
      valid: false,
      message: `failed request with error: ${error.message}`,
    };
  }

  if (!response.ok) {
    return {
      valid: false,
      message: `failed request with status: ${response.statusText} (${response.status})`,
    };
  }

  return {
    valid: true,
  };
}

let dbClient;
export async function validateOpenSgidTableName(table, schema) {
  if (!dbClient) {
    dbClient = knex({
      client: 'postgres',
      connection: {
        host: 'opensgid.ugrc.utah.gov',
        user: 'agrc',
        password: 'agrc',
        port: 5432,
        database: 'opensgid',
      },
    });
  }

  const errors = [];

  const tableResult = await dbClient.raw(`SELECT 1 FROM information_schema.tables WHERE table_name = '${table}'`);
  const tableFound = tableResult.rows.length === 1;
  if (!tableFound) {
    errors.push(`"${schema}.${table}" Open SGID table not found`);
  }

  const schemaResult = await dbClient.raw(`SELECT 1 FROM information_schema.schemata WHERE schema_name = '${schema}'`);
  const schemaFound = schemaResult.rows.length === 1;
  if (!schemaFound) {
    errors.push(`"${schema}.${table}" Open SGID schema not found`);
  }

  if (errors.length > 0) {
    return {
      valid: false,
      message: errors.join(','),
    };
  }

  return {
    valid: true,
  };
}

export async function closeDbClient() {
  if (dbClient) {
    try {
      await dbClient.destroy();
    } catch (e) {
      // ignore destroy errors in cleanup
    }
    dbClient = null;
  }
}

export async function validateOpenDataUrl(url) {
  const domainToOrg = {
    'data.wfrc.org': 'wfrc',
    'opendata.gis.utah.gov': 'utah',
    'data-uplan.opendata.arcgis.com': 'uplan',
    'dwr-data-utahdnr.hub.arcgis.com': 'utahDNR',
  };

  const match = /https:\/\/.*?\/datasets\/((?<org>.*)::)?(?<slug>.*?)(\/|$)/.exec(url);
  const slug = match.groups.slug;
  let org = match.groups.org;

  const domain = new URL(url).hostname;
  if (!Object.keys(domainToOrg).includes(domain)) {
    throw new Error(`Unknown domain: ${domain}`);
  }

  if (!org) {
    org = domainToOrg[domain];
  }

  // The Hub API no longer exposes dataset slugs, so search the org's items and
  // compare against the slugs that Hub derives from item titles or layer names.
  try {
    const orgId = await getOrgId(org);
    const response = await ky(hubSearchItemsUrl, {
      ...hubKyOptions,
      searchParams: {
        q: slug.replaceAll('-', ' '),
        filter: `orgid='${orgId}'`,
        limit: 100,
      },
    }).json();
    const matchesItem = (feature) =>
      (getCustomSlug(feature.properties.typeKeywords) ?? slugify(feature.properties.title)) === slug;
    const itemMatch = response.features.find(matchesItem);
    if (itemMatch) {
      return {
        valid: true,
        data: itemMatch,
        message: 'valid open data url',
      };
    }

    const serviceErrors = new Map();
    const findLayerMatch = async (features) => {
      const services = features.filter((feature) => getServiceUrlParts(feature.properties.url));
      for (let i = 0; i < services.length; i += 10) {
        const results = await Promise.all(
          services.slice(i, i + 10).map(async (feature) => {
            const { serviceUrl } = getServiceUrlParts(feature.properties.url);
            try {
              const layers = getServiceLayers(await getCachedServiceInfo(serviceUrl));
              serviceErrors.delete(serviceUrl);
              return layers.length > 1 && layers.some((layer) => slugify(layer.name) === slug) ? feature : undefined;
            } catch (error) {
              serviceErrors.set(serviceUrl, error.message);
            }
          }),
        );
        const match = results.find(Boolean);
        if (match) {
          return match;
        }
      }
    };

    const layerMatch = await findLayerMatch(response.features);
    if (layerMatch) {
      return { valid: true, data: layerMatch, message: 'valid open data url' };
    }

    const searchUrl = new URL(hubSearchItemsUrl);
    searchUrl.searchParams.set('filter', `orgid='${orgId}'`);
    searchUrl.searchParams.set('limit', '100');
    let pageUrl = searchUrl.href;
    const visitedPages = new Set();
    let itemsSeen = 0;

    while (pageUrl) {
      if (visitedPages.has(pageUrl)) {
        throw new Error(`Repeated Hub search page: ${pageUrl}`);
      }
      visitedPages.add(pageUrl);
      const page = await getHubSearchPage(pageUrl);
      itemsSeen += page.features.length;
      const match = page.features.find(matchesItem);
      if (match) {
        return { valid: true, data: match, message: 'valid open data url' };
      }

      const pageLayerMatch = await findLayerMatch(page.features);
      if (pageLayerMatch) {
        return { valid: true, data: pageLayerMatch, message: 'valid open data url' };
      }

      const next = page.links?.find((link) => link.rel === 'next')?.href;
      if (next) {
        const nextUrl = new URL(next, hubSearchItemsUrl);
        const searchEndpoint = new URL(hubSearchItemsUrl);
        if (nextUrl.origin !== searchEndpoint.origin || nextUrl.pathname !== searchEndpoint.pathname) {
          throw new Error(`Unexpected Hub search page URL: ${nextUrl.href}`);
        }
        pageUrl = nextUrl.href;
      } else {
        if (typeof page.numberMatched === 'number' && itemsSeen < page.numberMatched) {
          throw new Error(`Hub search returned only ${itemsSeen} of ${page.numberMatched} items`);
        }
        pageUrl = undefined;
      }
    }

    const serviceError = serviceErrors.values().next().value;
    return {
      valid: false,
      message: serviceError ? `service request error: ${serviceError}` : 'open data item not found',
    };
  } catch (error) {
    return { valid: false, message: `request error: ${error.message}` };
  }
}

const hubSearchItemsUrl = 'https://hub.arcgis.com/api/search/v1/collections/all/items';
const hubKyOptions = {
  retry: {
    limit: 3,
    retryOnTimeout: true,
  },
  timeout: 60000,
};

const hubSearchPageCache = new Map();
function getHubSearchPage(url) {
  if (!hubSearchPageCache.has(url)) {
    const promise = ky(url, hubKyOptions).json();
    promise.catch(() => hubSearchPageCache.delete(url));
    hubSearchPageCache.set(url, promise);
  }

  return hubSearchPageCache.get(url);
}

const serviceInfoCache = new Map();
function getCachedServiceInfo(url) {
  if (!serviceInfoCache.has(url)) {
    const promise = getServiceInfo(url);
    promise.catch(() => serviceInfoCache.delete(url));
    serviceInfoCache.set(url, promise);
  }

  return serviceInfoCache.get(url);
}

async function getArcGisJson(url, options = {}) {
  const response = await ky(url, {
    ...hubKyOptions,
    ...options,
    searchParams: { f: 'json', ...options.searchParams },
  }).json();

  // ArcGIS REST endpoints return errors with a 200 status code
  if (response.error) {
    throw new Error(`${response.error.message} (${url})`);
  }

  return response;
}

/**
 * Fetch an item from the Hub OGC Search API.
 * Throws if the item is not found (e.g. it is not public).
 */
export async function getHubItem(itemId, options = {}) {
  const response = await ky(`${hubSearchItemsUrl}/${itemId}`, { ...hubKyOptions, ...options }).json();

  return response.properties;
}

export async function getAgolItem(itemId) {
  return await getArcGisJson(`https://www.arcgis.com/sharing/rest/content/items/${itemId}`);
}

const orgUrlKeyCache = new Map();
/**
 * Get the url key of an AGOL organization (e.g. "utah"). This is the org prefix used in Hub slugs.
 */
export function getOrgUrlKey(orgId) {
  if (!orgUrlKeyCache.has(orgId)) {
    const promise = getArcGisJson(`https://www.arcgis.com/sharing/rest/portals/${orgId}`).then(
      (portal) => portal.urlKey,
    );
    promise.catch(() => orgUrlKeyCache.delete(orgId));
    orgUrlKeyCache.set(orgId, promise);
  }

  return orgUrlKeyCache.get(orgId);
}

const orgIdCache = new Map();
async function getOrgId(urlKey) {
  const key = urlKey.toLowerCase();
  if (!orgIdCache.has(key)) {
    const promise = getArcGisJson(`https://${urlKey}.maps.arcgis.com/sharing/rest/portals/self`).then(
      (portal) => portal.id,
    );
    promise.catch(() => orgIdCache.delete(key));
    orgIdCache.set(key, promise);
  }

  return orgIdCache.get(key);
}

/**
 * Hub stores custom slugs in item typeKeywords as "slug|<org>|<slug>"
 */
export function getCustomSlug(typeKeywords) {
  const keyword = typeKeywords?.find((typeKeyword) => typeKeyword.startsWith('slug|'));

  return keyword?.split('|').at(-1);
}

export function getCorrectedSlugUpdate(name, typeKeywords) {
  const customSlug = getCustomSlug(typeKeywords);
  if (!name || !customSlug) {
    return;
  }

  return customSlug === slugify(name) ? '' : customSlug;
}

/**
 * Parse a feature or map service url (optionally with a layer id).
 * Returns undefined for other types of urls.
 */
export function getServiceUrlParts(url) {
  const match = /^(?<host>.+?)\/rest\/services\/(?<serviceName>.+?)\/(?<type>FeatureServer|MapServer)(\/\d+)?\/?$/.exec(
    url ?? '',
  );

  if (!match) {
    return;
  }

  const { host, serviceName, type } = match.groups;

  return {
    host,
    serviceName,
    serviceUrl: `${host}/rest/services/${serviceName}/${type}`,
  };
}

export async function getServiceInfo(serviceUrl) {
  return await getArcGisJson(serviceUrl);
}

export function getServiceLayers(serviceInfo) {
  return [...(serviceInfo.layers ?? []), ...(serviceInfo.tables ?? [])];
}

export function slugify(name) {
  return changeCase.kebabCase(name.toLowerCase().replace(/'/g, ''));
}

export function getFieldName(name) {
  const fieldName = fieldNames[name];

  if (!fieldName) {
    throw new Error(`field name "${name}" not found`);
  }

  return fieldName;
}

export function recordError(errors, message, row) {
  errors.push({
    displayName: row.get(getFieldName('displayName')),
    id: row.get(getFieldName('id')),
    Error: message,
  });
}

export function toBoolean(value) {
  return value === 'TRUE';
}

let fieldNames = {};
export function setFieldNames(names) {
  fieldNames = names;
}

export function trimFields(row) {
  let changed = false;

  for (const field in fieldNames) {
    const cellValue = row.get(getFieldName(field));
    if (cellValue && cellValue.trim() !== cellValue) {
      console.log(
        `cell trim update ${field}: "${cellValue}" != "${cellValue.trim()}" in ${row.get(getFieldName('displayName'))}`,
      );
      row.set(getFieldName(field), cellValue.trim());
      changed = true;
    }
  }

  return changed;
}

export function normalizeValue(v) {
  return v === undefined || v === null ? '' : v.toString();
}

export const duplicateFieldConfig = {
  openSgidTableName: (row, getFieldName) => row.get(getFieldName('openSgidTableName')),
  itemId: (row, getFieldName) => {
    const item = row.get(getFieldName('itemId'));

    if (!item) {
      return '';
    }

    const layer = row.get(getFieldName('serverLayerId'));

    return layer !== undefined && layer !== '' ? `${item}_${layer}` : item;
  },
  id: (row, getFieldName) => row.get(getFieldName('id')),
  displayName: (row, getFieldName) => row.get(getFieldName('displayName')),
};

export function buildDuplicateIndex(rows, config = duplicateFieldConfig) {
  // Build a flat key map `field::value -> [rows]`, then create a reverse index
  // mapping each row -> [{field, value, count}]. This avoids a Map-of-Maps
  // when callers only need the reverse index.
  const keyMap = new Map();

  for (const field of Object.keys(config)) {
    const mapper = config[field];

    for (const row of rows) {
      if ((row.get(getFieldName('indexStatus')) ?? '').toLowerCase() !== 'live') {
        continue; // skip rows that are not live
      }

      const value = mapper ? mapper(row, getFieldName) : row.get(getFieldName(field));
      if (!value) {
        continue;
      }

      const key = `${field}::${value}`;
      const arr = keyMap.get(key) || [];

      arr.push(row);
      keyMap.set(key, arr);
    }
  }

  const reverseIndex = new Map();
  for (const [key, rowsArr] of keyMap.entries()) {
    if (rowsArr.length <= 1) {
      continue;
    }

    const splitAt = key.indexOf('::');
    const field = key.slice(0, splitAt);
    const value = key.slice(splitAt + 2);

    for (const r of rowsArr) {
      const list = reverseIndex.get(r) || [];
      list.push({ field, value, count: rowsArr.length });
      reverseIndex.set(r, list);
    }
  }

  return reverseIndex;
}

export async function getSheet(spreadsheetId = '11ASS7LnxgpnD0jN4utzklREgMf1pcvYjcXcIcESHweQ') {
  const scopes = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive'];
  let client;

  if (process.env.GITHUB_ACTIONS) {
    console.log('using ci credentials');
    client = auth.fromJSON(JSON.parse(process.env.GOOGLE_PRIVATE_KEY));
    client.scopes = scopes;
  } else {
    client = new GoogleAuth({
      scopes,
    });
  }

  console.log('loading spreadsheet');
  const spreadsheet = new GoogleSpreadsheet(spreadsheetId, client, {
    retryConfig: {
      limit: 7,
      methods: ['get', 'put', 'post', 'patch', 'head', 'delete', 'options', 'trace'],
      statusCodes: [429],
      shouldRetry: ({ error }) => (error.response?.status === 429 ? undefined : false),
      maxRetryAfter: 20000,
      delay: (retryCount) => Math.min(4 ** retryCount + random(1000, 8000), 20000),
    },
  });

  await spreadsheet.loadInfo();

  return spreadsheet.sheetsByTitle['SGID Index'];
}

export function isOurs(row) {
  const hostedBy = row.get(getFieldName('hostedBy')) ?? '';

  return hostedBy.toLowerCase() === 'ugrc';
}

export function isLive(row, includeDraft = false) {
  const indexStatus = (row.get(getFieldName('indexStatus')) ?? '').toLowerCase();

  if (includeDraft) {
    return indexStatus === 'live' || indexStatus === 'draft';
  }

  return indexStatus === 'live';
}

export function shouldBeInAgol(row) {
  const arcgisOnline = row.get(getFieldName('arcGisOnline')) ?? '';

  return arcgisOnline.toLowerCase() === 'true';
}
