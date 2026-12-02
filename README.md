# Buscador de vuelos baratos a 4 meses

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/camiloandresrc/buscador-vuelos)

Busca el precio más bajo de un trayecto en cada día de los próximos 4 meses, para todas las aerolíneas que vende Aviasales, y muestra:

- el precio más bajo y el enlace de compra
- el mínimo de cada mes
- un calendario de 4 meses coloreado por precio (toca un día para ver todas sus tarifas)
- las aerolíneas con su precio más bajo y las 10 fechas más baratas

## Fuentes de precios

La app tiene cuatro pestañas. **Mejor precio** combina las demás y muestra el precio más bajo de cada día y de qué fuente sale.

| Pestaña | Fuente | Qué muestra | Costo |
|---|---|---|---|
| Caché Aviasales | Aviasales Data API (Travelpayouts) | Precios reales que encontraron viajeros en los últimos 2 a 7 días | Gratis |
| Google Flights | SerpApi, motor `google_flights_calendar` (`SERPAPI_KEY`) | Precio más bajo por día publicado en Google Flights | 250 búsquedas gratis al mes; cada búsqueda de 4 meses usa unas 5 |
| Tiempo real | Ignav (`IGNAV_API_KEY`) | La tarifa más baja a la venta en este momento, de aerolíneas y agencias | 1.000 consultas gratis, luego ~2 USD por 1.000 |

- El botón **Escanear 4 meses en tiempo real** consulta cada día (unas 122 consultas) y guarda el resultado 6 horas.
- Al tocar un día se consultan en vivo todas las opciones de esa fecha (1 consulta). El botón **Comprar** pide el enlace de compra a la aerolínea o agencia (1 consulta más).

### Kayak, Skyscanner y Kiwi

Sus APIs no están abiertas al público:
- **Kayak:** solo para afiliados aprobados.
- **Skyscanner:** solo para empresas con más de 100.000 usuarios al mes.
- **Kiwi:** su API Tequila no admite cuentas nuevas.

Leer sus páginas de forma automática va contra sus condiciones de uso. Por eso, al tocar un día, la app muestra enlaces directos a esa fecha en Kayak, Skyscanner, Kiwi y Google Flights.

### Detalle de la caché de Aviasales

**Aviasales Data API (Travelpayouts)**: es gratis y te dan el token al registrarte. Devuelve precios reales que encontraron viajeros en los últimos 2 a 7 días.
Un día sin precio significa que nadie lo buscó hace poco, no que no haya vuelos.

> La API Self-Service de Amadeus cerró el 17 de julio de 2026, así que no se usa.

## Instalación (5 minutos)

1. Instala Node.js 18 o superior (nodejs.org).
2. Crea una cuenta en https://www.travelpayouts.com, únete al programa **Aviasales** y copia tu **API token**.
3. En esta carpeta copia `.env.example` como `.env` y pega el token.
   Para el tiempo real, crea una cuenta en https://ignav.com y pega también tu clave en `IGNAV_API_KEY`.
   Para Google Flights, crea una cuenta en https://serpapi.com y pega tu clave en `SERPAPI_KEY`.
4. Ejecuta:

```
node server.js
```

5. Abre http://localhost:3000

## API propia

- `GET /api/search?origin=BOG&destination=CTG&currency=cop&months=5&direct=false`: caché por meses calendario (la app muestra hasta hoy + 4 meses)
- `GET /api/live?origin=BOG&destination=CLO&date=2027-01-15`: tarifas en vivo de un día
- `GET /api/live-scan?origin=BOG&destination=CLO&days=122`: mínimo en vivo de cada día
- `GET /api/book?id=<ignav_id>`: enlaces de compra
- `GET /api/google?origin=BOG&destination=CLO&from=2026-12-01&to=2027-04-01&currency=cop`: precio diario de Google Flights
- `GET /api/config`: fuentes activas

Usa códigos IATA de aeropuerto o de ciudad (BOG, CTG, NYC, LON…). Las respuestas se guardan en caché 30 minutos.

## Publicarla en internet

Funciona sin cambios en cualquier hosting de Node, como Render, Railway o Fly.io. Configura `TRAVELPAYOUTS_TOKEN` como variable de entorno.
El token queda en el servidor y el navegador nunca lo ve.

## Publicar gratis en Render

El repositorio incluye `render.yaml`, que configura el servicio por ti.

1. Sube esta carpeta a un repositorio de GitHub.
2. En Render, ve a **New → Blueprint** y elige el repositorio.
3. Cuando lo pida, pega tu `TRAVELPAYOUTS_TOKEN` y, si quieres tiempo real, tu `IGNAV_API_KEY`. Luego pulsa **Deploy**.
   Si ya lo tienes desplegado, agrega `IGNAV_API_KEY` en **Environment** y guarda: Render vuelve a desplegar solo.
4. Tu app quedará en `https://buscador-vuelos-xxxx.onrender.com`.

En el plan gratis el servicio se duerme tras 15 minutos sin visitas y tarda cerca de un minuto en despertar.

Cualquier persona con la dirección de tu app puede usar tus consultas de Ignav. No la compartas en público.
