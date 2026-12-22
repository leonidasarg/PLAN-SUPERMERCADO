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
  // Primera línea (Coca-Cola 3 L FDS1): precio final por bulto, descuento y a pagar; sin costo por unidad.
  const e = casos.lineas[0].esperado;
  const coca = limpio(await page.locator(".linea").first().innerText());
  for (const t of [String(productos.get(casos.lineas[0].ean).codigo), $(e.precioPack), pct(e.descuentoTotal), $(e.aPagar)]) assert.ok(coca.includes(t), `falta ${t} en: ${coca}`);
  assert.ok(!coca.includes($(e.costoUnidad)), "no debe mostrar el costo por unidad");
  // Descuentos separados: lista, objetivos y acción (lo que reconoce la embotelladora).
  const dAccion = e.descuentoTotal - base.descuentoLista - base.extraObjetivos;
  const dto = await page.locator(".linea").first().locator(".l-dto b").allTextContents();
  assert.deepEqual(dto, [pct(base.descuentoLista), pct(base.extraObjetivos), pct(dAccion), pct(e.descuentoTotal)]);
  assert.ok(!(await page.locator("body").innerText()).includes("Costo u"));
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
  for (const c of ["Bultos Sin acción", "Bultos Mensual", "Bultos FDS1", "Total bultos", "A pagar"]) assert.ok(cab.includes(c), c);
  const coca = filas.find((f) => f[0] === productos.get(casos.lineas[0].ean).codigo);
  assert.equal(coca[cab.indexOf("Bultos Sin acción")], 10);
  assert.equal(coca[cab.indexOf("Bultos FDS1")], 10);
  assert.equal(coca[cab.indexOf("Total bultos")], 20);
  assert.equal(typeof coca[1], "string");
  const total = filas.find((f) => f[2] === "TOTAL");
  const sinCosto = casos.pedido.lineas.filter((l) => productos.get(l.ean).listaPorPack == null).reduce((s, l) => s + l.packs, 0);
  assert.equal(total[cab.indexOf("Total bultos")], casos.pedido.totales.packs + sinCosto); // calculados + sin costo
  assert.equal(Math.round(total[cab.indexOf("A pagar")]), Math.round(casos.pedido.totales.aPagar));
  // Hoja Detalle: una fila por línea con los descuentos separados.
  const det = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(await descarga.path())).Sheets.Detalle, { header: 1, defval: "" });
  const dc = det[0];
  const e = casos.lineas[0].esperado;
  const l1 = det.find((f) => f[1] === casos.lineas[0].ean && f[3].startsWith("FDS1"));
  assert.equal(det.length - 1, casos.pedido.lineas.length);
  assert.equal(l1[dc.indexOf(`Dto. ${pct(base.descuentoLista)}`)], base.descuentoLista);
  assert.equal(l1[dc.indexOf(`Dto. ${pct(base.extraObjetivos)} objetivos`)], base.extraObjetivos);
  assert.ok(Math.abs(l1[dc.indexOf("Dto. acción")] - (e.descuentoTotal - base.descuentoLista - base.extraObjetivos)) < 1e-4);
  assert.equal(Math.round(l1[dc.indexOf("Precio final x bulto")]), Math.round(e.precioPack));
});

test("exportar a PDF: reporte con precio final por bulto, sin costo por unidad", async () => {
  await page.evaluate(() => {
    window.__impresiones = 0;
    window.print = () => window.__impresiones++;
  });
  await page.click("[data-r=pdf]");
  assert.equal(await page.evaluate(() => window.__impresiones), 1);
  const rep = page.locator("#impresion");
  const texto = limpio(await rep.innerText().catch(() => "")) || limpio(await rep.evaluate((el) => el.textContent));
  for (const t of ["Precio final por bulto", TOTAL, $(casos.lineas[0].esperado.precioPack), "Sin costo en lista: no entra en el total"]) assert.ok(texto.includes(t), `falta ${t}`);
  assert.ok(!texto.includes($(casos.lineas[0].esperado.costoUnidad)));
  // Se genera un PDF real con el estilo de impresión (solo el reporte).
  await page.emulateMedia({ media: "print" });
  assert.ok(await rep.isVisible());
  assert.ok(!(await page.locator("#resumen").isVisible()));
  await page.emulateMedia({ media: "screen" });
  const ctxPdf = await browser.newContext();
  const pPdf = await ctxPdf.newPage();
  await pPdf.setContent(await page.content());
  const pdf = await pPdf.pdf({ format: "A4" });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 4).toString() === "%PDF");
  await ctxPdf.close();
});

