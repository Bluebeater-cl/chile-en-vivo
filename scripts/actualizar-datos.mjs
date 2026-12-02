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
// Noticias: en cada corrida (cada 10 minutos). El resto (desempleo, bencina, ENAP) cada 30 minutos.
const completo = !!process.env.COMPLETO || !d.completo_actualizado || Date.now() - Date.parse(d.completo_actualizado) > 25 * 60000;
if (completo) {
await paso("Desempleo", async () => {
  const j = await getJSON("https://mindicador.cl/api/tasa_desempleo");
  const ult = j.serie && j.serie[0];
  if (!ult || typeof ult.valor !== "number") throw new Error("sin datos");
  const mes = new Date(ult.fecha).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
  cifra(d, "desempleo", { lab: "Desempleo nacional", val: numCL(ult.valor, 1) + "%", sub: `INE · trimestre móvil a ${mes}` });
});

// ---------- Bencina: API "Bencina en Línea" de la CNE ----------
// Requiere una cuenta gratis en https://api.cne.cl: secretos CNE_EMAIL y CNE_PASSWORD (recomendado, el token se renueva solo)
// o CNE_TOKEN (vence a las pocas horas). Se usa como "Authorization: Bearer <token>" (API v4).
// La forma de la respuesta se valida con cuidado: si cambia, el paso falla sin romper lo demás.
const sinTilde = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// primer valor que sea texto (la API a veces trae objetos donde se espera un nombre)
const texto = (...xs) => { for (const x of xs) if (typeof x === "string" && x.trim()) return x.trim(); return ""; };

// El token de la API v4 vence a las pocas horas: si hay correo y clave, se pide uno nuevo en cada corrida.
async function tokenCNE() {
  if (!process.env.CNE_EMAIL || !process.env.CNE_PASSWORD) throw new Error("faltan CNE_EMAIL/CNE_PASSWORD");
  const errores = [];
  for (const u of ["https://api.cne.cl/api/login", "https://api.cne.cl/api/v4/login", "https://api.cne.cl/api/auth/login"]) {
    try {
      const r = await fetch(u, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: process.env.CNE_EMAIL, password: process.env.CNE_PASSWORD }),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) { errores.push(`${u} HTTP ${r.status}`); continue; }
      const j = await r.json();
      const t = j.token || j.access_token || (j.data && (j.data.token || j.data.access_token));
      if (t) return t;
      errores.push(`${u} sin token (campos: ${Object.keys(j).join(", ")})`);
    } catch (e) { errores.push(`${u}: ${e.message}`); }
  }
  throw new Error("login CNE: " + errores.join(" | "));
}

// Combustibles que se muestran, y cómo reconocerlos en los nombres que usa la CNE
const COMB = [
  { id: "93", nom: "93", re: /93/ },
  { id: "95", nom: "95", re: /95/ },
  { id: "97", nom: "97", re: /97/ },
  { id: "diesel", nom: "Diésel", re: /di[eé]sel|petr[oó]leo|^di$/i },
];
const aNum = (x) => Number(String(x ?? "").replace(/[^\d.]/g, ""));

// Precios de una estación: { "93": 1590, "95": ..., "97": ..., diesel: ... } (solo los que tenga)
function preciosEst(est) {
  const p = est.precios || est.combustibles || est.prices || {};
  const pares = Array.isArray(p)
    ? p.map((c) => [String(c.nombre || c.tipo || c.combustible || c.name || ""), c])
    : Object.entries(p);
  const out = {};
  for (const [k, v] of pares) {
    const c = COMB.find((x) => x.re.test(k));
    if (!c || out[c.id]) continue;
    let pr;
    if (v && typeof v === "object") {
      // precio sin actualizar hace más de 30 días: no se usa
      const f = Date.parse(v.fecha_actualizacion || v.fecha || v.actualizado || "");
      if (Number.isFinite(f) && Date.now() - f > 30 * 86400000) continue;
      pr = aNum(v.precio ?? v.valor ?? v.price);
    } else pr = aNum(v);
    if (pr > 500 && pr < 3000) out[c.id] = pr;
  }
  return out;
}

