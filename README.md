# Chile en Vivo

Overlay para transmitir en YouTube con Streamlabs u OBS, con datos de Chile que se actualizan solos.

## Qué se actualiza y cada cuánto

| Dato | Fuente | Frecuencia | Quién lo actualiza |
|---|---|---|---|
| Dólar, euro, UF, UTM, cobre, IPC | mindicador.cl | cada 30 min | la página |
| Clima, humedad y UV por región | Open-Meteo | cada 30 min | la página |
| Chat, Super Chat, miembros, votos | YouTube Data API | cada 8 s | la página |
| Titulares de noticias | Google Noticias Chile (RSS) | cada 30 min | robot `actualizar-datos.mjs` |
| Desempleo nacional | INE vía mindicador.cl | cada 30 min | robot `actualizar-datos.mjs` |
| Bencina 93 más barata por región y promedio país | API Bencina en Línea (CNE) | cada 30 min | robot `actualizar-datos.mjs` |
| Eventos culturales de la semana y dónde comer | IA (Claude) con búsqueda web | una vez por semana | robot `actualizar-semanal.mjs` |
| Población, turistas, homicidios, IDH | IA (Claude) con búsqueda web | una vez por semana | robot `actualizar-semanal.mjs` |

Los robots corren en GitHub Actions y escriben `datos.json`. La página lo vuelve a leer cada 10 minutos.
Si una fuente falla, se mantiene el último dato bueno.

## Puesta en marcha

1. Crea un repositorio en GitHub con estos archivos.
2. En **Settings → Pages**, elige "Deploy from a branch", rama `main`, carpeta `/ (root)`.
   La página queda en `https://TU_USUARIO.github.io/NOMBRE_DEL_REPO/`.
3. En **Settings → Secrets and variables → Actions**, agrega:
   - `ANTHROPIC_API_KEY`: clave de la API de Claude (console.anthropic.com). Para eventos, comida y cifras.
   - `CNE_EMAIL` y `CNE_PASSWORD`: tu cuenta gratis de api.cne.cl. Para la bencina.
4. En **Actions**, abre "Actualizar datos del stream" y pulsa **Run workflow** con
   "Actualizar ahora eventos, comida y cifras" marcado, para llenar todo la primera vez.
5. En Streamlabs: fuente **Navegador**, 1920×1080, con la URL
   `https://TU_USUARIO.github.io/NOMBRE_DEL_REPO/?yt=ID_DEL_VIDEO&key=TU_CLAVE_YOUTUBE`
   Agrega `#demo` al final si quieres ver el panel de pruebas.

## Opciones

- `NOTICIAS_RSS` (variable de entorno del robot): lista de feeds RSS separados por coma, si prefieres otros medios.
- `CNE_URL`: dirección del listado de estaciones si la CNE cambia su API.
- Para forzar la actualización semanal, ejecuta el workflow a mano con la casilla marcada.

## Costos

- GitHub Pages y Actions: gratis en repositorios públicos.
- API de la CNE, mindicador.cl, Open-Meteo y YouTube Data API: gratis (YouTube con cuota diaria).
- Claude: 17 consultas por semana con búsqueda web, del orden de pocos dólares al mes.
