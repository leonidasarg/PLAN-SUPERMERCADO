// Prueba la página armada (dist/calculadora-pedidos.html) en un celular emulado:
// casos-prueba.json contra el cálculo que usa la página, el pedido de prueba
// cargado a mano desde la interfaz, recarga, exportación e importación.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const raiz = new URL("../", import.meta.url);
const ruta = (p) => fileURLToPath(new URL(p, raiz));
const json = (p) => JSON.parse(readFileSync(new URL(p, raiz)));
const casos = json("datos/casos-prueba.json");
const productos = new Map(json("datos/productos.json").map((p) => [p.ean, p]));
const acciones = new Map(json("datos/acciones.json").map((a) => [a.id, a]));
const base = json("datos/parametros.json");
// Los importes esperados salen de casos-prueba.json (no se escriben acá: el repo es público).
const $ = (n) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n).replace(/\s/g, " ");
const pct = (x) => `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(x * 100)}%`;
const TOTAL = $(casos.pedido.totales.aPagar);
const PACKS = String(casos.pedido.totales.packs);

let browser, context, page;
const errores = [];
before(async () => {
  execFileSync(process.execPath, [ruta("scripts/build.mjs")]);
  browser = await chromium.launch();
  context = await browser.newContext({ ...devices["iPhone 13"], acceptDownloads: true });
  page = await context.newPage();
  page.on("pageerror", (e) => errores.push(e.message));
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Pedido de prueba" : undefined));
  await page.goto("file://" + ruta("dist/calculadora-pedidos.html"));
});
after(async () => browser?.close());

const textoTotal = () => page.locator("#total-a-pagar").innerText();
const limpio = (s) => s.replace(/\s/g, " ");

test("la página no es indexable", async () => {
  assert.match(await page.locator('meta[name="robots"]').getAttribute("content"), /noindex/);
});

test("casos-prueba.json contra el cálculo de la página", async () => {
  const armar = (l) => ({ producto: productos.get(l.ean), accion: l.accionId ? acciones.get(l.accionId) : null, packs: l.packs });
  const r = await page.evaluate(
    ({ lineas, pedido, base }) => {
      const { calcularLinea, calcularPedido } = window.calculadora;
      return {
        lineas: lineas.map((c) => calcularLinea({ ...c.entrada, parametros: { ...base, ...c.parametros } })),
        pedido: calcularPedido(pedido, base),
      };
    },
    { lineas: casos.lineas.map((c) => ({ entrada: armar(c), parametros: c.parametros })), pedido: casos.pedido.lineas.map(armar), base }
  );
  casos.lineas.forEach((c, i) => {
    for (const [k, v] of Object.entries(c.esperado))
      typeof v === "number" ? assert.ok(Math.abs(r.lineas[i][k] - v) < 0.01, `${c.nombre} ${k}: ${r.lineas[i][k]} ≠ ${v}`) : assert.equal(r.lineas[i][k], v, `${c.nombre} ${k}`);
  });
  for (const [k, v] of Object.entries(casos.pedido.totales)) assert.ok(Math.abs(r.pedido.totales[k] - v) < 0.01, `pedido ${k}`);
  assert.equal(r.pedido.sinCalcular.length, casos.pedido.sinCalcular);
});

async function cargarLinea({ ean, accionId, packs }) {
  const p = productos.get(ean);
  // El código es lo que más se usa; los que no tienen código se buscan por EAN.
  await page.fill("#buscar", String(p.codigo ?? ean));
  await page.press("#buscar", "Enter");
  const hoja = page.locator("#elegir");
  await hoja.waitFor({ state: "visible" });
  await hoja.locator(`input[name="accion"][value="${accionId ?? ""}"]`).check();
  await hoja.locator("#packs").fill(String(packs));
  await hoja.locator("#btn-agregar").click();
  await hoja.waitFor({ state: "hidden" });
}

test("pedido de prueba cargado desde el celular: total, packs y línea sin calcular", async () => {
  for (const l of casos.pedido.lineas) await cargarLinea(l);
  assert.equal(await page.locator(".linea").count(), 7);
  assert.equal(limpio(await textoTotal()), TOTAL);
  assert.equal(await page.locator("#total-packs").innerText(), PACKS);
  assert.match(await page.locator("#sin-calcular").innerText(), /^1 línea sin calcular/);
  assert.match(await page.locator(".linea.sin-calcular").innerText(), /Sin costo en lista/);
  // Primera línea (Coca-Cola 3 L FDS1): precio por pack, costo por unidad, descuento y a pagar.
  const e = casos.lineas[0].esperado;
  const coca = limpio(await page.locator(".linea").first().innerText());
  for (const t of [String(productos.get(casos.lineas[0].ean).codigo), $(e.precioPack), $(e.costoUnidad), pct(e.descuentoTotal), $(e.aPagar)]) assert.ok(coca.includes(t), `falta ${t} en: ${coca}`);
});

