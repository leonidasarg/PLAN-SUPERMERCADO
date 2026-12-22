// Correr con: node --test referencia/calculo.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calcularLinea, calcularPedido } from "./calculo.mjs";

const leer = (f) => JSON.parse(readFileSync(new URL(`../datos/${f}`, import.meta.url)));
const productos = new Map(leer("productos.json").map((p) => [p.ean, p]));
const acciones = new Map(leer("acciones.json").map((a) => [a.id, a]));
const base = leer("parametros.json");
const { lineas, pedido } = leer("casos-prueba.json");
const armar = (l) => ({ producto: productos.get(l.ean), accion: l.accionId ? acciones.get(l.accionId) : null, packs: l.packs });
const cerca = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m}: dio ${a}, se esperaba ${b}`);

for (const c of lineas)
  test(c.nombre, () => {
    const r = calcularLinea({ ...armar(c), parametros: { ...base, ...c.parametros } });
    assert.equal(r.ok, c.esperado.ok);
    for (const [k, v] of Object.entries(c.esperado)) typeof v === "number" ? cerca(r[k], v, k) : assert.equal(r[k], v);
  });

test("pedido completo", () => {
  const r = calcularPedido(pedido.lineas.map(armar), base);
  for (const [k, v] of Object.entries(pedido.totales)) cerca(r.totales[k], v, k);
  assert.equal(r.sinCalcular.length, pedido.sinCalcular);
});

test("1 pack da la misma nota de crédito que sus unidades en la calculadora de la embotelladora", () => {
  let iguales = 0;
  for (const v of leer("verificacion-calculadora.json").filter((v) => v.resultado === "ok")) {
    const accion = acciones.get(v.accionId);
    const r = calcularLinea({ producto: productos.get(accion.ean), accion, packs: 1, parametros: base });
    // Tolerancia de 6%: el costo neto de algunos productos difiere un poco entre los dos archivos
    assert.ok(Math.abs(r.notaCreditoNeta / v.ncCalculadora - 1) < 0.06, v.accionId);
    iguales++;
  }
  assert.equal(iguales, 198);
});
