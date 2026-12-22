// Genera el valor de CALCPED_DATOS (variable de entorno cifrada de Vercel) a
// partir de datos/ y fuentes/. Uso: node scripts/empaquetar-datos.mjs > valor.txt
// Imprime el sha256 del JSON por stderr para compararlo con el log del build.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { leerLibro, importarLista } from "../src/importador.mjs";

const raiz = new URL("../", import.meta.url);
// Carpeta con productos.json y acciones.json del mes (por defecto datos/). Ej.: DATOS_DIR=datos/diciembre
const DIR = process.env.DATOS_DIR ?? "datos";
// Vigencia de la lista: la de VIGENCIA_LISTA si se da, si no la celda B3 del Excel de fuentes/.
const VIGENCIA = process.env.VIGENCIA_LISTA ?? null;
const json = (p) => JSON.parse(readFileSync(new URL(p, raiz)));
const productos = json(`${DIR}/productos.json`);
const acciones = json(`${DIR}/acciones.json`);
const parametros = json("datos/parametros.json");
const mes = acciones.map((a) => a.desde).filter(Boolean).sort()[0].slice(0, 7);
const archivoLista = readdirSync(new URL("fuentes/", raiz)).find((f) => /^LDP.*\.xlsx$/i.test(f));
const vigenciaLista = VIGENCIA ?? importarLista(leerLibro(XLSX, readFileSync(new URL(`fuentes/${archivoLista}`, raiz)), "ARCA")).vigencia;
// Pedidos para sumar al historial del navegador (opcional): ${DIR}/historial.json
const historial = existsSync(new URL(`${DIR}/historial.json`, raiz)) ? json(`${DIR}/historial.json`) : [];
const texto = JSON.stringify({ mes, vigenciaLista, productos, acciones, parametros, historial });
process.stderr.write(`sha256 ${createHash("sha256").update(texto).digest("hex")} · ${productos.length} productos · ${acciones.length} acciones · ${historial.length} pedidos de historial\n`);
process.stdout.write(gzipSync(texto, { level: 9 }).toString("base64"));
