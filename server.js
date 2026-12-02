// Buscador de vuelos baratos a 6 meses — servidor sin dependencias (Node 18+)
// Fuente de precios: Aviasales Data API (Travelpayouts). Precios reales encontrados
// por usuarios de Aviasales en los últimos días, de todas las aerolíneas que vende Aviasales.
"use strict";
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

const cache = new Map();
let airlineNames = null;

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

  const today = new Date().toISOString().slice(0, 10);
  const flights = months.flatMap(m => (m.error ? [] : m))
    .map(f => ({
      date: String(f.departure_at).slice(0, 10),
      time: String(f.departure_at).slice(11, 16),
      price: f.price,
      airline: f.airline,
      airline_name: names[f.airline] || f.airline,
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
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(obj)); };
    if (!TOKEN) return send(500, { error: "Falta TRAVELPAYOUTS_TOKEN en el archivo .env" });
    const origin = (url.searchParams.get("origin") || "").toUpperCase();
    const destination = (url.searchParams.get("destination") || "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination)
      return send(400, { error: "Origen y destino deben ser códigos IATA distintos (ej. BOG, CTG)" });
    const currency = (url.searchParams.get("currency") || "cop").toLowerCase();
    if (!/^[a-z]{3}$/.test(currency)) return send(400, { error: "Moneda no válida" });
    const months = Math.min(12, Math.max(1, Number(url.searchParams.get("months") || 6)));
    const direct = url.searchParams.get("direct") === "true";
    try {
      send(200, await search({ origin, destination, currency, months, direct }));
    } catch (e) {
      console.error(e);
      send(e.status === 401 ? 401 : 502, { error: e.status === 401 ? "Token de Travelpayouts no válido" : "No se pudo consultar la API de vuelos: " + e.message });
    }
    return;
  }
  // Archivos estáticos
  const file = path.join(__dirname, "public", url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[\/\\])+/, ""));
  if (!file.startsWith(path.join(__dirname, "public"))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("No encontrado"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`Buscador de vuelos en http://localhost:${PORT}${TOKEN ? "" : "  (⚠ falta TRAVELPAYOUTS_TOKEN)"}`));
