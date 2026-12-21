// Importar los dos Excel de fuentes/ reproduce los datos de datos/.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { importarExcel } from "../src/importador.mjs";

const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url));
const json = (p) => JSON.parse(leer(p));
const { categoriaPorMarca } = json("datos/parametros.json");
const r = importarExcel(XLSX, {
  archivoLista: leer("fuentes/LDP_REGIONALES_NOA_301126.xlsx"),
  archivoAcciones: leer("fuentes/EAN_ACCIONES_NOA_11-2026.xlsx"),
  categoriaPorMarca,
});

test("productos idénticos a datos/productos.json", () => assert.deepEqual(r.datos.productos, json("datos/productos.json")));
test("acciones idénticas a datos/acciones.json", () => assert.deepEqual(r.datos.acciones, json("datos/acciones.json")));
test("mes y vigencia", () => {
  assert.equal(r.datos.mes, "2026-11");
  assert.equal(r.datos.vigenciaLista, "2026-11-30");
});
test("avisos antes de confirmar", () => {
  const tipos = r.avisos.map((a) => a.tipo);
  assert.ok(tipos.includes("sinPrecio"));
  assert.equal(r.avisos.find((a) => a.tipo === "sinPrecio").items.length, 19);
  assert.equal(r.avisos.find((a) => a.tipo === "eanRepetidos").items.length, 6);
  assert.ok(tipos.includes("celdaCombinada"));
  assert.ok(!tipos.includes("marcasNuevas"));
});
test("marca nueva sin categoría genera aviso", () => {
  const { Rabieta, ...sinRabieta } = categoriaPorMarca;
  const r2 = importarExcel(XLSX, { archivoLista: leer("fuentes/LDP_REGIONALES_NOA_301126.xlsx"), archivoAcciones: leer("fuentes/EAN_ACCIONES_NOA_11-2026.xlsx"), categoriaPorMarca: sinRabieta });
  assert.deepEqual(r2.avisos.find((a) => a.tipo === "marcasNuevas").marcas, ["Rabieta"]);
});
