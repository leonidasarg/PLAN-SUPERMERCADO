// Arma dist/calculadora-pedidos.html: un solo archivo, sin conexión a internet,
// con la librería de Excel, el cálculo de referencia, el importador y los datos
// del mes adentro. Uso: node scripts/build.mjs
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { leerLibro, importarLista } from "../src/importador.mjs";

const raiz = new URL("../", import.meta.url);
const leer = (p) => readFileSync(new URL(p, raiz), "utf8");
const json = (p) => JSON.parse(leer(p));

// Saca los `export` para poder pegar los módulos en un <script> común.
const sinExport = (src) => src.replace(/^export\s+(?=(async\s+)?function|const|let|class)/gm, "");
// Que nada cierre el <script> antes de tiempo.
const seguro = (src) => src.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const productos = json("datos/productos.json");
const acciones = json("datos/acciones.json");
const parametros = json("datos/parametros.json");
const mes = acciones.map((a) => a.desde).filter(Boolean).sort()[0].slice(0, 7);
// La vigencia de la lista sale de la celda B3 del Excel de fuentes/.
const archivoLista = readdirSync(new URL("fuentes/", raiz)).find((f) => /^LDP.*\.xlsx$/i.test(f));
const vigenciaLista = importarLista(leerLibro(XLSX, readFileSync(new URL(`fuentes/${archivoLista}`, raiz)), "ARCA")).vigencia;
const FABRICA = { datos: { id: `${mes}|${vigenciaLista}`, mes, vigenciaLista, importado: null, productos, acciones }, parametros };

const partes = {
  "/*ESTILOS*/": leer("src/estilos.css"),
  "/*XLSX*/": leer("node_modules/xlsx/dist/xlsx.mini.min.js"),
  "/*CALCULO*/": sinExport(leer("referencia/calculo.mjs")),
  "/*IMPORTADOR*/": sinExport(leer("src/importador.mjs")),
  "/*DATOS*/": JSON.stringify(FABRICA),
  "/*APP*/": leer("src/app.js"),
};

let html = leer("src/plantilla.html");
for (const [marca, contenido] of Object.entries(partes)) {
  if (!html.includes(marca)) throw new Error(`Falta ${marca} en la plantilla`);
  html = html.replace(marca, () => (marca === "/*ESTILOS*/" ? contenido : seguro(contenido)));
}
mkdirSync(new URL("dist/", raiz), { recursive: true });
const salida = new URL("dist/calculadora-pedidos.html", raiz);
writeFileSync(salida, html);
console.log(`OK ${salida.pathname} (${(html.length / 1024).toFixed(0)} KB)`);
