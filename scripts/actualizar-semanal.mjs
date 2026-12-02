// Robot semanal con IA (Claude + búsqueda web): eventos culturales y comida de cada región,
// más las cifras de Chile que no tienen una API pública (población, turistas, homicidios, IDH).
// Corre si pasaron más de 6 días desde la última vez, o con FORZAR=1.
// Necesita el secreto ANTHROPIC_API_KEY. Costo estimado: unos pocos dólares por semana.
import Anthropic from "@anthropic-ai/sdk";
import { leerDatos, guardarDatos, cifra, hoySantiago, paso, REGIONES } from "./comun.mjs";

const d = await leerDatos();
const ultima = d.semanal_actualizado ? Date.parse(d.semanal_actualizado) : 0;
if (!process.env.FORZAR && Date.now() - ultima < 6 * 86400000) {
  console.log("Semanal: aún no toca (corre una vez por semana).");
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.log("Semanal: falta ANTHROPIC_API_KEY, se omite.");
  process.exit(0);
}

const client = new Anthropic();
const desde = hoySantiago(), hasta = hoySantiago(7);

// Una consulta con búsqueda web; devuelve el JSON que Claude escribe al final
async function preguntar(prompt) {
  const messages = [{ role: "user", content: prompt }];
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const res = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 8, user_location: { type: "approximate", country: "CL" } }],
      messages,
    });
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    if (res.stop_reason === "refusal") throw new Error("la consulta fue rechazada");
    const texto = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const ini = texto.indexOf("{"), fin = texto.lastIndexOf("}");
    if (ini < 0 || fin < ini) throw new Error("no vino JSON en la respuesta");
    return JSON.parse(texto.slice(ini, fin + 1));
  }
  throw new Error("demasiadas pausas");
}

let exitos = 0;
const corto = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const fechaOK = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f) && f >= desde && f <= hasta;

// ---------- Eventos y comida por región ----------
async function region(r) {
  const j = await preguntar(`Eres editor de una agenda cultural chilena. Busca en la web y responde SOLO con JSON.

Región: ${r.nombre} (capital ${r.capital}), Chile. Semana: del ${desde} al ${hasta}.

1. "eventos": hasta 3 eventos culturales reales y verificables (conciertos, teatro, ferias, exposiciones, fiestas costumbristas) que ocurran en esa región dentro de esas fechas. Prefiere fuentes oficiales (municipalidades, chilecultura.gob.cl, teatros, medios regionales). Si no encuentras eventos confirmados para esas fechas, devuelve menos o ninguno: nunca inventes.
2. "comida": 3 locales de comida recomendados en ${r.capital} que existan y estén abiertos hoy, con buenas reseñas recientes. Prefiere picadas y cocina local.

Formato exacto:
{"eventos":[{"nombre":"máx 60 caracteres","fecha":"AAAA-MM-DD","lugar":"máx 40 caracteres"}],
 "comida":[{"nombre":"nombre del local, máx 40","detalle":"especialidad o barrio, máx 45"}]}`);
  const eventos = (j.eventos || []).filter((e) => e && e.nombre && fechaOK(e.fecha))
    .map((e) => ({ nombre: corto(e.nombre, 60), fecha: e.fecha, lugar: corto(e.lugar, 40) }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 3);
  const comida = (j.comida || []).filter((c) => c && c.nombre)
    .map((c) => ({ nombre: corto(c.nombre, 40), detalle: corto(c.detalle, 45) })).slice(0, 3);
  const x = ((d.regiones ||= {})[r.codigo] ||= {});
  x.eventos = eventos; // lista vacía = el overlay dice "sin eventos confirmados"
  if (comida.length === 3) x.comida = comida;
  exitos++;
}

// de a 4 regiones en paralelo
for (let i = 0; i < REGIONES.length; i += 4) {
  await Promise.all(REGIONES.slice(i, i + 4).map((r) => paso(`Región ${r.nombre}`, () => region(r))));
}

// ---------- Cifras de Chile sin API pública ----------
await paso("Cifras de Chile", async () => {
  const j = await preguntar(`Busca en la web las cifras oficiales MÁS RECIENTES de Chile y responde SOLO con JSON:
- poblacion: población total según el INE (último censo o proyección oficial vigente).
- turistas: llegadas de turistas extranjeros en el último año completo o últimos 12 meses (Subsecretaría de Turismo / Sernatur).
- homicidios: tasa de homicidios consumados por cada 100 mil habitantes (último informe oficial, por ejemplo el Informe Nacional de Víctimas de Homicidios).
- idh: Índice de Desarrollo Humano de Chile (PNUD, último informe) y su puesto mundial.
Usa formato chileno de números (punto para miles, coma para decimales). Nunca inventes: si no encuentras un dato, usa null.
{"poblacion":{"valor":"18.480.432","fuente":"Censo 2024 · INE"},
 "turistas":{"valor":"5,2 millones","fuente":"llegadas en 2024 · Subturismo"},
 "homicidios":{"valor":"6,0","fuente":"por 100 mil hab. · 2024 · Fiscalía"},
 "idh":{"valor":"0,878","fuente":"PNUD 2025 · puesto 45"}}`);
  const set = (id, lab, x, valido) => {
    if (x && x.valor && valido(String(x.valor))) cifra(d, id, { lab, val: corto(x.valor, 18), sub: corto(x.fuente, 60) });
  };
  // controles de rango para no mostrar un número absurdo
  const n = (s) => Number(String(s).replace(/[^\d,]/g, "").replace(",", "."));
  set("poblacion", "Población", j.poblacion, (v) => n(v) > 15e6 && n(v) < 25e6);
  set("turistas", "Turistas extranjeros", j.turistas, (v) => /\d/.test(v));
  set("homicidios", "Tasa de homicidios", j.homicidios, (v) => n(v) > 0 && n(v) < 30);
  set("idh", "Calidad de vida (IDH)", j.idh, (v) => n(v) > 0.5 && n(v) < 1);
  exitos++;
});

// si todo falló (por ejemplo, clave inválida), se reintenta en la próxima corrida
if (exitos > 0) d.semanal_actualizado = new Date().toISOString();
await guardarDatos(d);
