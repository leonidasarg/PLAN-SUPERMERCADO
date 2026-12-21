// Importador mensual: lee los dos Excel (lista de precios y acciones) y arma
// productos y acciones con el mismo formato que datos/*.json.
// Sin dependencias propias: recibe la librería XLSX (SheetJS) como parámetro,
// así corre igual en el navegador y en Node.

const ORDEN_PERIODOS = ["Mensual", "FDS1", "FDS2", "FDS3", "FDS4", "FDS5"];

const texto = (v) => (v == null ? null : String(v).replace(/\s+/g, " ").trim() || null);
const redondear = (n, dec) => Math.round(n * 10 ** dec) / 10 ** dec;

/** El EAN puede venir como número o como texto: siempre se guarda como texto. */
export function normalizarEan(v) {
  if (v == null) return null;
  let s = typeof v === "number" ? v.toFixed(0) : String(v).trim();
  s = s.replace(/\.0+$/, "").replace(/\s+/g, "");
  return s || null;
}

function numero(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/\$/g, "").replace(/\s/g, "");
  // "1.234,56" (es-AR) o "1234.56"
  const n = /,\d+$/.test(s) ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return Number.isFinite(n) ? n : null;
}

function entero(v) {
  const n = numero(v);
  return n == null ? null : Math.round(n);
}

/** Fecha de Excel (número de serie, Date o texto dd/mm/aaaa) a "aaaa-mm-dd". */
export function fechaISO(v) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * Convierte una hoja de SheetJS en una matriz de valores. Las celdas
 * combinadas quedan con el valor solo en la de arriba a la izquierda (así
 * las lee Excel); la lista de combinadas se devuelve aparte para avisar.
 */
export function hojaAFilas(XLSX, hoja) {
  const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true, defval: null, blankrows: true });
  return { filas, combinadas: hoja["!merges"] || [] };
}

export function leerLibro(XLSX, datos, nombreHoja) {
  const libro = XLSX.read(datos, { type: datos instanceof ArrayBuffer ? "array" : "buffer", cellDates: false });
  const hoja = libro.Sheets[nombreHoja];
  if (!hoja) throw new Error(`No encontré la hoja "${nombreHoja}". Hojas del archivo: ${libro.SheetNames.join(", ")}`);
  return hojaAFilas(XLSX, hoja);
}

/** Lista de precios, hoja ARCA: encabezados en la fila 6, datos desde la 7. */
export function importarLista({ filas }) {
  const vigencia = fechaISO(filas[2]?.[1]);
  const filasProductos = [];
  for (let i = 6; i < filas.length; i++) {
    const f = filas[i] || [];
    const ean = normalizarEan(f[0]);
    if (!ean) continue;
    filasProductos.push({
      fila: i + 1,
      ean,
      codigo: entero(f[1]),
      descripcion: texto(f[9]),
      marca: texto(f[4]),
      envase: texto(f[7]),
      tamanoMl: numero(f[8]),
      unidadesPorPack: entero(f[10]),
      listaPorPack: numero(f[15]),
      sugeridoLista: numero(f[20]),
    });
  }
  return { vigencia, filasProductos };
}

/** Acciones, hoja Hoja1: encabezados en la fila 1. */
export function importarAcciones({ filas, combinadas = [] }) {
  const filasAcciones = [];
  // Celdas combinadas en Dinámica (columna I): el texto queda solo en la primera fila.
  const combinadasDinamica = combinadas
    .filter((m) => m.s.c <= 8 && m.e.c >= 8 && m.e.r > m.s.r)
    .map((m) => ({ desde: m.s.r + 1, hasta: m.e.r + 1, texto: texto(filas[m.s.r]?.[8]) }));
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i] || [];
    const ean = normalizarEan(f[4]);
    if (!ean) continue;
    const j = numero(f[9]);
    const descuento = j == null ? null : redondear(Math.abs(j), 10); // J viene negativo: −0,25
    const din = typeof f[8] === "string" ? texto(f[8]) : null; // vacía o número → se arma desde J
    filasAcciones.push({
      fila: i + 1,
      periodo: texto(f[0]),
      region: texto(f[1]),
      desde: fechaISO(f[2]),
      hasta: fechaISO(f[3]),
      ean,
      marca: texto(f[5]),
      tamanoMl: numero(f[6]),
      descripcion: texto(f[7]),
      dinamica: din ?? (descuento == null ? null : `${Math.round(descuento * 100)}% Dcto`),
      descuento,
      sugerido: numero(f[10]),
    });
  }
  return { filasAcciones, combinadasDinamica };
}

