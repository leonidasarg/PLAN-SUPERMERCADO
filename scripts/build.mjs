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
import { gunzipSync, brotliDecompressSync } from "node:zlib";
import * as XLSX from "../node_modules/xlsx/xlsx.mjs";
import { leerLibro, importarLista } from "../src/importador.mjs";

const raiz = new URL("../", import.meta.url);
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
  const productos = json("datos/productos.json");
  const acciones = json("datos/acciones.json");
  const parametros = json("datos/parametros.json");
  const mes = acciones.map((a) => a.desde).filter(Boolean).sort()[0].slice(0, 7);
  // La vigencia de la lista sale de la celda B3 del Excel de fuentes/.
  const archivoLista = readdirSync(new URL("fuentes/", raiz)).find((f) => /^LDP.*\.xlsx$/i.test(f));
  const vigenciaLista = importarLista(leerLibro(XLSX, readFileSync(new URL(`fuentes/${archivoLista}`, raiz)), "ARCA")).vigencia;
  return { datos: { id: `${mes}|${vigenciaLista}`, mes, vigenciaLista, importado: null, productos, acciones }, parametros };
}

/** Datos del mes desde CALCPED_DATOS (JSON comprimido, en base64; ver empaquetar-datos.mjs). */
function datosDeEntorno() {
  const v = process.env.CALCPED_DATOS;
  if (!v) return null;
  const [, control, br] = v.trim().match(/^br:([0-9a-f]{16}):(.+)$/s) ?? [];
  // El formato anterior era gzip, que verifica CRC solo; brotli no, por eso lleva control.
  const json = (br ? brotliDecompressSync(Buffer.from(br, "base64")) : gunzipSync(Buffer.from(v, "base64"))).toString("utf8");
  if (control && createHash("sha256").update(json).digest("hex").slice(0, 16) !== control) throw new Error("CALCPED_DATOS está dañado: no coincide el control.");
  const d = JSON.parse(json);
  console.log(`CALCPED_DATOS: ${d.productos.length} productos, ${d.acciones.length} acciones, mes ${d.mes}, sha256 ${createHash("sha256").update(json).digest("hex")}`);
  return { datos: { id: `${d.mes}|${d.vigenciaLista}`, mes: d.mes, vigenciaLista: d.vigenciaLista, importado: null, productos: d.productos, acciones: d.acciones }, parametros: d.parametros };
}

function armar({ web, fabrica }) {
  const partes = {
    "/*ESTILOS*/": leer("src/estilos.css"),
    "/*XLSX*/": web ? "" : xlsx,
    "/*CALCULO*/": sinExport(leer("referencia/calculo.mjs")),
    "/*IMPORTADOR*/": sinExport(leer("src/importador.mjs")),
    "/*DATOS*/": JSON.stringify({ ...fabrica, version: createHash("sha256").update(JSON.stringify(fabrica)).digest("hex").slice(0, 16) }),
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
