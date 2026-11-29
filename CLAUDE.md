# PLAN AHORA

PWA para iPhone y ordenador que muestra planes reales a 30, 40 y 50 km de **Casas Rurales Antigua Estación** (Almonaster la Real, Huelva; coordenadas `37.90125, -6.79731`).

## Coste y arquitectura

- Todo GRATIS: sin servidor, sin bases de datos de pago, sin APIs de pago.
- App estática alojada en GitHub Pages.
- Datos en archivos JSON dentro del repositorio, regenerados con GitHub Actions.

## Actualización de datos

- UNA vez por semana, los jueves por la mañana: cron `"0 5 * * 4"` + botón de ejecución manual.

## Contenido

- Dos capas:
  - **Siempre**: OpenStreetMap / Overpass.
  - **Eventos**: iCal, RSS, schema.org y Gemini (gratis) para webs desordenadas.
- Prohibido el scraping de Instagram y Facebook.
- Cada plan lleva su fuente y su fecha de verificación.
- El tiempo (Open-Meteo) y la distancia se calculan en el móvil al abrir la app.

## Interfaz

- Limpia: mapa, dos pestañas y pocos botones.

## Cómo trabajar conmigo

- Responder siempre en español.
- Un paso cada vez.
- Antes de cambios grandes, darme el plan por puntos.