await paso("Bencina", async () => {
  let j;
  const tok = process.env.CNE_EMAIL && process.env.CNE_PASSWORD ? await tokenCNE() : process.env.CNE_TOKEN;
  if (!tok) throw new Error("faltan CNE_EMAIL y CNE_PASSWORD (o CNE_TOKEN)");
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
  if (lista.length < 100) throw new Error(`respuesta inesperada (${lista.length} estaciones; campos: ${Object.keys(j || {}).slice(0, 6).join(", ")}${j && (j.message || j.status) ? "; mensaje: " + JSON.stringify(j.message || j.status).slice(0, 160) : ""})`);

  // precios de cada estación y mediana país por combustible
  const est = lista.map((e) => ({ e, p: preciosEst(e) }));
  const mediana = {};
  for (const c of COMB) {
    const v = est.map((x) => x.p[c.id]).filter(Boolean).sort((a, b) => a - b);
    if (v.length) mediana[c.id] = v[Math.floor(v.length / 2)];
  }
  // precios muy bajos suelen ser errores de carga: menos del 85% de la mediana se descartan
  for (const x of est) for (const id of Object.keys(x.p)) if (x.p[id] < mediana[id] * 0.85) delete x.p[id];

  // Estación más barata de cada región considerando los 4 combustibles:
  // primero las que venden más de ellos; entre esas, la de menor precio relativo promedio
  const porRegion = {};
  const sumas = Object.fromEntries(COMB.map((c) => [c.id, []]));
  for (const { e, p } of est) {
    const ids = Object.keys(p);
    if (!ids.length) continue;
    for (const id of ids) sumas[id].push(p[id]);
    const ub = e.ubicacion || e.location || e;
    const regTxt = sinTilde(ub.nombre_region || ub.region || e.nombre_region || e.region).replace(/[^a-z]/g, "");
    const codReg = Number(ub.codigo_region || ub.id_region || e.codigo_region || e.id_region);
    // orden de confianza: nombre de la región, coordenadas, código
    const lat = parseFloat(ub.latitud ?? e.latitud ?? ub.lat), lon = parseFloat(ub.longitud ?? e.longitud ?? ub.lng);
    const reg = (regTxt && REGIONES.find((r) => regTxt.includes(r.clave))) ||
      (Number.isFinite(lat) && Number.isFinite(lon) && regionPorPunto(lat, lon)) ||
      REGIONES.find((r) => r.codigo === codReg);
    if (!reg) continue;
    const puntaje = ids.reduce((a, id) => a + p[id] / mediana[id], 0) / ids.length;
    const actual = porRegion[reg.codigo];
    if (!actual || ids.length > actual.n || (ids.length === actual.n && puntaje < actual.puntaje)) {
      porRegion[reg.codigo] = {
        n: ids.length, puntaje,
        marca: texto(e.distribuidor?.marca, e.distribuidor?.nombre, e.distribuidor?.razon_social, e.marca, e.razon_social?.razon_social, e.razon_social, e.distribuidor).slice(0, 40),
        direccion: String(ub.direccion || [ub.direccion_calle, ub.direccion_numero].filter(Boolean).join(" ")).replace(/\s+/g, " ").trim().slice(0, 60),
        comuna: String(ub.nombre_comuna || ub.comuna || "").slice(0, 40),
        precios: Object.fromEntries(COMB.filter((c) => p[c.id]).map((c) => [c.id, Math.round(p[c.id])])),
      };
    }
  }
  if (Object.keys(porRegion).length < 10) throw new Error("no se pudieron ubicar las regiones");
  d.regiones ||= {};
  for (const [cod, { n, puntaje, ...b }] of Object.entries(porRegion)) {
    b.precio = b.precios["93"] || Object.values(b.precios)[0]; // compatibilidad
    (d.regiones[cod] ||= {}).bencina = b;
  }

  // Promedio país por combustible y variación contra hace 7 días
  const prom = {};
  for (const c of COMB) if (sumas[c.id].length) prom[c.id] = Math.round(sumas[c.id].reduce((a, b) => a + b, 0) / sumas[c.id].length);
  const hoy = hoySantiago();
  d.bencina_historial = (d.bencina_historial || []).filter((h) => h.fecha !== hoy && h.fecha >= hoySantiago(-30));
  d.bencina_historial.push({ fecha: hoy, promedio: prom["93"], promedios: prom });
  const antes = d.bencina_historial.find((h) => h.fecha <= hoySantiago(-7));
  d.combustibles = COMB.filter((c) => prom[c.id]).map((c) => {
    const previo = antes && (antes.promedios ? antes.promedios[c.id] : c.id === "93" ? antes.promedio : null);
    return { id: c.id, nombre: c.nom, promedio: prom[c.id], var7: previo ? prom[c.id] - previo : null };
  });
  console.log("  promedios:", JSON.stringify(prom));
  cifra(d, "bencina", {
    lab: "Combustibles, promedio país",
    val: "$" + numCL(prom["93"]) + "/L",
    sub: "Bencina en Línea · CNE",
  });
});

