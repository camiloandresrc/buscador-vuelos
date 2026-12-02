// Buscador de vuelos baratos a 4 meses — servidor sin dependencias (Node 18+)
// Fuente de precios: Aviasales Data API (Travelpayouts). Precios reales encontrados
// por usuarios de Aviasales en los últimos días, de todas las aerolíneas que vende Aviasales.
"use strict";
process.env.TZ = process.env.TZ || "America/Bogota"; // fechas en hora de Colombia
const localISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const http = require("http");
const fs = require("fs");
const path = require("path");

// Carga simple de .env
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch (_) {}

const TOKEN = process.env.TRAVELPAYOUTS_TOKEN || "";
const MARKER = process.env.TRAVELPAYOUTS_MARKER || "";
const TP = process.env.TP_BASE || "https://api.travelpayouts.com";
const PORT = Number(process.env.PORT || 3000);
const CACHE_MIN = Number(process.env.CACHE_MINUTES || 30);

const IGNAV_KEY = process.env.IGNAV_API_KEY || "";
const IGNAV = process.env.IGNAV_BASE || "https://ignav.com";
const IGNAV_MARKET = process.env.IGNAV_MARKET || "CO";
const SCAN_CONCURRENCY = Number(process.env.SCAN_CONCURRENCY || 6);

const cache = new Map();
const inflight = new Map();
let airlineNames = null;
const KNOWN = { AV: "Avianca", LA: "LATAM", P5: "Wingo", JA: "JetSMART", VE: "Clic", "9R": "SATENA", CM: "Copa Airlines", "4C": "LATAM Colombia",
  AA: "American Airlines", UA: "United", DL: "Delta", NK: "Spirit", B6: "JetBlue", AM: "Aeroméxico", IB: "Iberia", UX: "Air Europa",
  AF: "Air France", KL: "KLM", LH: "Lufthansa", TP: "TAP Air Portugal", TK: "Turkish Airlines", H2: "SKY Airline", "2Z": "Ultra Air" };

// ---------- Google Flights: precio más bajo por día (SerpApi, motor google_flights_calendar) ----------
const SERPAPI_KEY = process.env.SERPAPI_KEY || "";
const SERPAPI = process.env.SERPAPI_BASE || "https://serpapi.com";

async function googleCalendar({ origin, destination, from, to, currency, direct }) {
  const key = `g|${origin}|${destination}|${from}|${to}|${currency}|${direct}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 6 * 60 * 60e3) return { ...hit.v, cached: true };
  // Un tramo por mes calendario para no pedir rangos demasiado largos
  const chunks = [];
  let a = new Date(from + "T12:00:00");
  const end = new Date(to + "T12:00:00");
  while (a <= end) {
    const b = new Date(a.getFullYear(), a.getMonth() + 1, 0, 12);
    chunks.push([localISO(a), localISO(b < end ? b : end)]);
    a = new Date(a.getFullYear(), a.getMonth() + 1, 1, 12);
  }
  const results = [], errors = [];
  await Promise.all(chunks.map(async ([s, e]) => {
    const q = new URLSearchParams({
      engine: "google_flights_calendar", api_key: SERPAPI_KEY, departure_id: origin, arrival_id: destination,
      type: "2", date_range_start: s, date_range_end: e, currency: currency.toUpperCase(), gl: "co", hl: "es",
      ...(direct ? { stops: "1" } : {}),
    });
    try {
      const r = await fetch(`${SERPAPI}/search.json?${q}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) { const err = new Error(j.error || `SerpApi ${r.status}`); err.status = r.status; throw err; }
      for (const p of j.prices || []) if (p.outbound_date && p.price > 0) results.push({ date: p.outbound_date, price: Math.round(p.price) });
    } catch (err) { errors.push(err); }
  }));
  if (!results.length && errors.length) throw errors[0];
  results.sort((x, y) => x.date.localeCompare(y.date));
  const v = { source: "Google Flights (SerpApi)", fetched_at: new Date().toISOString(), currency: currency.toUpperCase(), partial: errors.length > 0, results };
  cache.set(key, { t: Date.now(), v });
  return v;
}

