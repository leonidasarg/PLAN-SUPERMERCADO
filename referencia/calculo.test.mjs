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
