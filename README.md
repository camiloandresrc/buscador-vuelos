# Buscador de vuelos baratos a 6 meses

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/camiloandresrc/buscador-vuelos)

Busca el precio más bajo de un trayecto en cada día de los próximos 6 meses, para todas las aerolíneas que vende Aviasales, y muestra:

- el precio más bajo y el enlace de compra
- el mínimo de cada mes
- un calendario de 6 meses coloreado por precio (toca un día para ver todas sus tarifas)
- las aerolíneas con su precio más bajo y las 10 fechas más baratas

## Fuente de precios

**Aviasales Data API (Travelpayouts)**: es gratis y te dan el token al registrarte. Devuelve precios reales que encontraron viajeros en los últimos 2 a 7 días.
Un día sin precio significa que nadie lo buscó hace poco, no que no haya vuelos.

> La API Self-Service de Amadeus cerró el 17 de julio de 2026, así que no se usa.

## Instalación (5 minutos)

1. Instala Node.js 18 o superior (nodejs.org).
2. Crea una cuenta en https://www.travelpayouts.com, únete al programa **Aviasales** y copia tu **API token**.
3. En esta carpeta copia `.env.example` como `.env` y pega el token.
4. Ejecuta:

```
node server.js
```

5. Abre http://localhost:3000

## API propia

`GET /api/search?origin=BOG&destination=CTG&currency=cop&months=6&direct=false`

Usa códigos IATA de aeropuerto o de ciudad (BOG, CTG, NYC, LON…). Las respuestas se guardan en caché 30 minutos.

## Publicarla en internet

Funciona sin cambios en cualquier hosting de Node, como Render, Railway o Fly.io. Configura `TRAVELPAYOUTS_TOKEN` como variable de entorno.
El token queda en el servidor y el navegador nunca lo ve.

## Publicar gratis en Render

El repositorio incluye `render.yaml`, que configura el servicio por ti.

1. Sube esta carpeta a un repositorio de GitHub.
2. En Render, ve a **New → Blueprint** y elige el repositorio.
3. Cuando lo pida, pega tu `TRAVELPAYOUTS_TOKEN` y pulsa **Deploy**.
4. Tu app quedará en `https://buscador-vuelos-xxxx.onrender.com`.

En el plan gratis el servicio se duerme tras 15 minutos sin visitas y tarda cerca de un minuto en despertar.
