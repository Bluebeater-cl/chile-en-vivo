// Utilidades compartidas por los robots que actualizan datos.json
import { readFile, writeFile } from "node:fs/promises";

export const ARCHIVO = "datos.json";

// Regiones de norte a sur: código oficial, nombre y capital
export const REGIONES = [
  [15, "Arica y Parinacota", "Arica"], [1, "Tarapacá", "Iquique"], [2, "Antofagasta", "Antofagasta"],
  [3, "Atacama", "Copiapó"], [4, "Coquimbo", "La Serena"], [5, "Valparaíso", "Valparaíso"],
  [13, "Metropolitana de Santiago", "Santiago"], [6, "O'Higgins", "Rancagua"], [7, "Maule", "Talca"],
  [16, "Ñuble", "Chillán"], [8, "Biobío", "Concepción"], [9, "La Araucanía", "Temuco"],
  [14, "Los Ríos", "Valdivia"], [10, "Los Lagos", "Puerto Montt"], [11, "Aysén", "Coyhaique"],
  [12, "Magallanes", "Punta Arenas"],
].map(([codigo, nombre, capital], i) => ({ codigo, nombre, capital,
  // palabra clave para reconocer la región en textos (sin tildes ni espacios)
  clave: ["arica", "tarapaca", "antofagasta", "atacama", "coquimbo", "valparaiso", "metropolitana", "higgins",
    "maule", "nuble", "biobio", "araucania", "rios", "lagos", "aysen", "magallanes"][i] }));

export async function leerDatos() {
  return JSON.parse(await readFile(ARCHIVO, "utf8"));
}

export async function guardarDatos(d) {
  await writeFile(ARCHIVO, JSON.stringify(d, null, 2) + "\n");
}

export function cifra(d, id, cambios) {
  const c = d.cifras.find((x) => x.id === id);
  if (c) Object.assign(c, cambios);
  else d.cifras.push({ id, ...cambios });
}

export const numCL = (n, dec = 0) =>
  Number(n).toLocaleString("es-CL", { minimumFractionDigits: dec, maximumFractionDigits: dec });

// Fecha de hoy en Santiago, como YYYY-MM-DD
export function hoySantiago(offsetDias = 0) {
  const d = new Date(Date.now() + offsetDias * 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
}

export async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

// Ejecuta un paso; si falla, deja el dato anterior y sigue con el resto
export async function paso(nombre, fn) {
  try {
    await fn();
    console.log(`✔ ${nombre}`);
  } catch (e) {
    console.warn(`✘ ${nombre}: ${e.message} (se mantiene el dato anterior)`);
  }
}