// ---------- Variación anunciada por ENAP para el próximo jueves ----------
// ENAP publica cada miércoles un PDF con la variación estimada (93, 97, diésel; no informa 95).
await paso("Variación semanal (ENAP)", async () => {
  const html = await (await fetch("https://www.enap.cl/informe-semanal-de-precios", { signal: AbortSignal.timeout(30000) })).text();
  const m = html.match(/href="([^"]*\/files\/get\/\d+)"/);
  if (!m) throw new Error("no se encontró el último informe");
  const url = new URL(m[1], "https://www.enap.cl/").href;
  if (d.enap && d.enap.url === url) { console.log("  mismo informe que antes"); return; }
  const pdf = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(30000) })).arrayBuffer());
  const { execFileSync } = await import("node:child_process");
  const txt = execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf }).toString().replace(/\s+/g, " ");
  const num = (re) => { const x = txt.match(re); return x ? Number(x[1].replace("−", "-").replace(",", ".")) : null; };
  const v = {
    "93": num(/([−+-]?\d+,\d)\s*(?:pesos por litro|\$\/lt)[^.]{0,40}?gasolina de 93/i),
    "97": num(/([−+-]?\d+,\d)\s*(?:pesos por litro|\$\/lt)[^.]{0,40}?gasolina de 97/i),
    diesel: num(/([−+-]?\d+,\d)\s*(?:pesos por litro|\$\/lt)[^.]{0,40}?di[eé]sel/i),
  };
  if (v["93"] === null && v.diesel === null) throw new Error("no se pudo leer el informe");
  // fecha de publicación (miércoles) → los precios cambian el jueves siguiente
  const MES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
  const f = txt.match(/Santiago,\s*(\d{1,2}) de (\w+) de (\d{4})/i);
  let jueves = null;
  if (f && MES[f[2].toLowerCase()]) {
    const pub = new Date(Date.UTC(+f[3], MES[f[2].toLowerCase()] - 1, +f[1]));
    pub.setUTCDate(pub.getUTCDate() + ((4 - pub.getUTCDay() + 7) % 7 || 7));
    jueves = pub.toISOString().slice(0, 10);
  }
  d.enap = { url, jueves, variacion: v };
  console.log("  ENAP:", JSON.stringify(d.enap));
});

d.completo_actualizado = new Date().toISOString();
} else console.log("Solo noticias (desempleo, bencina y ENAP van cada 30 minutos)");

d.actualizado = new Date().toISOString();
await guardarDatos(d);
