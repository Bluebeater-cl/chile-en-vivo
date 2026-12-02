// Robot frecuente (cada 30 min): noticias, desempleo nacional y bencina por región.
// No necesita IA. Si una fuente falla, se mantiene el dato anterior.
import { leerDatos, guardarDatos, cifra, numCL, hoySantiago, getJSON, paso, REGIONES, regionPorPunto } from "./comun.mjs";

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
// Requiere registrarse gratis en https://api.cne.cl y guardar el token como secreto CNE_TOKEN.
// Se usa como "Authorization: Bearer <token>" (API v4). Alternativa: CNE_EMAIL y CNE_PASSWORD.
// La forma de la respuesta se valida con cuidado: si cambia, el paso falla sin romper lo demás.
const sinTilde = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// primer valor que sea texto (la API a veces trae objetos donde se espera un nombre)
const texto = (...xs) => { for (const x of xs) if (typeof x === "string" && x.trim()) return x.trim(); return ""; };

async function tokenCNE() {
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
    return x ? Number(String(x.precio || x.valor || x.price).replace(/[^\d.]/g, "")) : NaN;
  }
  for (const [k, v] of Object.entries(p)) {
    if (!/93/.test(k)) continue;
    if (v && typeof v === "object") {
      // precio sin actualizar hace más de 30 días: no se usa
      const f = Date.parse(v.fecha_actualizacion || v.fecha || v.actualizado || "");
      if (Number.isFinite(f) && Date.now() - f > 30 * 86400000) return NaN;
      return Number(String(v.precio || v.valor || v.price).replace(/[^\d.]/g, ""));
    }
    return Number(String(v).replace(/[^\d.]/g, ""));
  }
  return NaN;
}

await paso("Bencina", async () => {
  let j;
  const tok = process.env.CNE_TOKEN || (await tokenCNE());
  // API v4 (documentación de api.cne.cl): token en el encabezado "Authorization: Bearer"
  const v4 = process.env.CNE_URL ? [process.env.CNE_URL] : [
    "https://api.cne.cl/api/v4/combustible/vehicular/estaciones",
    "https://api.cne.cl/api/v4/estaciones",
  ];
  const errores = [];
  for (const u of v4) {
    try { j = await getJSON(u, { headers: { Authorization: `Bearer ${tok}`, Accept: "application/json" } }); break; }
    catch (e) { errores.push(`${u}: ${e.message}`); }
  }
  if (!j) {
    // respaldo: API v3 con el token en la URL
    try {
      const url = new URL("https://api.cne.cl/v3/combustibles/vehicular/estaciones");
      url.searchParams.set("token", tok);
      url.searchParams.set("formato", "json");
      j = await getJSON(url);
    } catch (e) { errores.push(`v3: ${e.message.split(tok).join("***")}`); throw new Error(errores.join(" | ")); }
  }
  const lista = Array.isArray(j) ? j : j.data || j.estaciones || j.results || [];
  if (lista.length < 100) throw new Error(`respuesta inesperada (${lista.length} estaciones)`);
  const porRegion = {};
  const validos = lista.map((e) => [e, precio93(e)]).filter(([, pr]) => pr > 500 && pr < 3000);
  const orden = validos.map(([, pr]) => pr).sort((a, b) => a - b);
  const mediana = orden[Math.floor(orden.length / 2)];
  // precios muy bajos suelen ser errores de carga: menos del 85% de la mediana no se muestran
  const todos = [];
  for (const [e, pr] of validos) {
    if (pr < mediana * 0.85) continue;
    todos.push(pr);
    const ub = e.ubicacion || e.location || e;
    const regTxt = sinTilde(ub.nombre_region || ub.region || e.nombre_region || e.region).replace(/[^a-z]/g, "");
    const codReg = Number(ub.codigo_region || ub.id_region || e.codigo_region || e.id_region);
    // orden de confianza: nombre de la región, coordenadas, código
    const lat = parseFloat(ub.latitud ?? e.latitud ?? ub.lat), lon = parseFloat(ub.longitud ?? e.longitud ?? ub.lng);
    const reg = (regTxt && REGIONES.find((r) => regTxt.includes(r.clave))) ||
      (Number.isFinite(lat) && Number.isFinite(lon) && regionPorPunto(lat, lon)) ||
      REGIONES.find((r) => r.codigo === codReg);
    if (!reg) continue;
    const actual = porRegion[reg.codigo];
    if (!actual || pr < actual.precio) {
      porRegion[reg.codigo] = {
        marca: texto(e.distribuidor?.marca, e.distribuidor?.nombre, e.distribuidor?.razon_social, e.marca, e.razon_social?.razon_social, e.razon_social, e.distribuidor).slice(0, 40),
        direccion: String(ub.direccion || [ub.direccion_calle, ub.direccion_numero].filter(Boolean).join(" ")).replace(/\s+/g, " ").trim().slice(0, 60),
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
