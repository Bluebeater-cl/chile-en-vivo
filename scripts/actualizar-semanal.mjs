// Robot semanal (gratis): eventos de la semana por región (API Discovery de Ticketmaster)
// y locales de comida para probar en cada capital (OpenStreetMap vía Overpass).
// Corre si pasaron más de 6 días desde la última vez, o con FORZAR=1.
import { leerDatos, guardarDatos, hoySantiago, getJSON, paso, REGIONES, regionPorPunto } from "./comun.mjs";

const d = await leerDatos();
const ultima = d.semanal_actualizado ? Date.parse(d.semanal_actualizado) : 0;
if (!process.env.FORZAR && Date.now() - ultima < 6 * 86400000) {
  console.log("Semanal: aún no toca (corre una vez por semana).");
  process.exit(0);
}

const UA = "chile-en-vivo/1.0 (overlay de stream; https://github.com/Bluebeater-cl/chile-en-vivo)";
const corto = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let exitos = 0;
d.regiones ||= {};

// ---------- Eventos: Ticketmaster Discovery API (clave gratis en developer.ticketmaster.com) ----------
await paso("Eventos (Ticketmaster)", async () => {
  const key = process.env.TICKETMASTER_KEY;
  if (!key) throw new Error("falta TICKETMASTER_KEY");
  const desde = hoySantiago(), hasta = hoySantiago(7);
  const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
  url.search = new URLSearchParams({
    apikey: key, countryCode: "CL", size: "200", sort: "date,asc", locale: "*",
    startDateTime: `${desde}T00:00:00Z`, endDateTime: `${hasta}T23:59:59Z`,
  });
  const j = await getJSON(url);
  const lista = (j._embedded && j._embedded.events) || [];
  const porRegion = {};
  for (const ev of lista) {
    const fecha = ev.dates && ev.dates.start && ev.dates.start.localDate;
    const v = ev._embedded && ev._embedded.venues && ev._embedded.venues[0];
    if (!fecha || !v || fecha < desde || fecha > hasta) continue;
    const loc = v.location || {};
    const reg = regionPorPunto(parseFloat(loc.latitude), parseFloat(loc.longitude));
    if (!reg) continue;
    const arr = (porRegion[reg.codigo] ||= []);
    const nombre = corto(ev.name, 60);
    if (arr.some((e) => e.nombre === nombre)) continue; // misma obra en varias funciones
    arr.push({ nombre, fecha, lugar: corto(v.name, 40) });
  }
  for (const r of REGIONES) (d.regiones[r.codigo] ||= {}).eventos = (porRegion[r.codigo] || []).slice(0, 3);
  console.log(`  ${lista.length} eventos, ${Object.keys(porRegion).length} regiones con eventos`);
  exitos++;
});

// ---------- Comida: OpenStreetMap (Overpass). Pocas consultas por semana, con reintentos ----------
const SERVIDORES = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
const COCINA = {
  chilean: "cocina chilena", regional: "cocina regional", seafood: "pescados y mariscos", fish: "pescados",
  peruvian: "cocina peruana", italian: "italiana", pizza: "pizzas", sushi: "sushi", japanese: "japonesa",
  chinese: "china", mexican: "mexicana", burger: "hamburguesas", steak_house: "parrilla", grill: "parrilla",
  sandwich: "sándwiches", coffee_shop: "café", vegetarian: "vegetariana", vegan: "vegana", international: "internacional",
  german: "alemana", spanish: "española", arab: "árabe", indian: "india", thai: "tailandesa", korean: "coreana",
  venezuelan: "venezolana", colombian: "colombiana", argentinian: "argentina", empanada: "empanadas", barbecue: "parrilla",
  cafe: "café", cake: "pasteles", chicken: "pollo", ice_cream: "helados", "ice cream": "helados", bubble_tea: "bubble tea",
  diner: "picada", lebanese: "libanesa", asian: "asiática", ramen: "ramen", pasta: "pastas", local: "cocina local", fast_food: "comida rápida",
};
const cocina = (c) => String(c || "").split(";").map((x) => COCINA[x.trim()] || x.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 2).join(", ");

async function overpass(q) {
  for (let intento = 0; intento < 4; intento++) {
    const srv = SERVIDORES[intento % SERVIDORES.length];
    try {
      const r = await fetch(srv, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
        body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(180000),
      });
      if (r.ok) return await r.json();
      console.warn(`  Overpass ${srv} HTTP ${r.status}, reintento`);
    } catch (e) { console.warn(`  Overpass ${srv}: ${e.message}`); }
    await espera(30000 * (intento + 1));
  }
  throw new Error("Overpass no respondió");
}

// número de semana: los locales van rotando cada semana
const semana = Math.floor(Date.now() / (7 * 86400000));
// Una sola consulta para las 16 capitales: menos carga para el servidor gratuito
await paso("Comida (OpenStreetMap)", async () => {
  const zonas = REGIONES.map((r) => `nwr(around:2500,${r.lat},${r.lon})["amenity"~"^(restaurant|cafe)$"]["name"]["cuisine"];`).join("");
  const j = await overpass(`[out:json][timeout:150];(${zonas});out center tags;`);
  const porRegion = {};
  for (const e of j.elements || []) {
    const t = e.tags, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    // sin cadenas ni franquicias (OpenStreetMap las marca con "brand")
    const reg = t && t.name && t.cuisine && !t.brand && !t["brand:wikidata"] && regionPorPunto(lat, lon);
    if (reg) (porRegion[reg.codigo] ||= []).push(t);
  }
  let n = 0;
  for (const r of REGIONES) {
    const todos = (porRegion[r.codigo] || []).sort((a, b) => a.name.localeCompare(b.name));
    // preferir cocina chilena, regional, de mar o peruana si hay suficientes
    const locales_ = todos.filter((t) => /chilean|regional|seafood|fish|peruvian|local|empanada|steak|grill|barbecue/.test(t.cuisine));
    const locales = locales_.length >= 6 ? locales_ : todos;
    if (locales.length < 3) continue; // se mantiene lo anterior
    const ini = (semana * 3) % locales.length;
    (d.regiones[r.codigo] ||= {}).comida = [0, 1, 2].map((k) => locales[(ini + k) % locales.length]).map((t) => ({
      nombre: corto(t.name, 40),
      detalle: corto([cocina(t.cuisine), t["addr:street"]].filter(Boolean).join(" · "), 45),
    }));
    n++;
  }
  console.log(`  ${(j.elements || []).length} locales, ${n} capitales actualizadas`);
  if (!n) throw new Error("sin locales");
  exitos++;
});

// si todo falló, se reintenta en la próxima corrida en vez de esperar una semana
if (exitos > 0) d.semanal_actualizado = new Date().toISOString();
await guardarDatos(d);
