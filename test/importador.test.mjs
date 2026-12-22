// Importar los dos Excel de fuentes/ reproduce los datos de datos/.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { importarExcel } from "../src/importador.mjs";

const url = (p) => new URL(`../${p}`, import.meta.url);
const leer = (p) => readFileSync(url(p));
const json = (p) => JSON.parse(leer(p));
const { categoriaPorMarca, reconocimiento } = json("datos/parametros.json");
const productos = json("datos/productos.json");
const archivoLista = leer("fuentes/LDP_REGIONALES_NOA_301126.xlsx");
const archivoAcciones = leer("fuentes/calculadora_DICIEMBRE_delfin.xlsx");
const importar = (x = {}) => importarExcel(XLSX, { archivoLista, archivoAcciones, categoriaPorMarca, reconocimiento, previos: productos, ...x });
const r = importar();
const aviso = (res, tipo) => res.avisos.find((a) => a.tipo === tipo);

test("productos idénticos a datos/productos.json", () => assert.deepEqual(r.datos.productos, productos));
test("acciones idénticas a datos/acciones.json", () => assert.deepEqual(r.datos.acciones, json("datos/acciones.json")));
test("mes y vigencia", () => {
  assert.equal(r.datos.mes, "2026-12");
  assert.equal(r.datos.vigenciaLista, "2026-11-30");
});
test("avisos antes de confirmar", () => {
  assert.equal(aviso(r, "sinPrecio"), undefined);
  assert.equal(aviso(r, "costoEstimado").items.length, 17);
  assert.equal(aviso(r, "eanRepetidos").items.length, 6);
  assert.equal(aviso(r, "fechasCorregidas").items.length, 1);
  assert.equal(aviso(r, "marcasNuevas"), undefined);
});
test("sin costos previos, lo que no está en la lista queda sin costo", () => {
  assert.equal(aviso(importar({ previos: [] }), "sinPrecio").items.length, 17);
});
test("control contra la calculadora de la embotelladora", () => {
  const ver = json("datos/verificacion-calculadora.json");
  const n = (x) => ver.filter((v) => v.resultado === x).length;
  assert.equal(r.control.controladas, ver.length);
  assert.equal(r.control.coinciden, n("ok"));
  assert.equal(r.control.divideMal.length, n("divide mal el pack"));
  assert.equal(r.control.otroPorcentaje.length, n("% distinto"));
});
test("marca nueva sin categoría genera aviso", () => {
  const { Fanta, ...sinFanta } = categoriaPorMarca;
  assert.deepEqual(aviso(importar({ categoriaPorMarca: sinFanta }), "marcasNuevas").marcas, ["Fanta"]);
});
const nov = "fuentes/EAN_ACCIONES_NOA_11-2026.xlsx";
test("también lee el formato de noviembre (con sugerido y sin calculadora)", { skip: !existsSync(url(nov)) }, () => {
  const x = importar({ archivoAcciones: leer(nov), previos: [] });
  assert.equal(x.datos.mes, "2026-11");
  assert.equal(x.datos.acciones.length, 230);
  assert.ok(x.datos.acciones.every((a) => a.sugerido > 0 && a.descuento > 0 && a.desde && a.dinamica));
  assert.equal(aviso(x, "sinPrecio").items.length, 19);
  assert.equal(x.control.controladas, 0);
});