// ---------- Tiempo real: Ignav (tarifas en vivo de aerolíneas y agencias) ----------
async function ignav(pathname, body) {
  const r = await fetch(`${IGNAV}${pathname}`, {
    method: "POST",
    headers: { "X-Api-Key": IGNAV_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error?.message || `Ignav ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return j;
}

function normItin(it) {
  const o = it.outbound || {}, segs = o.segments || [], s0 = segs[0] || {}, sl = segs[segs.length - 1] || {};
  return {
    price: Math.round(Number(it.price?.amount)),
    currency: it.price?.currency || "",
    carrier: o.carrier || s0.operating_carrier_name || s0.marketing_carrier_code || "",
    flights: segs.map(s => `${s.marketing_carrier_code || ""}${s.flight_number || ""}`).filter(Boolean).join(" + "),
    dep: (s0.departure_time_local || "").slice(11, 16),
    arr: (sl.arrival_time_local || "").slice(11, 16),
    via: segs.slice(0, -1).map(s => s.arrival_airport).join(", "),
    stops: Math.max(0, segs.length - 1),
    duration: o.duration_minutes || null,
    id: it.ignav_id,
  };
}

async function liveDay({ origin, destination, date, direct }) {
  const key = `live|${origin}|${destination}|${date}|${direct}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 60 * 60e3) return hit.v;
  let j;
  try {
    j = await ignav("/api/fares/one-way", {
      origin, destination, departure_date: date, market: IGNAV_MARKET, ...(direct ? { max_stops: 0 } : {}),
    });
  } catch (e) {
    if (e.status === 404 || e.status === 424) j = { itineraries: [] }; // sin tarifas para esa fecha
    else throw e;
  }
  const v = {
    date, observed_at: j.observed_at || new Date().toISOString(),
    itineraries: (j.itineraries || []).map(normItin).filter(x => x.price > 0).sort((a, b) => a.price - b.price),
  };
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function liveScan({ origin, destination, days, direct }) {
  const key = `scan|${origin}|${destination}|${days}|${direct}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 6 * 60 * 60e3) return { ...hit.v, cached: true };
  const dates = [];
  const d = new Date();
  for (let i = 0; i < days; i++) { dates.push(localISO(d)); d.setDate(d.getDate() + 1); }
  const out = [], errors = [];
  let next = 0;
  async function worker() {
    while (next < dates.length) {
      const date = dates[next++];
      try {
        const r = await liveDay({ origin, destination, date, direct });
        const b = r.itineraries[0];
        if (b) out.push({ date, price: b.price, currency: b.currency, carrier: b.carrier, stops: b.stops, dep: b.dep, flights: b.flights, options: r.itineraries.length });
      } catch (e) {
        errors.push(e);
        if (e.status === 401 || e.status === 402 || e.status === 403) { next = dates.length; }
      }
    }
  }
  await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, worker));
  if (!out.length && errors.length) throw errors[0];
  out.sort((a, b) => a.date.localeCompare(b.date));
  const v = { source: "Ignav (tarifas en vivo)", fetched_at: new Date().toISOString(), days: dates.length, failed: errors.length, results: out };
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function getJSON(url) {
  const r = await fetch(url, { headers: { "X-Access-Token": TOKEN, "Accept-Encoding": "gzip" } });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    const e = new Error(`API ${r.status}: ${body.slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

async function loadAirlines() {
  if (airlineNames) return airlineNames;
  try {
    const list = await getJSON(`${TP}/data/es/airlines.json`);
    airlineNames = Object.fromEntries(list.filter(a => a.code).map(a => [a.code, a.name_translations?.es || a.name || a.code]));
  } catch (_) {
    airlineNames = {};
  }
  return airlineNames;
}

function nextMonths(n) {
  const out = [], d = new Date();
  d.setDate(1);
  for (let i = 0; i < n; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

async function monthPrices({ origin, destination, month, currency, direct }) {
  const q = new URLSearchParams({
    origin, destination, departure_at: month, one_way: "true", direct: String(direct),
    sorting: "price", unique: "false", limit: "1000", page: "1", currency, market: "co",
  });
  const j = await getJSON(`${TP}/aviasales/v3/prices_for_dates?${q}`);
  if (j.success === false) throw new Error(j.error || "Respuesta no válida de la API");
  return j.data || [];
}

async function search(params) {
  const key = JSON.stringify(params);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_MIN * 60e3) return hit.v;

  const [names, ...months] = await Promise.all([
    loadAirlines(),
    ...nextMonths(params.months).map(month => monthPrices({ ...params, month }).catch(e => ({ error: e }))),
  ]);
  const failed = months.filter(m => m.error);
  if (failed.length === months.length) throw failed[0].error;

  const today = localISO();
  const flights = months.flatMap(m => (m.error ? [] : m))
    .map(f => ({
      date: String(f.departure_at).slice(0, 10),
      time: String(f.departure_at).slice(11, 16),
      price: f.price,
      airline: f.airline,
      airline_name: KNOWN[f.airline] || names[f.airline] || f.airline,
      flight_number: f.flight_number ? `${f.airline}${f.flight_number}` : "",
      transfers: f.transfers ?? 0,
      duration: f.duration_to || f.duration || null,
      origin: f.origin_airport || f.origin,
      destination: f.destination_airport || f.destination,
      link: f.link ? `https://www.aviasales.com${f.link}${MARKER ? `&marker=${MARKER}` : ""}` : null,
    }))
    .filter(f => f.date >= today)
    .sort((a, b) => a.price - b.price);

  const v = {
    source: "Aviasales Data API (Travelpayouts)",
    fetched_at: new Date().toISOString(),
    currency: params.currency.toUpperCase(),
    months: nextMonths(params.months),
    partial: failed.length > 0,
    flights,
  };
  cache.set(key, { t: Date.now(), v });
  return v;
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/search") {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
    if (!TOKEN) return send(500, { error: "Falta TRAVELPAYOUTS_TOKEN en el archivo .env" });
    const origin = (url.searchParams.get("origin") || "").toUpperCase();
    const destination = (url.searchParams.get("destination") || "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination)
      return send(400, { error: "Origen y destino deben ser códigos IATA distintos (ej. BOG, CTG)" });
    const currency = (url.searchParams.get("currency") || "cop").toLowerCase();
    if (!/^[a-z]{3}$/.test(currency)) return send(400, { error: "Moneda no válida" });
    const months = Math.min(12, Math.max(1, Number(url.searchParams.get("months") || 5)));
    const direct = url.searchParams.get("direct") === "true";
    try {
      send(200, await search({ origin, destination, currency, months, direct }));
    } catch (e) {
      console.error(e);
      send(e.status === 401 ? 401 : 502, { error: e.status === 401 ? "Token de Travelpayouts no válido" : "No se pudo consultar la API de vuelos: " + e.message });
    }
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
    if (url.pathname === "/api/config") return send(200, { cache: !!TOKEN, live: !!IGNAV_KEY, google: !!SERPAPI_KEY, market: IGNAV_MARKET });
    if (url.pathname === "/api/google") {
      if (!SERPAPI_KEY) return send(501, { error: "Falta SERPAPI_KEY: Google Flights no está activado" });
      const o = (url.searchParams.get("origin") || "").toUpperCase(), d = (url.searchParams.get("destination") || "").toUpperCase();
      const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
      const currency = (url.searchParams.get("currency") || "cop").toLowerCase();
      if (!/^[A-Z]{3}$/.test(o) || !/^[A-Z]{3}$/.test(d) || o === d) return send(400, { error: "Origen y destino deben ser códigos IATA distintos" });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return send(400, { error: "Rango de fechas no válido" });
      if ((new Date(to) - new Date(from)) / 864e5 > 190) return send(400, { error: "Rango demasiado largo" });
      if (!/^[a-z]{3}$/.test(currency)) return send(400, { error: "Moneda no válida" });
      try {
        return send(200, await googleCalendar({ origin: o, destination: d, from, to, currency, direct: url.searchParams.get("direct") === "true" }));
      } catch (e) {
        console.error(e);
        return send(e.status === 401 ? 401 : 502, { error: e.status === 401 ? "Clave de SerpApi no válida" : "No se pudo consultar Google Flights: " + e.message });
      }
    }
    if (!IGNAV_KEY) return send(501, { error: "Falta IGNAV_API_KEY: los precios en tiempo real no están activados" });
    const origin = (url.searchParams.get("origin") || "").toUpperCase();
    const destination = (url.searchParams.get("destination") || "").toUpperCase();
    const direct = url.searchParams.get("direct") === "true";
    const errMsg = e => e.status === 401 || e.status === 403 ? "Clave de Ignav no válida" : e.status === 402 ? "Se agotó el saldo de Ignav" : e.status === 429 ? "Demasiadas consultas a Ignav, espera un momento" : "Error de la API en tiempo real: " + e.message;
    try {
      if (url.pathname === "/api/book") {
        const id = url.searchParams.get("id") || "";
        if (!/^[A-Za-z0-9_-]{3,100}$/.test(id)) return send(400, { error: "Identificador no válido" });
        const j = await ignav("/api/fares/booking-links", { ignav_id: id });
        const links = (j.booking_options || []).flatMap(o => o.links || (o.url ? [o] : []))
          .filter(l => /^https:\/\//.test(l.url || "")).map(l => ({ provider: l.provider_name || "", url: l.url, price: l.price?.amount ?? l.price ?? null }));
        return send(200, { links });
      }
      if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination)
        return send(400, { error: "Origen y destino deben ser códigos IATA de aeropuerto distintos (ej. BOG, CLO)" });
      if (url.pathname === "/api/live") {
        const date = url.searchParams.get("date") || "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(400, { error: "Fecha no válida" });
        return send(200, await liveDay({ origin, destination, date, direct }));
      }
      if (url.pathname === "/api/live-scan") {
        const days = Math.min(186, Math.max(1, Number(url.searchParams.get("days") || 122)));
        const k = `${origin}|${destination}|${days}|${direct}`;
        if (!inflight.has(k)) inflight.set(k, liveScan({ origin, destination, days, direct }).finally(() => inflight.delete(k)));
        return send(200, await inflight.get(k));
      }
      return send(404, { error: "Ruta no encontrada" });
    } catch (e) {
      console.error(e);
      return send(e.status && e.status < 500 ? e.status : 502, { error: errMsg(e) });
    }
  }
  // Archivos estáticos
  const file = path.join(__dirname, "public", url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[\/\\])+/, ""));
  if (!file.startsWith(path.join(__dirname, "public"))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("No encontrado"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`Buscador de vuelos en http://localhost:${PORT}${TOKEN ? "" : "  (⚠ falta TRAVELPAYOUTS_TOKEN)"}${IGNAV_KEY ? "  · tiempo real activo" : ""}${SERPAPI_KEY ? "  · Google Flights activo" : ""}`));
