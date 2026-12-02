// Robot de sismos: lee los últimos sismos del Centro Sismológico Nacional (sismologia.cl)
// y guarda en sismos.json los del día (hora de Chile). Corre cada 10 minutos.
// La página además consulta el USGS cada minuto para detectar al instante sismos de magnitud 4 o más.
import { readFile, writeFile } from "node:fs/promises";
import { hoySantiago } from "./comun.mjs";

const ARCHIVO = new URL("../sismos.json", import.meta.url);
const limpio = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

let previo = { sismos: [] };
try { previo = JSON.parse(await readFile(ARCHIVO, "utf8")); } catch {}

try {
  const r = await fetch("https://www.sismologia.cl/", {
    headers: { "User-Agent": "chile-en-vivo/1.0 (overlay de stream; https://github.com/Bluebeater-cl/chile-en-vivo)" },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = await r.text();
  const lista = [];
  // Se corta el HTML en cada enlace a un informe de sismo; cada trozo tiene fecha, lugar, profundidad y magnitud.
  // Así no depende de si la tabla usa <tr>/<td> u otras etiquetas.
  const partes = html.split(/(?=<a[^>]+href="[^"]*informes\/\d{4}\/\d{2}\/[^"]+\.html")/i);
  const trozos = partes.slice(1);
  trozos.forEach((t, i) => {
    const antes = partes[i].slice(-80); // la negrita puede abrir justo antes del enlace
    const enlace = t.match(/href="([^"]*informes\/[^"]+\.html)"/i);
    const corte = t.search(/<\/tr>/i);
    const raw = corte > 0 ? t.slice(0, corte) : t.slice(0, 1500);
    const txt = limpio(raw);
    const m = txt.match(/(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.+?)\s+(\d+(?:[.,]\d+)?)\s*km\s+(\d+(?:[.,]\d)?)\b/);
    if (!m) return;
    lista.push({
      fecha: m[1], hora: m[2].length === 5 ? m[2] + ":00" : m[2], lugar: m[3].slice(0, 70),
      profundidad: m[4].replace(",", ".") + " km", magnitud: parseFloat(m[5].replace(",", ".")),
      percibido: /<(b|strong)[\s>][^<]*$/i.test(antes) || /<(b|strong)[\s>]/i.test(raw) || /percibid/i.test(raw), // el CSN destaca los sismos percibidos
      url: enlace ? new URL(enlace[1], "https://www.sismologia.cl/").href : "",
    });
  });
  // sin repetidos (un mismo sismo puede tener más de un enlace)
  const vistos = new Set();
  for (let i = lista.length - 1; i >= 0; i--) { const k = lista[i].fecha + lista[i].hora; if (vistos.has(k)) lista.splice(i, 1); else vistos.add(k); }
  lista.sort((x, y) => (y.fecha + y.hora).localeCompare(x.fecha + x.hora));
  if (!lista.length) throw new Error("no se encontraron sismos en la página");
  // coordenadas del epicentro (para las ondas del mapa), desde el informe de cada sismo; se reutilizan las ya conocidas
  const conocidas = new Map([...(previo.ultimos || []), ...(previo.sismos || [])].filter((x) => x.lat).map((x) => [x.url, x]));
  for (const x of lista.slice(0, 4)) {
    const c = conocidas.get(x.url);
    if (c) { x.lat = c.lat; x.lon = c.lon; continue; }
    if (!x.url) continue;
    try {
      const t = limpio(await (await fetch(x.url, { signal: AbortSignal.timeout(15000) })).text());
      const la = t.match(/Latitud[^-\d]{0,20}(-?\d{1,2}[.,]\d+)/i), lo = t.match(/Longitud[^-\d]{0,20}(-?\d{2}[.,]\d+)/i);
      const lat = la && parseFloat(la[1].replace(",", ".")), lon = lo && parseFloat(lo[1].replace(",", "."));
      if (lat && lon) { x.lat = lat > 0 ? -lat : lat; x.lon = lon > 0 ? -lon : lon; }
    } catch {}
  }
  const hoy = hoySantiago();
  const delDia = lista.filter((s) => s.fecha === hoy);
  const salida = { actualizado: new Date().toISOString(), fuente: "Centro Sismológico Nacional", hoy, sismos: delDia.slice(0, 4), ultimos: lista.slice(0, 4) };
  console.log(`✔ Sismos: ${lista.length} en la página, ${delDia.length} hoy`);
  if (JSON.stringify({ ...salida, actualizado: 0 }) !== JSON.stringify({ ...previo, actualizado: 0 })) {
    await writeFile(ARCHIVO, JSON.stringify(salida, null, 1) + "\n");
  }
} catch (e) {
  console.log(`✘ Sismos: ${e.message} (se mantiene lo anterior)`);
}