test("guardar en historial y empezar uno nuevo", async () => {
  await page.click("[data-r=archivar]");
  assert.equal(await page.locator(".linea").count(), 0);
  await page.click("[data-tab=historial]");
  const item = limpio(await page.locator(".hist-item").first().innerText());
  assert.ok(item.includes("Pedido de prueba") && item.includes(TOTAL), item);
  assert.match(await page.locator(".hist-mes h2").first().innerText(), /noviembre 2026/i);
  // El pedido guardado conserva los descuentos de cada línea.
  await page.locator(".hist-item").first().locator("[data-hb=ver]").click();
  const tabla = limpio(await page.locator(".hist-item").first().locator("table").textContent());
  for (const t of [`Dto. ${pct(base.descuentoLista)}`, `Dto. ${pct(base.extraObjetivos)}`, "Dto. acción", "Dto. total", pct(casos.lineas[0].esperado.descuentoTotal - base.descuentoLista - base.extraObjetivos)]) assert.ok(tabla.includes(t), `falta ${t}`);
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

test("versión para Vercel: sin datos adentro; primer uso con parámetros e importación da el mismo total", async () => {
  const html = readFileSync(ruta("dist/vercel/index.html"), "utf8");
  // No trae precios ni condiciones comerciales.
  for (const p of casos.pedido.lineas) assert.ok(!html.includes(p.ean), `la versión web incluye el EAN ${p.ean}`);
  assert.ok(!html.includes('"Gaseosas":0.8') && !html.includes('"descuentoLista":0.06'));

  const ctx = await browser.newContext({ ...devices["iPhone 13"], acceptDownloads: true });
  // Sin internet en las pruebas: se sirve el mismo archivo del paquete npm; la integridad (SRI) se verifica igual.
  await ctx.route("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.mini.min.js", (r) =>
    r.fulfill({ body: readFileSync(ruta("node_modules/xlsx/dist/xlsx.mini.min.js")), contentType: "application/javascript", headers: { "access-control-allow-origin": "*" } })
  );
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.goto("file://" + ruta("dist/vercel/index.html"));
  assert.equal(await p.evaluate(() => typeof XLSX.writeFile), "function");
  assert.match(await p.locator(".inicio").innerText(), /Para empezar/);
  assert.ok(await p.locator("#buscar").isDisabled());

  // Parámetros
  await p.click(".inicio [data-ir=parametros]");
  const fijar = async (k, v) => p.locator(`[data-p="${k}"]`).fill(String(v * 100)).then(() => p.locator(`[data-p="${k}"]`).dispatchEvent("change"));
  await fijar("descuentoLista", base.descuentoLista);
  await fijar("extraObjetivos", base.extraObjetivos);
  for (const [c, v] of Object.entries(base.reconocimiento)) if (v != null) await fijar(`rec:${c}`, v);

  // Importación + categoría de cada marca nueva
  await p.click("[data-tab=actualizacion]");
  await p.setInputFiles("#f-lista", ruta("fuentes/LDP_REGIONALES_NOA_301126.xlsx"));
  await p.setInputFiles("#f-acciones", ruta("fuentes/EAN_ACCIONES_NOA_11-2026.xlsx"));
  await p.click("[data-u=leer]");
  assert.match(await p.locator(".revision").innerText(), /marcas nuevas sin categoría/);
  for (const [marca, cat] of Object.entries(base.categoriaPorMarca)) {
    const sel = p.locator(`select[data-marca="${marca}"]`);
    if (await sel.count()) await sel.selectOption(cat);
  }
  await p.click("[data-u=confirmar]");
  const est = await p.evaluate(() => window.calculadora.estado);
  assert.deepEqual(est.datos.productos, json("datos/productos.json"));
  assert.deepEqual(est.datos.acciones, json("datos/acciones.json"));
  assert.deepEqual(est.parametros.categoriaPorMarca, base.categoriaPorMarca);

  // Pedido de prueba
  await p.evaluate((ls) => {
    const S = window.calculadora.estado;
    S.pedido.lineas = ls.map((l, i) => ({ id: "t" + i, ...l }));
    localStorage.setItem("calcped.v1.pedido", JSON.stringify(S.pedido));
  }, casos.pedido.lineas);
  await p.reload();
  assert.equal(limpio(await p.locator("#total-a-pagar").innerText()), TOTAL);
  await p.click("[data-r=desglose]");
  const [d] = await Promise.all([p.waitForEvent("download"), p.click("[data-r=exportar]")]);
  assert.match(d.suggestedFilename(), /^pedido-2026-11-.*\.xlsx$/);
  assert.deepEqual(errs, []);
  await ctx.close();
});
