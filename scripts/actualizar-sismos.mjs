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
  // cada fila: <td>[fecha local (enlace al informe)]<br>lugar</td><td>profundidad</td><td>magnitud</td>
  for (const fila of html.split(/<tr[\s>]/i).slice(1)) {
    const celdas = fila.split(/<td[\s>]/i).slice(1).map((c) => c.replace(/<\/td>[\s\S]*$/i, ""));
    if (celdas.length < 3) continue;
    const enlace = celdas[0].match(/href="([^"]*informes\/[^"]+\.html)"/i);
    const fecha = limpio(celdas[0]).match(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/);
    if (!fecha) continue;
    const partes = celdas[0].split(/<br\s*\/?>/i);
    const lugar = limpio(partes.slice(1).join(" "));
    const mag = parseFloat(limpio(celdas[2]).replace(",", "."));
    if (!lugar || !Number.isFinite(mag)) continue;
    lista.push({
      fecha: fecha[1], hora: fecha[2], lugar: lugar.slice(0, 70),
      profundidad: limpio(celdas[1]).slice(0, 12), magnitud: mag,
      percibido: /<(b|strong)[\s>]/i.test(fila), // el CSN marca en negrita los sismos percibidos
      url: enlace ? new URL(enlace[1], "https://www.sismologia.cl/").href : "",
    });
  }
  if (!lista.length) throw new Error("no se encontraron sismos en la página");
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
