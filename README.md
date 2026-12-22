# Calculadora de pedidos con acciones

Página de un solo archivo HTML para cargar el pedido a la embotelladora y ver cuánto se paga
y a cuánto queda cada producto, con el descuento de lista, el extra por objetivos y las acciones del mes.

Funciona sin internet y guarda todo en el navegador (pedido en curso, historial por mes y parámetros).
Tiene `noindex`: no está pensada para publicarse.

## Datos comerciales fuera del repo

Este repositorio es público. Los precios, las acciones, los parámetros comerciales y los Excel
**no se suben** (están en `.gitignore`): `datos/`, `fuentes/`, `CLAUDE.md` y la página armada (`dist/`).
Para armarla hay que copiar esas carpetas en la raíz del proyecto.

## Publicar un mes nuevo en Vercel

1. Actualizar `datos/` y `fuentes/` (locales) y correr `npm test`.
2. `node scripts/empaquetar-datos.mjs > valor.txt` y cargar el valor en `CALCPED_DATOS`.
3. Volver a desplegar. El log del build muestra el mismo sha256 que el script.

Al abrir la página, los navegadores con un mes anterior pasan solos al nuevo y el pedido en curso
queda en el historial con sus precios.

## Uso

```bash
npm install
npm run build   # genera dist/calculadora-pedidos.html
npm test        # casos de prueba, importador y la página en un celular emulado
```

- `referencia/calculo.mjs`: el cálculo, sin cambios; la página lo usa tal cual.
- `src/importador.mjs`: lee la lista de precios (hoja ARCA) y las acciones. Las acciones se
  ubican por el nombre de las columnas, porque el formato cambia cada mes. Si el archivo trae la
  calculadora de la embotelladora, controla que 1 bulto dé la misma nota de crédito que sus unidades.
- `src/app.js`, `src/estilos.css`, `src/plantilla.html`: la interfaz.
- `scripts/build.mjs`: arma el HTML con todo adentro (incluida la librería SheetJS para leer y exportar Excel).
