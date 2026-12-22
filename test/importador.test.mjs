// Importar los dos Excel de fuentes/ reproduce los datos de datos/.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { calcularLinea } from "../referencia/calculo.mjs";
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

test("acciones con calculadora (hoja Base, diciembre 2026): lee el formato y verifica contra la calculadora", { skip: !existsSync(new URL("../fuentes/calculadora_DICIEMBRE_delfin.xlsx", import.meta.url)) }, () => {
  const par = JSON.parse(readFileSync(new URL("../datos/parametros.json", import.meta.url)));
  const r = importarExcel(XLSX, { archivoLista: leer("fuentes/LDP_REGIONALES_NOA_301126.xlsx"), archivoAcciones: leer("fuentes/calculadora_DICIEMBRE_delfin.xlsx"), categoriaPorMarca: par.categoriaPorMarca, reconocimiento: par.reconocimiento });
  assert.equal(r.datos.mes, "2026-12");
  assert.equal(r.datos.acciones.length, 255);
  assert.ok(r.datos.acciones.every((a) => a.reconocimiento === 0.8 || a.reconocimiento === 0.9));
  const tipos = r.avisos.map((a) => a.tipo);
  for (const t of ["reconocimientoDistinto", "unidadesCalculadora", "fechasRaras"]) assert.ok(tipos.includes(t), t);
  assert.ok(!tipos.includes("marcasNuevas"), "las marcas de productos solo en acciones se deducen de la descripción");
  // 331, FDS2 (Sda al 40%): el archivo con 6 unidades da NC = 16% del costo neto; la página, 16% de la lista por bulto.
  const a = r.datos.acciones.find((x) => x.periodo === "FDS2" && x.ean === "7790895006418");
  const p = r.datos.productos.find((x) => x.ean === "7790895006418");
  const P = { ...par, reconocimiento: { ...par.reconocimiento, [`${p.categoria}@${a.reconocimiento}`]: a.reconocimiento } };
  const res = calcularLinea({ producto: { ...p, categoria: `${p.categoria}@${a.reconocimiento}` }, accion: a, packs: 1, parametros: P });
  assert.ok(Math.abs(res.reconoceEmbotelladora / p.listaPorPack - 0.16) < 1e-12);
  // Monster en FDS2: el archivo reconoce 80% (Stills tiene 90%) y se usa el del archivo.
  const m = r.datos.acciones.find((x) => x.periodo === "FDS2" && /Monster Energy Green/.test(r.datos.productos.find((q) => q.ean === x.ean).descripcion));
  assert.equal(m.reconocimiento, 0.8);
});
