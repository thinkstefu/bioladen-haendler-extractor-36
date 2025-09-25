# Bioladen-Scraper – stabile Version (OSM/Overpass)

Dieser Actor sucht Bioläden / Bio-Supermärkte rund um PLZ-Zentren via **OpenStreetMap Overpass API**.
Er speichert ein sauberes, deterministisches Schema und **dedupliziert nach `detailUrl`**.

**Default-Run (Sanity):** PLZ `20095`, Radius `25 km` (Standardeinstellung).

## Features
- **Radius-Suche** pro PLZ (Default: 25 km)
- **Dedup nach `detailUrl`**
- **Stabilität:** Retries mit Exponential Backoff, Timeouts, Concurrency steuerbar (Default 1)
- **Deterministisches Output-Schema:**  
  `name, street, zip, city, country, lat, lng, phone, email, website, openingHours, detailUrl, source, scrapedAt`
- **Quelle:** OSM Overpass (Nodes/Ways/Relations mit `organic=*`, `shop=health_food` oder bekannter Bio-Brand)

## Apify Console – Quickstart
1. ZIP hochladen als neuen Actor.
2. Input setzen (z. B. Sanity unten).
3. **Memory:** 1024 MB (voreingestellt), **MaxConcurrency:** 1 (Input).
4. Run starten, Dataset exportieren (CSV/Excel).

## Beispiel-Input (Sanity 20095 / 25 km)
```json
{
  "postalCodes": ["20095"],
  "radiusKm": 25,
  "country": "DE",
  "deduplicateBy": "detailUrl",
  "maxConcurrency": 1,
  "contactEmail": "your-email@example.com"
}
```