test("interruptor de objetivos y desglose", async () => {
  await page.click("[data-r=desglose]");
  const desglose = limpio(await page.locator(".desglose").innerText());
  assert.ok(desglose.includes(`A lista ${$(casos.pedido.totales.compraLista)}`), desglose);
  await page.locator(".interruptor").click();
  const sin = limpio(await textoTotal());
  assert.notEqual(sin, TOTAL);
  assert.match(limpio(await page.locator(".objetivos-dif").innerText()), /ahorrás/);
  await page.locator(".interruptor").click();
  assert.equal(limpio(await textoTotal()), TOTAL);
});

test("el pedido no se pierde al recargar", async () => {
  await page.reload();
  assert.equal(limpio(await textoTotal()), TOTAL);
  assert.equal(await page.locator(".linea").count(), 7);
});

test("no hay scroll horizontal en el celular", async () => {
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ancho <= 0, `sobran ${ancho}px`);
});

test("buscador: alias de EAN muestra el producto principal una sola vez", async () => {
  await page.fill("#buscar", "7790895008085"); // alias por unidad de Coca-Cola 375 (código 118)
  const items = page.locator("#resultados li[data-ean]");
  assert.equal(await items.count(), 1);
  assert.equal(await items.first().getAttribute("data-ean"), "7790895002656");
  await page.fill("#buscar", "118");
  assert.equal(await page.locator("#resultados li[data-ean]").first().locator(".cod").innerText(), "118");
  await page.fill("#buscar", "");
});

test("exportar a Excel", async () => {
  const [descarga] = await Promise.all([page.waitForEvent("download"), page.click("[data-r=exportar]")]);
  const XLSX = await import("../node_modules/xlsx/xlsx.mjs");
  const filas = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(await descarga.path())).Sheets.Pedido, { header: 1, defval: "" });
  const cab = filas[3];
  assert.deepEqual(cab.slice(0, 3), ["Código", "EAN", "Producto"]);
  for (const c of ["Packs Sin acción", "Packs Mensual", "Packs FDS1", "Total packs", "A pagar"]) assert.ok(cab.includes(c), c);
  const coca = filas.find((f) => f[0] === productos.get(casos.lineas[0].ean).codigo);
  assert.equal(coca[cab.indexOf("Packs Sin acción")], 10);
  assert.equal(coca[cab.indexOf("Packs FDS1")], 10);
  assert.equal(coca[cab.indexOf("Total packs")], 20);
  assert.equal(typeof coca[1], "string");
  const total = filas.find((f) => f[2] === "TOTAL");
  const sinCosto = casos.pedido.lineas.filter((l) => productos.get(l.ean).listaPorPack == null).reduce((s, l) => s + l.packs, 0);
  assert.equal(total[cab.indexOf("Total packs")], casos.pedido.totales.packs + sinCosto); // calculados + sin costo
  assert.equal(Math.round(total[cab.indexOf("A pagar")]), Math.round(casos.pedido.totales.aPagar));
});

test("guardar en historial y empezar uno nuevo", async () => {
  await page.click("[data-r=archivar]");
  assert.equal(await page.locator(".linea").count(), 0);
  await page.click("[data-tab=historial]");
  const item = limpio(await page.locator(".hist-item").first().innerText());
  assert.ok(item.includes("Pedido de prueba") && item.includes(TOTAL), item);
  assert.match(await page.locator(".hist-mes h2").first().innerText(), /noviembre 2026/i);
});

test("actualización mensual: subir los dos Excel, revisar y confirmar", async () => {
  await page.click("[data-tab=pedido]");
  await cargarLinea({ ean: "7790895006418", accionId: null, packs: 2 });
  await page.click("[data-tab=actualizacion]");
  await page.setInputFiles("#f-lista", ruta("fuentes/LDP_REGIONALES_NOA_301126.xlsx"));
  await page.setInputFiles("#f-acciones", ruta("fuentes/EAN_ACCIONES_NOA_11-2026.xlsx"));
  await page.click("[data-u=leer]");
  const rev = limpio(await page.locator(".revision").innerText());
  assert.match(rev, /19 productos tienen acciones pero no figuran/);
  assert.match(rev, /6 productos figuran con dos EAN/);
  assert.match(rev, /pedido en curso/);
  await page.click("[data-u=confirmar]");
  assert.equal(await page.locator(".linea").count(), 0, "el pedido en curso pasa al historial");
  const datos = await page.evaluate(() => window.calculadora.estado.datos);
  assert.deepEqual(datos.productos, json("datos/productos.json"));
  assert.deepEqual(datos.acciones, json("datos/acciones.json"));
  assert.equal(await page.evaluate(() => window.calculadora.estado.historial.length), 2);
});

test("sin errores de JavaScript", () => assert.deepEqual(errores, []));
