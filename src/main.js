import { Actor, Dataset, KeyValueStore, log } from 'apify';

const HEADERS = (contactEmail) => ({
  'From': contactEmail || '',
  'User-Agent': `BioladenScraper/0.1 (+${contactEmail || 'no-email-provided'})`,
  'Accept-Language': 'de,en;q=0.8',
  'Accept': 'application/json, text/plain, */*',
  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
  'Referer': 'https://apify.com/'
});

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

async function fetchWithRetry(url, options = {}, { retries = 5, minDelayMs = 1000, maxDelayMs = 10000 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), options.timeoutMs ?? 30000);
      const res = await fetch(url, { ...options, signal: ctrl.signal });
      clearTimeout(timeout);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      return res;
    } catch (err) {
      attempt++;
      if (attempt > retries) throw err;
      const delay = Math.min(maxDelayMs, Math.round(minDelayMs * Math.pow(2, attempt - 1)));
      log.warning(`Request failed (attempt ${attempt}/${retries}): ${err.message}. Retrying in ${delay} ms...`);
      await sleep(delay);
    }
  }
}

async function geocodePostalCode(postalCode, country, contactEmail) {
  const store = await KeyValueStore.open('GEOCACHE');
  const key = `${postalCode}-${country}`;
  const cached = await store.getValue(key);
  if (cached) return cached;

  const q = encodeURIComponent(`${postalCode} ${country}`);
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${q}&limit=1&addressdetails=1&email=${encodeURIComponent(contactEmail || '')}`;
  const res = await fetchWithRetry(url, { headers: HEADERS(contactEmail) }, { retries: 5, minDelayMs: 1500, maxDelayMs: 12000 });
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) throw new Error(`Geocoding failed for ${postalCode} ${country}`);
  const { lat, lon, address = {} } = data[0];
  const out = { lat: parseFloat(lat), lon: parseFloat(lon), address };
  await store.setValue(key, out, { expireSecs: 60 * 60 * 24 * 14 });
  return out;
}

function normalizeStr(s) { return (s || '').trim().toLowerCase(); }

class Deduper {
  constructor(field = 'detailUrl') { this.field = field; this.seen = new Set(); }
  keep(item) {
    const key = normalizeStr(item?.[this.field]);
    if (!key) return true;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}

function mapOsmElement(el, defaultCountry) {
  const tags = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const website = tags.website || tags['contact:website'] || null;
  const phone = tags.phone || tags['contact:phone'] || null;
  const email = tags.email || tags['contact:email'] || null;
  const openingHours = tags.opening_hours || null;
  const street = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ').trim() || null;
  const zip = tags['addr:postcode'] || null;
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || null;
  const detailUrl = website || `https://www.openstreetmap.org/${el.type}/${el.id}`;

  return {
    name: tags.name || null,
    street, zip, city,
    country: tags['addr:country'] || defaultCountry || null,
    lat: lat != null ? Number(lat) : null,
    lng: lon != null ? Number(lon) : null,
    phone, email, website, openingHours,
    detailUrl,
    source: 'OSM Overpass',
    scrapedAt: new Date().toISOString(),
  };
}

async function queryOverpass(lat, lon, radiusKm, contactEmail) {
  const radiusM = Math.max(1, Math.round(radiusKm * 1000));
  const q = `
    [out:json][timeout:60];
    (
      node["shop"="supermarket"]["organic"](around:${radiusM},${lat},${lon});
      node["shop"="health_food"](around:${radiusM},${lat},${lon});
      node["shop"="convenience"]["organic"](around:${radiusM},${lat},${lon});
      node["brand"~"Alnatura|Denns|Denn's|Bio Company|basic bio|bioladen",i](around:${radiusM},${lat},${lon});
      way["shop"="supermarket"]["organic"](around:${radiusM},${lat},${lon});
      way["shop"="health_food"](around:${radiusM},${lat},${lon});
      way["shop"="convenience"]["organic"](around:${radiusM},${lat},${lon});
      way["brand"~"Alnatura|Denns|Denn's|Bio Company|basic bio|bioladen",i](around:${radiusM},${lat},${lon});
      relation["shop"="supermarket"]["organic"](around:${radiusM},${lat},${lon});
      relation["shop"="health_food"](around:${radiusM},${lat},${lon});
      relation["shop"="convenience"]["organic"](around:${radiusM},${lat},${lon});
      relation["brand"~"Alnatura|Denns|Denn's|Bio Company|basic bio|bioladen",i](around:${radiusM},${lat},${lon});
    );
    out center tags;
  `.trim();
  const body = `data=${encodeURIComponent(q)}`;
  const res = await fetchWithRetry('https://overpass-api.de/api/interpreter',
    { method: 'POST', headers: HEADERS(contactEmail), body },
    { retries: 6, minDelayMs: 1500, maxDelayMs: 20000 });
  const json = await res.json();
  return Array.isArray(json.elements) ? json.elements : [];
}

async function runForPostalCode(postalCode, { radiusKm, country, contactEmail, deduper }) {
  log.info(`PLZ ${postalCode}: Geocoding...`);
  const geo = await geocodePostalCode(postalCode, country, contactEmail);
  log.info(`PLZ ${postalCode}: lat=${geo.lat}, lon=${geo.lon} — Overpass-Query (${radiusKm} km)...`);
  const elements = await queryOverpass(geo.lat, geo.lon, radiusKm, contactEmail);
  log.info(`PLZ ${postalCode}: Overpass returned ${elements.length} elements`);

  let kept = 0, dropped = 0;
  for (const el of elements) {
    const item = mapOsmElement(el, country);
    if (deduper.keep(item)) { await Dataset.pushData(item); kept++; }
    else { dropped++; }
  }
  log.info(`PLZ ${postalCode}: saved=${kept}, dedup_dropped=${dropped}`);
  return { saved: kept, dropped };
}

await Actor.main(async () => {
  const input = await Actor.getInput() || {};
  const { postalCodes = ['20095'], radiusKm = 25, country = 'DE',
          deduplicateBy = 'detailUrl', maxConcurrency = 1, contactEmail = process.env.CONTACT_EMAIL || '' } = input;

  log.setLevel(log.LEVELS.INFO);
  log.info('Bioladen-Scraper – stabile Version starting...');
  if (!contactEmail) { throw new Error('contactEmail ist erforderlich (Nominatim Policy). Bitte im Input setzen oder CONTACT_EMAIL als Umgebungsvariable konfigurieren.'); }
  log.info(`Config: radiusKm=${radiusKm}, country=${country}, maxConcurrency=${maxConcurrency}, dedup=${deduplicateBy}`);

  const deduper = new Deduper(deduplicateBy);

  let totalSaved = 0, totalDropped = 0;
  for (const pc of postalCodes) {
    try {
      const { saved, dropped } = await runForPostalCode(String(pc), { radiusKm, country, contactEmail, deduper });
      totalSaved += saved; totalDropped += dropped;
      await sleep(2000);
    } catch (err) {
      log.exception(err, `PLZ ${pc}: failed`);
      await sleep(2000);
    }
  }
  log.info(`All done. Total saved=${totalSaved}, total dedup_dropped=${totalDropped}`);
});
