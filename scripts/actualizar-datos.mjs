// Robot frecuente (cada 30 min): noticias, desempleo nacional y bencina por región.
// No necesita IA. Si una fuente falla, se mantiene el dato anterior.
import { leerDatos, guardarDatos, cifra, numCL, hoySantiago, getJSON, paso, REGIONES } from "./comun.mjs";

const d = await leerDatos();

// ---------- Noticias: titulares desde RSS ----------
const FEEDS = (process.env.NOTICIAS_RSS ||
  "https://news.google.com/rss?hl=es-419&gl=CL&ceid=CL:es-419").split(",").map((s) => s.trim()).filter(Boolean);

const decode = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim();

await paso("Noticias", async () => {
  const todas = [];
  for (const url of FEEDS) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
    const xml = await r.text();
    for (const item of xml.match(/<item[\s\S]*?<\/item>/g) || []) {
      const t = (item.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
      if (!t) continue;
      let titulo = decode(t), fuente = decode((item.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1] || "");
      // Google News agrega " - Medio" al final del titular
      if (fuente && titulo.endsWith(" - " + fuente)) titulo = titulo.slice(0, -(fuente.length + 3));
      if (titulo.length > 8 && !todas.some((n) => n.titulo === titulo)) todas.push({ titulo, fuente });
    }
  }
  if (todas.length < 3) throw new Error("muy pocos titulares");
  d.noticias = todas.slice(0, 12);
});

// ---------- Desempleo nacional (INE vía mindicador.cl) ----------
await paso("Desempleo", async () => {
  const j = await getJSON("https://mindicador.cl/api/tasa_desempleo");
  const ult = j.serie && j.serie[0];
  if (!ult || typeof ult.valor !== "number") throw new Error("sin datos");
  const mes = new Date(ult.fecha).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
  cifra(d, "desempleo", { lab: "Desempleo nacional", val: numCL(ult.valor, 1) + "%", sub: `INE · trimestre móvil a ${mes}` });
});

// ---------- Bencina: API "Bencina en Línea" de la CNE ----------
// Requiere registrarse gratis en https://api.cne.cl y guardar CNE_EMAIL y CNE_PASSWORD
// (o CNE_TOKEN) como secretos del repositorio. La forma de la respuesta se valida con cuidado:
// si cambia, el paso falla sin romper lo demás.
const sinTilde = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function tokenCNE() {
  if (process.env.CNE_TOKEN) return process.env.CNE_TOKEN;
  if (!process.env.CNE_EMAIL || !process.env.CNE_PASSWORD) throw new Error("faltan CNE_EMAIL/CNE_PASSWORD");
  const r = await fetch("https://api.cne.cl/api/login", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email: process.env.CNE_EMAIL, password: process.env.CNE_PASSWORD }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`login CNE HTTP ${r.status}`);
  const j = await r.json();
  const t = j.token || j.access_token || (j.data && j.data.token);
  if (!t) throw new Error("login CNE sin token");
  return t;
}

// Busca el precio de gasolina 93 dentro de un objeto de estación, sea cual sea su forma
function precio93(est) {
  const p = est.precios || est.combustibles || est.prices || {};
  if (Array.isArray(p)) {
    const x = p.find((c) => /93/.test(c.nombre || c.tipo || c.combustible || c.name || ""));
    return x ? Number(x.precio || x.valor || x.price) : NaN;
  }
  for (const [k, v] of Object.entries(p)) {
    if (/93/.test(k)) return Number(typeof v === "object" ? v.precio || v.valor || v.price : v);
  }
  return NaN;
}

await paso("Bencina", async () => {
  const token = await tokenCNE();
  const url = process.env.CNE_URL || "https://api.cne.cl/api/v4/estaciones";
  const j = await getJSON(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  const lista = Array.isArray(j) ? j : j.data || j.estaciones || j.results || [];
  if (lista.length < 100) throw new Error(`respuesta inesperada (${lista.length} estaciones)`);
  const porRegion = {};
  const todos = [];
  for (const e of lista) {
    const pr = precio93(e);
    if (!(pr > 500 && pr < 3000)) continue;
    todos.push(pr);
    const ub = e.ubicacion || e.location || e;
    const regTxt = sinTilde(ub.nombre_region || ub.region || e.region).replace(/[^a-z]/g, "");
    const codReg = Number(ub.codigo_region || ub.id_region || e.codigo_region);
    const reg = REGIONES.find((r) => r.codigo === codReg) ||
      REGIONES.find((r) => regTxt && regTxt.includes(r.clave));
    if (!reg) continue;
    const actual = porRegion[reg.codigo];
    if (!actual || pr < actual.precio) {
      porRegion[reg.codigo] = {
        marca: String(e.distribuidor?.nombre || e.distribuidor || e.marca || e.razon_social || "").slice(0, 40),
        direccion: String(ub.direccion || ub.direccion_calle || "").slice(0, 60),
        comuna: String(ub.nombre_comuna || ub.comuna || "").slice(0, 40),
        precio: Math.round(pr),
      };
    }
  }
  if (Object.keys(porRegion).length < 10) throw new Error("no se pudieron ubicar las regiones");
  d.regiones ||= {};
  for (const [cod, b] of Object.entries(porRegion)) (d.regiones[cod] ||= {}).bencina = b;

  // Promedio país y variación contra hace 7 días
  const prom = todos.reduce((a, b) => a + b, 0) / todos.length;
  const hoy = hoySantiago();
  d.bencina_historial = (d.bencina_historial || []).filter((h) => h.fecha !== hoy && h.fecha >= hoySantiago(-30));
  d.bencina_historial.push({ fecha: hoy, promedio: Math.round(prom) });
  const antes = d.bencina_historial.find((h) => h.fecha <= hoySantiago(-7));
  const dif = antes ? prom - antes.promedio : null;
  cifra(d, "bencina", {
    lab: "Bencina 93, promedio país",
    val: "$" + numCL(prom) + "/L",
    sub: dif === null ? "Bencina en Línea · CNE" : `${dif >= 0 ? "+" : "−"}$${numCL(Math.abs(dif), 1)} en 7 días · CNE`,
  });
});

d.actualizado = new Date().toISOString();
await guardarDatos(d);
