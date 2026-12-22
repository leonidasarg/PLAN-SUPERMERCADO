// Genera el valor de CALCPED_DATOS (variable de entorno cifrada de Vercel) a
// partir de datos/ y fuentes/. Uso: node scripts/empaquetar-datos.mjs > valor.txt
// Imprime el sha256 del JSON por stderr para compararlo con el log del build.
import { readFileSync, readdirSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";
import { createHash } from "node:crypto";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { leerLibro, importarLista } from "../src/importador.mjs";

const raiz = new URL("../", import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, raiz)));
const productos = json("datos/productos.json");
const acciones = json("datos/acciones.json");
const parametros = json("datos/parametros.json");
const mes = acciones.map((a) => a.desde).filter(Boolean).sort()[0].slice(0, 7);
const archivoLista = readdirSync(new URL("fuentes/", raiz)).find((f) => /^LDP.*\.xlsx$/i.test(f));
const vigenciaLista = importarLista(leerLibro(XLSX, readFileSync(new URL(`fuentes/${archivoLista}`, raiz)), "ARCA")).vigencia;
const texto = JSON.stringify({ mes, vigenciaLista, productos, acciones, parametros });
const sha = createHash("sha256").update(texto).digest("hex");
process.stderr.write(`sha256 ${sha} · ${productos.length} productos · ${acciones.length} acciones\n`);
// br:<control>:<base64>. El build recalcula el control y falla si el valor llegó mal copiado.
const br = brotliCompressSync(texto, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT } });
process.stdout.write(`br:${sha.slice(0, 16)}:${br.toString("base64")}`);
