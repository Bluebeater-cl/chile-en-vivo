// Utilidades compartidas por los robots que actualizan datos.json
import { readFile, writeFile } from "node:fs/promises";

export const ARCHIVO = "datos.json";

// Regiones de norte a sur: código oficial, nombre y capital
export const REGIONES = [
  [15, "Arica y Parinacota", "Arica", -18.48, -70.31, "arica"],
  [1, "Tarapacá", "Iquique", -20.21, -70.15, "tarapaca"],
  [2, "Antofagasta", "Antofagasta", -23.65, -70.40, "antofagasta"],
  [3, "Atacama", "Copiapó", -27.37, -70.33, "atacama"],
  [4, "Coquimbo", "La Serena", -29.90, -71.25, "coquimbo"],
  [5, "Valparaíso", "Valparaíso", -33.05, -71.62, "valparaiso"],
  [13, "Metropolitana de Santiago", "Santiago", -33.45, -70.67, "metropolitana"],
  [6, "O'Higgins", "Rancagua", -34.17, -70.74, "higgins"],
  [7, "Maule", "Talca", -35.43, -71.67, "maule"],
  [16, "Ñuble", "Chillán", -36.61, -72.10, "nuble"],
  [8, "Biobío", "Concepción", -36.83, -73.05, "biobio"],
  [9, "La Araucanía", "Temuco", -38.74, -72.60, "araucania"],
  [14, "Los Ríos", "Valdivia", -39.81, -73.25, "rios"],
  [10, "Los Lagos", "Puerto Montt", -41.47, -72.94, "lagos"],
  [11, "Aysén", "Coyhaique", -45.57, -72.07, "aysen"],
  [12, "Magallanes", "Punta Arenas", -53.16, -70.92, "magallanes"],
  // clave: palabra para reconocer la región en textos (sin tildes ni espacios)
].map(([codigo, nombre, capital, lat, lon, clave]) => ({ codigo, nombre, capital, lat, lon, clave }));

// Región más cercana a un punto (por distancia a su capital)
export function regionPorPunto(lat, lon) {
  let mejor = null, dmin = Infinity;
  for (const r of REGIONES) {
    const d = (r.lat - lat) ** 2 + ((r.lon - lon) * 0.8) ** 2;
    if (d < dmin) { dmin = d; mejor = r; }
  }
  return dmin < 9 ? mejor : null; // más de ~3° de distancia: fuera de Chile continental
}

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
