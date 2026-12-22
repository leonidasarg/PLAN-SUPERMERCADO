// Arma la página. Uso: node scripts/build.mjs
//
// Dos salidas:
//  - dist/calculadora-pedidos.html: todo adentro (librería de Excel, cálculo,
//    importador y los datos del mes). Anda sin internet. Solo se arma si están
//    datos/ y fuentes/ (no están en el repo: son datos comerciales).
//  - dist/vercel/index.html: para publicar en Vercel. Los datos del mes NO salen
//    del repo (es público): vienen de la variable de entorno CALCPED_DATOS
//    (cifrada en Vercel; se genera con scripts/empaquetar-datos.mjs). Sin esa
//    variable la página sale vacía y se cargan desde Actualización y Parámetros.
//    La librería de Excel se baja de jsDelivr con integridad verificada (SRI).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { leerLibro, importarLista } from "../src/importador.mjs";

const raiz = new URL("../", import.meta.url);
// Carpeta con productos.json y acciones.json del mes (por defecto datos/). Ej.: DATOS_DIR=datos/diciembre
const DIR = process.env.DATOS_DIR ?? "datos";
// Vigencia de la lista: la de VIGENCIA_LISTA si se da, si no la celda B3 del Excel de fuentes/.
const VIGENCIA = process.env.VIGENCIA_LISTA ?? null;
const leer = (p) => readFileSync(new URL(p, raiz), "utf8");
const json = (p) => JSON.parse(leer(p));
const existe = (p) => existsSync(new URL(p, raiz));

// Saca los `export` para poder pegar los módulos en un <script> común.
const sinExport = (src) => src.replace(/^export\s+(?=(async\s+)?function|const|let|class)/gm, "");
// Que nada cierre el <script> antes de tiempo.
const seguro = (src) => src.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const xlsx = leer("node_modules/xlsx/dist/xlsx.mini.min.js");

// Sin datos: categorías vacías y porcentajes sin definir; se cargan en la página.
const SIN_DATOS = {
  datos: { id: "sin-datos", mes: null, vigenciaLista: null, importado: null, productos: [], acciones: [] },
  parametros: {
    descuentoLista: null,
    extraObjetivos: null,
    llegaAObjetivos: true,
    modo: "sumados",
    precioGondola: "acciones",
    reconocimiento: { Gaseosas: null, Stills: null, Cervezas: null },
    categoriaPorMarca: {},
  },
};

function datosDelMes() {
  const productos = json(`${DIR}/productos.json`);
  const acciones = json(`${DIR}/acciones.json`);
  const parametros = json("datos/parametros.json");
  const mes = acciones.map((a) => a.desde).filter(Boolean).sort()[0].slice(0, 7);
  // La vigencia de la lista sale de la celda B3 del Excel de fuentes/.
  const archivoLista = readdirSync(new URL("fuentes/", raiz)).find((f) => /^LDP.*\.xlsx$/i.test(f));
  const vigenciaLista = VIGENCIA ?? importarLista(leerLibro(XLSX, readFileSync(new URL(`fuentes/${archivoLista}`, raiz)), "ARCA")).vigencia;
  const historial = existe(`${DIR}/historial.json`) ? json(`${DIR}/historial.json`) : [];
  return { datos: { id: `${mes}|${vigenciaLista}`, mes, vigenciaLista, importado: null, productos, acciones }, parametros, historial };
}

/**
 * El valor puede venir partido en CALCPED_DATOS_1, _2, … (cada pedazo "sha8:texto", con los 8 primeros
 * hex del sha256 del texto). Así, si un pedazo se daña al cargarlo, el log dice cuál.
 */
function valorDeEntorno() {
  if (!process.env.CALCPED_DATOS_1) return process.env.CALCPED_DATOS ?? null;
  const partes = [];
  let malos = [];
  for (let i = 1; process.env[`CALCPED_DATOS_${i}`]; i++) {
    const [sha, texto = ""] = process.env[`CALCPED_DATOS_${i}`].trim().split(":");
    const ok = createHash("sha256").update(texto).digest("hex").slice(0, 8) === sha;
    console.log(`CALCPED_DATOS_${i}: ${texto.length} caracteres, ${ok ? "OK" : "DAÑADO"}`);
    if (!ok) malos.push(i);
    partes.push(texto);
  }
  if (malos.length) throw new Error(`Pedazos dañados: ${malos.join(", ")}`);
  return partes.join("");
}

/** Datos del mes desde CALCPED_DATOS (JSON comprimido con gzip, en base64). */
function datosDeEntorno() {
  const v = valorDeEntorno();
  if (!v) return null;
  const json = gunzipSync(Buffer.from(v, "base64")).toString("utf8"); // gzip verifica CRC: si está dañado, falla
  const d = JSON.parse(json);
  console.log(`CALCPED_DATOS: ${d.productos.length} productos, ${d.acciones.length} acciones, ${(d.historial ?? []).length} pedidos de historial, mes ${d.mes}, sha256 ${createHash("sha256").update(json).digest("hex")}`);
  return { datos: { id: `${d.mes}|${d.vigenciaLista}`, mes: d.mes, vigenciaLista: d.vigenciaLista, importado: null, productos: d.productos, acciones: d.acciones }, parametros: d.parametros, historial: d.historial ?? [] };
}

function armar({ web, fabrica }) {
  const partes = {
    "/*ESTILOS*/": leer("src/estilos.css"),
    "/*XLSX*/": web ? "" : xlsx,
    "/*CALCULO*/": sinExport(leer("referencia/calculo.mjs")),
    "/*IMPORTADOR*/": sinExport(leer("src/importador.mjs")),
    "/*DATOS*/": JSON.stringify(fabrica),
    "/*APP*/": leer("src/app.js"),
  };
  let html = leer("src/plantilla.html");
  for (const [marca, contenido] of Object.entries(partes)) {
    if (!html.includes(marca)) throw new Error(`Falta ${marca} en la plantilla`);
    html = html.replace(marca, () => (marca === "/*ESTILOS*/" ? contenido : seguro(contenido)));
  }
  if (web) {
    const sri = "sha384-" + createHash("sha384").update(xlsx).digest("base64");
    const cdn = `<script src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.mini.min.js" integrity="${sri}" crossorigin="anonymous"></script>`;
    html = html.replace("<script>\n\n</script>", cdn);
  }
  return html;
}

const escribir = (ruta, contenido) => {
  const url = new URL(ruta, raiz);
  mkdirSync(new URL("./", url), { recursive: true });
  writeFileSync(url, contenido);
  console.log(`OK ${url.pathname} (${(contenido.length / 1024).toFixed(0)} KB)`);
};

if (existe("datos/productos.json") && existe("fuentes/")) escribir("dist/calculadora-pedidos.html", armar({ web: false, fabrica: datosDelMes() }));
else console.log("Sin datos/ y fuentes/: no se arma la versión local con datos.");
escribir("dist/vercel/index.html", armar({ web: true, fabrica: datosDeEntorno() ?? SIN_DATOS }));