/**
 * Cruza lista y acciones por EAN y arma los datos del mes, con avisos para
 * revisar antes de confirmar.
 */
export function armarDatos({ lista, acciones, categoriaPorMarca }) {
  const avisos = [];
  const productos = [];
  const porEan = new Map();
  const repetidosLista = [];

  for (const f of lista.filasProductos) {
    if (porEan.has(f.ean)) {
      repetidosLista.push(f);
      continue;
    }
    const p = {
      ean: f.ean,
      codigo: f.codigo,
      descripcion: f.descripcion,
      marca: f.marca,
      categoria: categoriaPorMarca[f.marca] ?? null,
      envase: f.envase,
      tamanoMl: f.tamanoMl,
      unidadesPorPack: f.unidadesPorPack,
      listaPorPack: f.listaPorPack == null ? null : redondear(f.listaPorPack, 6),
      sugeridoLista: f.sugeridoLista,
      duplicadoDe: null,
    };
    porEan.set(p.ean, p);
    productos.push(p);
  }

  // Mismo código y mismo precio por pack: el producto figura por unidad y por pack.
  // Queda como principal el que tiene más unidades por pack; el otro es alias.
  const porCodigo = new Map();
  for (const p of productos) if (p.codigo != null) (porCodigo.get(p.codigo) ?? porCodigo.set(p.codigo, []).get(p.codigo)).push(p);
  const duplicados = [];
  for (const grupo of porCodigo.values()) {
    if (grupo.length < 2) continue;
    const principal = [...grupo].sort((a, b) => (b.unidadesPorPack ?? 0) - (a.unidadesPorPack ?? 0))[0];
    for (const p of grupo) {
      if (p === principal) continue;
      if (p.listaPorPack != null && principal.listaPorPack != null && Math.abs(p.listaPorPack - principal.listaPorPack) < 0.01) {
        p.duplicadoDe = principal.ean;
        duplicados.push({ alias: p, principal });
      } else {
        avisos.push({ tipo: "codigoRepetido", nivel: "alerta", texto: `El código ${p.codigo} figura en dos productos con precios distintos: ${principal.descripcion} y ${p.descripcion}.` });
      }
    }
  }

  // Acciones
  const accionesOut = [];
  const ids = new Set();
  const sinPrecio = new Map();
  const descuentoRaro = [];
  for (const f of acciones.filasAcciones) {
    let p = porEan.get(f.ean);
    if (!p) {
      p = {
        ean: f.ean,
        codigo: null,
        descripcion: f.descripcion,
        marca: f.marca,
        categoria: categoriaPorMarca[f.marca] ?? null,
        envase: null,
        tamanoMl: f.tamanoMl,
        unidadesPorPack: null,
        listaPorPack: null,
        sugeridoLista: null,
        duplicadoDe: null,
      };
      porEan.set(p.ean, p);
      productos.push(p);
    }
    if (p.listaPorPack == null) sinPrecio.set(p.ean, p);
    if (f.descuento == null || f.descuento < 0 || f.descuento >= 1) descuentoRaro.push(f);

    let id = `${f.periodo}-${f.ean}`;
    for (let n = 2; ids.has(id); n++) id = `${f.periodo}-${f.ean}-${n}`;
    ids.add(id);
    accionesOut.push({
      id,
      periodo: f.periodo,
      region: f.region,
      desde: f.desde,
      hasta: f.hasta,
      ean: f.ean,
      dinamica: f.dinamica,
      descuento: f.descuento,
      sugerido: f.sugerido,
    });
  }

  // Avisos
  if (sinPrecio.size)
    avisos.push({
      tipo: "sinPrecio",
      nivel: "alerta",
      texto: `${sinPrecio.size} productos tienen acciones pero no figuran en la lista de precios. Se van a mostrar como "Sin costo en lista" y quedan fuera del total.`,
      items: [...sinPrecio.values()].map((p) => `${p.ean} · ${p.descripcion}`),
    });
  const marcasSinCategoria = [...new Set(productos.filter((p) => p.categoria == null).map((p) => p.marca ?? "(sin marca)"))];
  if (marcasSinCategoria.length)
    avisos.push({
      tipo: "marcasNuevas",
      nivel: "alerta",
      texto: `${marcasSinCategoria.length} marcas nuevas sin categoría. Asignales una categoría antes de confirmar: sin categoría no se calcula el % que reconoce la embotelladora.`,
      marcas: marcasSinCategoria,
    });
  if (duplicados.length)
    avisos.push({
      tipo: "eanRepetidos",
      nivel: "info",
      texto: `${duplicados.length} productos figuran con dos EAN (por unidad y por pack, mismo código y precio). En el buscador se muestra uno solo y el otro EAN se acepta como alias.`,
      items: duplicados.map((d) => `${d.principal.codigo} · ${d.principal.descripcion}: ${d.principal.ean} y ${d.alias.ean}`),
    });
  if (repetidosLista.length)
    avisos.push({
      tipo: "eanRepetidoLista",
      nivel: "alerta",
      texto: `${repetidosLista.length} filas de la lista repiten un EAN ya cargado. Se tomó la primera aparición.`,
      items: repetidosLista.map((f) => `Fila ${f.fila} · ${f.ean} · ${f.descripcion}`),
    });
  if (descuentoRaro.length)
    avisos.push({
      tipo: "descuentoRaro",
      nivel: "alerta",
      texto: `${descuentoRaro.length} acciones tienen un descuento vacío o fuera de rango en la columna J.`,
      items: descuentoRaro.map((f) => `Fila ${f.fila} · ${f.periodo} · ${f.descripcion}: ${f.descuento}`),
    });

  for (const c of acciones.combinadasDinamica ?? [])
    avisos.push({
      tipo: "celdaCombinada",
      nivel: "info",
      texto: `Dinámica combinada en las filas ${c.desde} a ${c.hasta}: "${c.texto}". Las filas siguientes a la primera muestran el descuento de la columna J.`,
    });

  const meses = [...new Set(accionesOut.map((a) => a.desde?.slice(0, 7)).filter(Boolean))].sort();
  const mes = meses[0] ?? lista.vigencia?.slice(0, 7) ?? null;
  if (meses.length > 1) avisos.push({ tipo: "variosMeses", nivel: "alerta", texto: `Las acciones abarcan más de un mes (${meses.join(", ")}). Se toma ${mes}.` });
  if (lista.vigencia && mes && lista.vigencia.slice(0, 7) !== mes)
    avisos.push({ tipo: "mesDistinto", nivel: "info", texto: `La lista tiene vigencia ${lista.vigencia} y las acciones son de ${mes}. Algunos sugeridos pueden no coincidir entre los dos archivos.` });


  return {
    datos: {
      id: `${mes}|${lista.vigencia}`,
      mes,
      vigenciaLista: lista.vigencia,
      importado: null,
      productos,
      acciones: accionesOut,
    },
    avisos,
    resumen: {
      productosLista: lista.filasProductos.length - repetidosLista.length,
      productosSinPrecio: sinPrecio.size,
      acciones: accionesOut.length,
      aliases: duplicados.length,
    },
  };
}

/** Todo junto, a partir de los dos archivos. */
export function importarExcel(XLSX, { archivoLista, archivoAcciones, categoriaPorMarca }) {
  const lista = importarLista(leerLibro(XLSX, archivoLista, "ARCA"));
  const acciones = importarAcciones(leerLibro(XLSX, archivoAcciones, "Hoja1"));
  if (!lista.filasProductos.length) throw new Error("La lista de precios no tiene productos desde la fila 7 de la hoja ARCA.");
  if (!acciones.filasAcciones.length) throw new Error("El archivo de acciones no tiene filas en la hoja Hoja1.");
  return armarDatos({ lista, acciones, categoriaPorMarca });
}
