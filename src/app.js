// ---------------------------------------------------------------------------
// Calculadora de pedidos: interfaz. El cálculo es referencia/calculo.mjs, tal
// cual (calcularLinea / calcularPedido). Acá solo se arma, guarda y muestra.
// ---------------------------------------------------------------------------

const CLAVE = "calcped.v1";
// ORDEN_PERIODOS viene del importador.
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// --- Formatos (redondear solo al mostrar) ----------------------------------
const nf$ = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const nfPct = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const nfNum = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const $ = (n) => nf$.format(n);
const pct = (x) => `${nfPct.format(x * 100)}%`;
const num = (n) => nfNum.format(n);
const fechaCorta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");
const fechaLarga = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const nombreMes = (m) => (m ? `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : "—");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const copia = (o) => JSON.parse(JSON.stringify(o));

// --- Estado y guardado en el navegador -------------------------------------
function cargar(k, def) {
  try {
    const v = localStorage.getItem(`${CLAVE}.${k}`);
    return v == null ? def : JSON.parse(v);
  } catch {
    return def;
  }
}
function guardar(k, v) {
  try {
    localStorage.setItem(`${CLAVE}.${k}`, JSON.stringify(v));
  } catch (e) {
    avisar("No se pudo guardar en el navegador: " + e.message);
  }
}

const S = {
  datos: cargar("datos", null) ?? copia(FABRICA.datos),
  parametros: cargar("parametros", null) ?? copia(FABRICA.parametros),
  pedido: cargar("pedido", null),
  historial: cargar("historial", []),
  tab: "pedido",
  verDesglose: cargar("verDesglose", false),
  importacion: null,
};

function pedidoNuevo() {
  return { id: uid(), datosId: S.datos.id, mes: S.datos.mes, creado: new Date().toISOString(), lineas: [] };
}
// Un pedido nunca se mezcla con precios de otro mes: al cambiar de datos se
// archiva antes (reemplazarDatos). Si aun así no coincide, se empieza de cero.
if (!S.pedido || S.pedido.datosId !== S.datos.id) S.pedido = pedidoNuevo();
guardarTodo();

function guardarTodo() {
  guardar("datos", S.datos);
  guardar("parametros", S.parametros);
  guardar("pedido", S.pedido);
  guardar("historial", S.historial);
}

// --- Índices de datos -------------------------------------------------------
let IDX;
function indexar() {
  const porEan = new Map();
  const principal = new Map(); // ean (o alias) → producto principal
  const aliases = new Map(); // ean principal → [ean alias]
  for (const p of S.datos.productos) porEan.set(p.ean, p);
  for (const p of S.datos.productos) {
    if (p.duplicadoDe && porEan.has(p.duplicadoDe)) {
      principal.set(p.ean, porEan.get(p.duplicadoDe));
      aliases.set(p.duplicadoDe, [...(aliases.get(p.duplicadoDe) ?? []), p.ean]);
    } else principal.set(p.ean, p);
  }
  const accionPorId = new Map(S.datos.acciones.map((a) => [a.id, a]));
  const accionesPorEan = new Map();
  for (const a of S.datos.acciones) {
    const p = principal.get(a.ean);
    const clave = p ? p.ean : a.ean;
    accionesPorEan.set(clave, [...(accionesPorEan.get(clave) ?? []), a]);
  }
  for (const lista of accionesPorEan.values())
    lista.sort((a, b) => ORDEN_PERIODOS.indexOf(a.periodo) - ORDEN_PERIODOS.indexOf(b.periodo) || (a.desde ?? "").localeCompare(b.desde ?? ""));
  const visibles = S.datos.productos.filter((p) => !p.duplicadoDe || !porEan.has(p.duplicadoDe));
  const textoBusqueda = new Map(visibles.map((p) => [p.ean, normalizar(`${p.descripcion} ${p.marca} ${p.tamanoMl ?? ""}`)]));
  IDX = { porEan, principal, aliases, accionPorId, accionesPorEan, visibles, textoBusqueda };
}
indexar();

// Si la página trae precios y acciones de un mes más nuevo que los guardados en este navegador,
// se pasa a esos. El pedido en curso queda en el historial con los precios viejos.
let avisoMesNuevo = null;
if (FABRICA.datos.productos.length && FABRICA.datos.id !== S.datos.id && FABRICA.datos.mes > (S.datos.mes ?? "")) {
  for (const [marca, cat] of Object.entries(FABRICA.parametros.categoriaPorMarca ?? {})) if (!(marca in S.parametros.categoriaPorMarca)) S.parametros.categoriaPorMarca[marca] = cat;
  reemplazarDatos(copia(FABRICA.datos));
  avisoMesNuevo = `Se cargaron los precios y acciones de ${nombreMes(FABRICA.datos.mes)}.`;
}

// Pedidos que vienen con la página (por ejemplo, facturas ya cargadas): se suman una sola vez al historial.
// Si después se borran, no vuelven.
{
  const vistos = new Set(cargar("historialIncluido", []));
  const nuevos = (FABRICA.historial ?? []).filter((h) => !vistos.has(h.id) && !S.historial.some((x) => x.id === h.id));
  if (nuevos.length && S.datos.id === FABRICA.datos.id) {
    const snaps = nuevos.map((h) => ({
      id: h.id,
      nota: h.nota ?? "",
      cliente: h.cliente ?? "",
      fecha: h.fecha ?? null,
      mes: S.datos.mes,
      datosId: S.datos.id,
      vigenciaLista: S.datos.vigenciaLista,
      creado: h.fecha ?? new Date().toISOString(),
      guardado: h.fecha ?? new Date().toISOString(),
      parametros: copia(S.parametros),
      lineas: h.lineas.map((l, i) => {
        const base = IDX.principal.get(l.ean) ?? IDX.porEan.get(l.ean) ?? null;
        const prod = l.producto ? { ...(base ?? {}), ...l.producto } : base;
        const accion = l.accionId ? IDX.accionPorId.get(l.accionId) ?? null : null;
        const ent = armarEntrada(l, { producto: prod ? productoEfectivo(prod) : { ean: l.ean, listaPorPack: null }, accion });
        return { id: `${h.id}-${i}`, ean: l.ean, accionId: l.accionId ?? null, packs: l.packs, producto: copia(ent.producto), accion: ent.accion ? copia(ent.accion) : null };
      }),
    }));
    snaps.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    S.historial.unshift(...snaps);
    guardar("historial", S.historial);
    for (const h of nuevos) vistos.add(h.id);
    guardar("historialIncluido", [...vistos]);
    avisoMesNuevo = `${avisoMesNuevo ? avisoMesNuevo + " " : ""}Se sumaron ${snaps.length} pedidos al historial.`;
  }
}

/** El producto con la categoría que dicen los parámetros (se puede cambiar por marca). */
function productoEfectivo(p) {
  return { ...p, categoria: S.parametros.categoriaPorMarca[p.marca] ?? null };
}

/** Arma la entrada de calcularLinea. Una acción cargada con el EAN alias se aplica al producto principal. */
function armarEntrada(linea, datos = null) {
  const prod = datos ? datos.producto : IDX.principal.get(linea.ean) ?? IDX.porEan.get(linea.ean);
  let accion = datos ? datos.accion : linea.accionId ? IDX.accionPorId.get(linea.accionId) ?? null : null;
  if (accion && prod && accion.ean !== prod.ean) accion = { ...accion, ean: prod.ean };
  let producto = prod ? (datos ? prod : productoEfectivo(prod)) : { ean: linea.ean, listaPorPack: null };
  // La acción trae su propio % reconocido (calculadora de la embotelladora): se usa ese en vez del de la categoría.
  if (accion?.reconocimiento != null && producto.categoria && !String(producto.categoria).includes("@"))
    producto = { ...producto, categoria: `${producto.categoria}@${accion.reconocimiento}` };
  return { producto, accion, packs: linea.packs };
}

/** Parámetros para el cálculo: una categoría "Stills@0.8" reconoce el % que trae la acción (0,8). */
function paraCalculo(P) {
  return { ...P, reconocimiento: new Proxy(P.reconocimiento, { get: (t, k) => (typeof k === "string" && k.includes("@") ? Number(k.slice(k.indexOf("@") + 1)) : t[k]) }) };
}

function calcular(parametros = S.parametros, lineas = S.pedido.lineas) {
  return calcularPedido(lineas.map((l) => ({ ...armarEntrada(l), linea: l })), paraCalculo(parametros));
}

// --- Navegación ------------------------------------------------------------
document.querySelector(".pestanas").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (b) irA(b.dataset.tab);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ir]");
  if (b) irA(b.dataset.ir);
});
function irA(tab) {
  S.tab = tab;
  for (const b of document.querySelectorAll(".pestanas [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll("[data-tab-panel]")) s.hidden = s.dataset.tabPanel !== tab;
  render();
  window.scrollTo({ top: 0 });
}

const hayDatos = () => S.datos.productos.length > 0;
/** Parámetros base sin cargar (la versión web viene sin condiciones comerciales). */
function faltanParametros() {
  const f = [];
  if (S.parametros.descuentoLista == null) f.push("descuento de lista");
  if (S.parametros.extraObjetivos == null) f.push("extra por objetivos");
  return f;
}

function render() {
  document.getElementById("mes-actual").textContent = hayDatos() ? `Acciones ${nombreMes(S.datos.mes)} · Lista ${fechaLarga(S.datos.vigenciaLista)}` : "Sin datos cargados";
  inpBuscar.disabled = !hayDatos();
  if (S.tab === "pedido") {
    renderLineas();
    renderResumen();
  } else if (S.tab === "historial") renderHistorial();
  else if (S.tab === "actualizacion") renderActualizacion();
  else if (S.tab === "parametros") renderParametros();
}

let temporizadorAviso;
function avisar(msg) {
  const el = document.getElementById("aviso");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => (el.hidden = true), 2600);
}

// --- Buscador ---------------------------------------------------------------
const inpBuscar = document.getElementById("buscar");
const ulResultados = document.getElementById("resultados");
let resultados = [];

function buscar(q) {
  q = q.trim();
  if (!q) return [];
  const qn = normalizar(q);
  const soloDigitos = /^\d+$/.test(q);
  const out = [];
  for (const p of IDX.visibles) {
    let rango = null;
    const cod = p.codigo == null ? "" : String(p.codigo);
    const eans = [p.ean, ...(IDX.aliases.get(p.ean) ?? [])];
    if (soloDigitos) {
      if (cod === q) rango = 0;
      else if (eans.includes(q)) rango = 0;
      else if (cod.startsWith(q)) rango = 1 + cod.length / 100;
      else if (q.length >= 4 && eans.some((e) => e.includes(q))) rango = 3;
      else if (IDX.textoBusqueda.get(p.ean).includes(qn)) rango = 4;
    } else {
      const palabras = qn.split(/\s+/);
      const t = IDX.textoBusqueda.get(p.ean);
      if (palabras.every((w) => t.includes(w))) rango = t.startsWith(palabras[0]) ? 2 : 2.5;
    }
    if (rango != null) out.push({ p, rango });
  }
  out.sort((a, b) => a.rango - b.rango || (a.p.codigo ?? 1e9) - (b.p.codigo ?? 1e9));
  return out.slice(0, 40).map((x) => x.p);
}

function renderResultados() {
  resultados = buscar(inpBuscar.value);
  if (!inpBuscar.value.trim()) {
    ulResultados.hidden = true;
    return;
  }
  ulResultados.hidden = false;
  if (!resultados.length) {
    ulResultados.innerHTML = `<li class="vacio">No encontré productos con “${esc(inpBuscar.value)}”.</li>`;
    return;
  }
  ulResultados.innerHTML = resultados
    .map((p, i) => {
      const nAcc = IDX.accionesPorEan.get(p.ean)?.length ?? 0;
      return `<li role="option" data-ean="${esc(p.ean)}" class="${i === 0 ? "activo" : ""}">
        <span class="cod">${p.codigo ?? "—"}</span>
        <span class="desc">${esc(p.descripcion)}<small>${esc(p.ean)}${nAcc ? ` · ${nAcc} ${nAcc === 1 ? "acción" : "acciones"}` : ""}</small></span>
        <span class="precio">${p.listaPorPack == null ? '<em class="sin-costo">Sin costo en lista</em>' : $(p.listaPorPack)}</span>
      </li>`;
    })
    .join("");
}

inpBuscar.addEventListener("input", renderResultados);
inpBuscar.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && resultados[0]) {
    e.preventDefault();
    abrirEleccion(resultados[0].ean);
  } else if (e.key === "Escape") {
    inpBuscar.value = "";
    renderResultados();
  }
});
ulResultados.addEventListener("click", (e) => {
  const li = e.target.closest("[data-ean]");
  if (li) abrirEleccion(li.dataset.ean);
});

// --- Elegir acción y bultos --------------------------------------------------
const dlg = document.getElementById("elegir");
let eleccion = null;

function opcionesDe(p) {
  return [null, ...(IDX.accionesPorEan.get(p.ean) ?? [])];
}

/** Descuento de una línea separado en lista (6%), objetivos (4%) y acción (lo que reconoce la embotelladora). */
function desgloseDto(res, P) {
  const lista = P.descuentoLista ?? 0;
  const obj = P.llegaAObjetivos ? P.extraObjetivos ?? 0 : 0;
  const acc = res.descuentoTotal - lista - obj;
  return { lista, obj, accion: Math.abs(acc) < 1e-9 ? 0 : acc, total: res.descuentoTotal };
}
const filaDto = (d) => [d.lista, d.obj, d.accion, d.total].map((x) => `<td class="n">${pct(x)}</td>`).join("");
const celdasDto = (d) => `<span class="d-grupo"><b class="d-lista">${pct(d.lista)}</b><b class="d-obj">${pct(d.obj)}</b><b class="d-acc">${pct(d.accion)}</b><b class="d-tot">${pct(d.total)}</b></span>`;

function etiquetaAccion(a) {
  if (!a) return "Sin acción";
  return `${a.periodo} · ${a.dinamica}`;
}

function abrirEleccion(ean, lineaId = null) {
  const p = IDX.principal.get(ean) ?? IDX.porEan.get(ean);
  if (!p) return;
  const linea = lineaId ? S.pedido.lineas.find((l) => l.id === lineaId) : null;
  eleccion = { ean: p.ean, accionId: linea ? linea.accionId : null, packs: linea ? linea.packs : 1, lineaId };
  if (!linea) {
    // Por defecto, la primera acción vigente si hay; si no, sin acción.
    const acc = IDX.accionesPorEan.get(p.ean) ?? [];
    eleccion.accionId = acc[0]?.id ?? null;
  }
  renderEleccion();
  if (!dlg.open) dlg.showModal();
  setTimeout(() => dlg.querySelector("#packs")?.select(), 30);
}

function renderEleccion() {
  const p = IDX.porEan.get(eleccion.ean);
  const pe = productoEfectivo(p);
  const filas = opcionesDe(p)
    .map((a) => {
      const r = calcularLinea({ ...armarEntrada({ ean: p.ean, accionId: a?.id ?? null, packs: 1 }), parametros: paraCalculo(S.parametros) });
      const id = a?.id ?? "";
      const sel = (eleccion.accionId ?? "") === id;
      const detalle = a
        ? `<span class="acc-fechas">${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}${a.region && a.region !== "Todas" ? ` · ${esc(a.region)}` : ""}${a.ean !== p.ean ? ` · EAN ${esc(a.ean)}` : ""}</span>`
        : `<span class="acc-fechas">Solo descuento de lista${S.parametros.llegaAObjetivos ? " y objetivos" : ""}</span>`;
      const precio = r.ok
        ? `<span class="acc-precio">${$(r.precioPack)}<small>${pct(r.descuentoTotal)} de descuento · por bulto</small></span>`
        : `<span class="acc-precio"><em class="sin-costo">${esc(r.motivo)}</em></span>`;
      return `<label class="opcion ${sel ? "elegida" : ""}">
        <input type="radio" name="accion" value="${esc(id)}" ${sel ? "checked" : ""}>
        <span class="acc-txt">
          ${a ? `<span class="chip chip-${esc(a.periodo)}">${esc(a.periodo)}</span>` : '<span class="chip">Sin acción</span>'}
          ${a ? `<strong>${esc(a.dinamica)}</strong>` : ""}
          ${detalle}
        </span>
        ${precio}
      </label>`;
    })
    .join("");

  const sinCosto = p.listaPorPack == null;
  dlg.innerHTML = `
    <form method="dialog" class="hoja-cuerpo" id="form-eleccion">
      <header class="hoja-cab">
        <div>
          <p class="cod-grande">${p.codigo ?? "Sin código"}</p>
          <h2 id="elegir-titulo">${esc(p.descripcion)}</h2>
          <p class="meta">EAN ${esc(p.ean)}${(IDX.aliases.get(p.ean) ?? []).map((e) => ` · alias ${esc(e)}`).join("")}
            ${p.unidadesPorPack ? ` · ${p.unidadesPorPack} u. por bulto` : ""}
            ${pe.categoria ? ` · ${esc(pe.categoria)}` : ""}</p>
          <p class="meta">${sinCosto ? '<em class="sin-costo">Sin costo en lista</em> — se puede cargar, pero no entra en el total.' : `Lista ${$(p.listaPorPack)} por bulto`}</p>
        </div>
        <button type="button" class="cerrar" data-cerrar aria-label="Cerrar">✕</button>
      </header>
      <fieldset class="opciones">
        <legend>Acción</legend>
        ${filas}
      </fieldset>
      <div class="hoja-pie">
        <div class="stepper" role="group" aria-label="Bultos">
          <button type="button" data-paso="-1" aria-label="Un bulto menos">−</button>
          <input id="packs" name="packs" type="number" inputmode="numeric" min="1" step="1" value="${eleccion.packs}" aria-label="Bultos">
          <button type="button" data-paso="1" aria-label="Un bulto más">+</button>
        </div>
        <button type="submit" class="primario" id="btn-agregar">${eleccion.lineaId ? "Guardar cambios" : "Agregar al pedido"}</button>
      </div>
      <p class="hoja-total" id="hoja-total"></p>
    </form>`;
  actualizarTotalEleccion();
}

function actualizarTotalEleccion() {
  const el = dlg.querySelector("#hoja-total");
  if (!el) return;
  const r = calcularLinea({ ...armarEntrada({ ean: eleccion.ean, accionId: eleccion.accionId, packs: eleccion.packs }), parametros: paraCalculo(S.parametros) });
  el.innerHTML = r.ok ? `${num(eleccion.packs)} ${eleccion.packs === 1 ? "bulto" : "bultos"} · a pagar <strong>${$(r.aPagar)}</strong>` : `<em class="sin-costo">${esc(r.motivo)}: no entra en el total</em>`;
}

dlg.addEventListener("change", (e) => {
  if (e.target.name === "accion") {
    eleccion.accionId = e.target.value || null;
    for (const l of dlg.querySelectorAll(".opcion")) l.classList.toggle("elegida", l.querySelector("input").checked);
    actualizarTotalEleccion();
  }
});
dlg.addEventListener("input", (e) => {
  if (e.target.id === "packs") {
    eleccion.packs = Math.max(0, Math.floor(Number(e.target.value) || 0));
    actualizarTotalEleccion();
  }
});
dlg.addEventListener("click", (e) => {
  if (e.target === dlg || e.target.closest("[data-cerrar]")) return dlg.close();
  const paso = e.target.closest("[data-paso]");
  if (paso) {
    eleccion.packs = Math.max(1, (eleccion.packs || 0) + Number(paso.dataset.paso));
    dlg.querySelector("#packs").value = eleccion.packs;
    actualizarTotalEleccion();
  }
});
dlg.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!(eleccion.packs > 0)) {
    avisar("Cargá al menos 1 bulto.");
    return;
  }
  const p = IDX.porEan.get(eleccion.ean);
  if (eleccion.lineaId) {
    const l = S.pedido.lineas.find((x) => x.id === eleccion.lineaId);
    Object.assign(l, { accionId: eleccion.accionId, packs: eleccion.packs });
    avisar("Línea actualizada");
  } else {
    const igual = S.pedido.lineas.find((l) => l.ean === eleccion.ean && (l.accionId ?? null) === (eleccion.accionId ?? null));
    if (igual) {
      igual.packs += eleccion.packs;
      avisar(`Sumados ${eleccion.packs} bultos a la línea existente (${igual.packs} en total)`);
    } else {
      S.pedido.lineas.push({ id: uid(), ean: eleccion.ean, accionId: eleccion.accionId, packs: eleccion.packs });
      avisar(`Agregado: ${p.codigo ?? ""} ${p.descripcion}`);
    }
  }
  guardar("pedido", S.pedido);
  dlg.close();
  inpBuscar.value = "";
  renderResultados();
  render();
  inpBuscar.focus({ preventScroll: true });
});

// --- Líneas del pedido -------------------------------------------------------
function renderLineas() {
  const cont = document.getElementById("lineas");
  const r = calcular();
  if (!hayDatos()) {
    const faltan = faltanParametros();
    cont.innerHTML = `<div class="tarjeta inicio">
      <h2>Para empezar</h2>
      <p>La página no trae precios: se cargan una vez en este dispositivo y quedan guardados en el navegador.</p>
      <ol>
        <li><button type="button" class="enlace" data-ir="parametros">Parámetros</button>: cargá el descuento de lista, el extra por objetivos y el % que reconoce la embotelladora.${faltan.length ? ` <strong>Falta: ${esc(faltan.join(" y "))}.</strong>` : " ✓"}</li>
        <li><button type="button" class="enlace" data-ir="actualizacion">Actualización</button>: subí la lista de precios y las acciones del mes (los dos Excel) y asigná la categoría de cada marca.</li>
      </ol>
    </div>`;
    return;
  }
  if (!r.detalle.length) {
    cont.innerHTML = `<div class="vacio-grande">
      <p><strong>El pedido está vacío.</strong></p>
      <p>Buscá un producto por código, nombre o EAN, elegí la acción y cargá los bultos.</p>
    </div>`;
    return;
  }
  cont.innerHTML = `
    <div class="lineas-cab" aria-hidden="true">
      <span>Código</span><span>Producto / acción</span><span>Bultos</span><span>Precio final x bulto</span><span>Dto. ${pct(S.parametros.descuentoLista ?? 0)}</span><span>Dto. ${pct(S.parametros.extraObjetivos ?? 0)}</span><span>Dto. acción</span><span>Dto. total</span><span>A pagar</span><span></span>
    </div>
    <ol class="lineas">${r.detalle.map(renderLinea).join("")}</ol>`;
}

function renderLinea(d) {
  const l = d.linea;
  const p = d.producto;
  const res = d.resultado;
  const opciones = (IDX.accionesPorEan.get(l.ean) ?? []).map((a) => `<option value="${esc(a.id)}" ${a.id === l.accionId ? "selected" : ""}>${esc(etiquetaAccion(a))} (${fechaCorta(a.desde)}–${fechaCorta(a.hasta)})</option>`);
  return `<li class="linea ${res.ok ? "" : "sin-calcular"}" data-linea="${esc(l.id)}">
    <span class="l-cod">${p.codigo ?? "—"}</span>
    <span class="l-prod">
      <span class="l-desc">${esc(p.descripcion ?? l.ean)}</span>
      <label class="l-accion"><span class="sr">Acción</span>
        <select data-campo="accion">
          <option value="" ${!l.accionId ? "selected" : ""}>Sin acción</option>
          ${opciones.join("")}
        </select>
      </label>
    </span>
    <span class="l-packs">
      <span class="stepper chico" role="group" aria-label="Bultos">
        <button type="button" data-accion="menos" aria-label="Un bulto menos">−</button>
        <input type="number" inputmode="numeric" min="0" step="1" value="${l.packs}" data-campo="packs" aria-label="Bultos">
        <button type="button" data-accion="mas" aria-label="Un bulto más">+</button>
      </span>
    </span>
    ${
      res.ok
        ? `<span class="l-num l-precio" data-k="Precio final por bulto">${$(res.precioPack)}</span>
           <span class="l-num l-dto" data-k="Descuentos">${celdasDto(desgloseDto(res, S.parametros))}</span>
           <span class="l-num l-total" data-k="A pagar">${$(res.aPagar)}</span>`
        : `<span class="l-motivo"><em class="sin-costo">${esc(res.motivo)}</em> · no entra en el total</span>`
    }
    <button type="button" class="l-borrar" data-accion="borrar" aria-label="Quitar línea">✕</button>
  </li>`;
}

document.getElementById("lineas").addEventListener("click", (e) => {
  const li = e.target.closest("[data-linea]");
  if (!li) return;
  const l = S.pedido.lineas.find((x) => x.id === li.dataset.linea);
  const b = e.target.closest("[data-accion]");
  if (!b) return;
  if (b.dataset.accion === "borrar") {
    S.pedido.lineas = S.pedido.lineas.filter((x) => x !== l);
    avisar("Línea quitada");
  } else if (b.dataset.accion === "mas") l.packs += 1;
  else if (b.dataset.accion === "menos") l.packs = Math.max(0, l.packs - 1);
  guardar("pedido", S.pedido);
  render();
});
document.getElementById("lineas").addEventListener("change", (e) => {
  const li = e.target.closest("[data-linea]");
  if (!li) return;
  const l = S.pedido.lineas.find((x) => x.id === li.dataset.linea);
  if (e.target.dataset.campo === "packs") l.packs = Math.max(0, Math.floor(Number(e.target.value) || 0));
  if (e.target.dataset.campo === "accion") l.accionId = e.target.value || null;
  guardar("pedido", S.pedido);
  render();
});

// --- Resumen: total siempre visible -----------------------------------------
function renderResumen() {
  const r = calcular();
  const t = r.totales;
  const otro = calcular({ ...S.parametros, llegaAObjetivos: !S.parametros.llegaAObjetivos }).totales;
  const diferencia = Math.abs(otro.aPagar - t.aPagar);
  const sc = r.sinCalcular.length;
  const llega = S.parametros.llegaAObjetivos;
  const el = document.getElementById("resumen");
  el.classList.toggle("abierto", S.verDesglose);
  const faltan = faltanParametros();
  el.innerHTML = `
    ${faltan.length ? `<p class="alerta">Faltan parámetros: ${esc(faltan.join(" y "))}. Cargalos en <button type="button" class="enlace" data-ir="parametros">Parámetros</button>.</p>` : ""}
    <div class="total-fila">
      <div>
        <p class="total-etq">Total a pagar</p>
        <p class="total" id="total-a-pagar">${$(t.aPagar)}</p>
        <p class="total-sub"><span id="total-packs">${num(t.packs)}</span> bultos · ${r.detalle.length} ${r.detalle.length === 1 ? "línea" : "líneas"} · ${llega ? "con" : "sin"} objetivos</p>
      </div>
      <button type="button" class="desglose-btn" data-r="desglose" aria-expanded="${S.verDesglose}">${S.verDesglose ? "Ocultar" : "Ver"} desglose</button>
    </div>
    ${sc ? `<p class="alerta" id="sin-calcular">${sc} ${sc === 1 ? "línea sin calcular" : "líneas sin calcular"}: <strong>el total no ${sc === 1 ? "la" : "las"} incluye.</strong></p>` : ""}
    <label class="interruptor">
      <input type="checkbox" data-r="objetivos" ${llega ? "checked" : ""}>
      <span class="switch" aria-hidden="true"></span>
      <span>Llego a objetivos (${pct(S.parametros.extraObjetivos)} extra)</span>
    </label>
    <p class="objetivos-dif">${
      t.compraLista === 0
        ? ""
        : llega
          ? `Si no llegás a objetivos pagás <strong>${$(diferencia)}</strong> más (${$(otro.aPagar)}).`
          : `Llegando a objetivos ahorrás <strong>${$(diferencia)}</strong> (${$(otro.aPagar)}).`
    }</p>
    <dl class="desglose" ${S.verDesglose ? "" : "hidden"}>
      <div><dt>A lista</dt><dd>${$(t.compraLista)}</dd></div>
      <div><dt>Descuento ${pct(S.parametros.descuentoLista)}</dt><dd>− ${$(t.descuentoLista)}</dd></div>
      <div><dt>Extra ${pct(S.parametros.extraObjetivos)} objetivos</dt><dd>${llega ? `− ${$(t.extraObjetivos)}` : "No aplica"}</dd></div>
      <div><dt>Reconocido por la embotelladora</dt><dd>− ${$(t.reconoceEmbotelladora)}</dd></div>
      <div class="desglose-total"><dt>A pagar</dt><dd>${$(t.aPagar)}</dd></div>
    </dl>
    <label class="campo-cliente">Cliente <input type="text" data-r-campo="cliente" value="${esc(S.pedido.cliente ?? "")}" placeholder="Opcional: sale en el PDF" autocomplete="off"></label>
    <div class="resumen-acciones">
      <button type="button" data-r="exportar" ${r.detalle.length ? "" : "disabled"}>Exportar a Excel</button>
      <button type="button" data-r="pdf" ${r.detalle.length ? "" : "disabled"}>Exportar a PDF</button>
      <button type="button" data-r="archivar" ${r.detalle.length ? "" : "disabled"}>Guardar en historial</button>
      <button type="button" data-r="vaciar" class="secundario" ${r.detalle.length ? "" : "disabled"}>Vaciar</button>
    </div>`;
}

document.getElementById("resumen").addEventListener("input", (e) => {
  if (e.target.dataset.rCampo !== "cliente") return;
  S.pedido.cliente = e.target.value;
  guardar("pedido", S.pedido);
});
document.getElementById("resumen").addEventListener("click", (e) => {
  const b = e.target.closest("[data-r]");
  if (!b) return;
  const a = b.dataset.r;
  if (a === "desglose") {
    S.verDesglose = !S.verDesglose;
    guardar("verDesglose", S.verDesglose);
    renderResumen();
  } else if (a === "exportar") exportarExcel(snapshotPedido());
  else if (a === "pdf") exportarPDF(snapshotPedido());
  else if (a === "archivar") {
    const nota = prompt("Nombre o nota para este pedido (opcional):", "");
    if (nota === null) return;
    archivarPedido(nota);
    S.pedido = pedidoNuevo();
    guardarTodo();
    avisar("Pedido guardado en el historial. Empezaste uno nuevo.");
    render();
  } else if (a === "vaciar") {
    if (!confirm("¿Vaciar el pedido en curso? No se guarda en el historial.")) return;
    S.pedido.lineas = [];
    guardar("pedido", S.pedido);
    render();
  }
});
document.getElementById("resumen").addEventListener("change", (e) => {
  if (e.target.dataset.r === "objetivos") {
    S.parametros.llegaAObjetivos = e.target.checked;
    guardar("parametros", S.parametros);
    render();
  }
});

// --- Historial ---------------------------------------------------------------
/** Foto del pedido con los precios y parámetros con los que se calculó: no se recalcula con otro mes. */
function snapshotPedido(nota = "") {
  return {
    id: S.pedido.id,
    nota,
    cliente: S.pedido.cliente ?? "",
    mes: S.datos.mes,
    datosId: S.datos.id,
    vigenciaLista: S.datos.vigenciaLista,
    creado: S.pedido.creado,
    guardado: new Date().toISOString(),
    parametros: copia(S.parametros),
    lineas: S.pedido.lineas.map((l) => {
      const ent = armarEntrada(l);
      return { ...l, producto: copia(ent.producto), accion: ent.accion ? copia(ent.accion) : null };
    }),
  };
}
function archivarPedido(nota) {
  S.historial.unshift(snapshotPedido(nota));
  guardar("historial", S.historial);
}
function calcularSnapshot(h) {
  return calcularPedido(h.lineas.map((l) => ({ ...armarEntrada(l, l), linea: l })), paraCalculo(h.parametros));
}

let historialAbierto = null;
function renderHistorial() {
  const cont = document.getElementById("tab-historial");
  if (!S.historial.length) {
    cont.innerHTML = `<h1>Historial</h1><div class="vacio-grande"><p>Todavía no guardaste pedidos.</p><p>En la pantalla Pedido, tocá <strong>Guardar en historial</strong> cuando lo cierres.</p></div>`;
    return;
  }
  const porMes = new Map();
  for (const h of S.historial) porMes.set(h.mes, [...(porMes.get(h.mes) ?? []), h]);
  cont.innerHTML =
    `<h1>Historial</h1><p class="ayuda">Cada pedido queda con los precios y parámetros del momento en que se guardó.</p>` +
    [...porMes.entries()]
      .sort((a, b) => String(b[0]).localeCompare(String(a[0])))
      .map(([mes, hs]) => {
        const sumas = hs.map((h) => calcularSnapshot(h).totales);
        const totalMes = sumas.reduce((s, t) => s + t.aPagar, 0);
        return `<section class="hist-mes">
        <h2>${esc(nombreMes(mes))} <small>${hs.length} ${hs.length === 1 ? "pedido" : "pedidos"} · ${$(totalMes)}</small></h2>
        <ul class="hist-lista">${hs
          .map((h, i) => {
            const t = sumas[i];
            const r = historialAbierto === h.id ? calcularSnapshot(h) : null;
            return `<li class="hist-item" data-h="${esc(h.id)}">
            <div class="hist-fila">
              <div><strong>${esc(h.nota || "Pedido")}</strong><small>${new Date(h.guardado).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })} · ${num(t.packs)} bultos · ${h.lineas.length} líneas</small></div>
              <span class="hist-total">${$(t.aPagar)}</span>
            </div>
            <div class="hist-botones">
              <button type="button" data-hb="ver">${r ? "Ocultar" : "Ver"}</button>
              <button type="button" data-hb="exportar">Exportar a Excel</button>
              <button type="button" data-hb="pdf">Exportar a PDF</button>
              ${h.datosId === S.datos.id ? '<button type="button" data-hb="copiar">Copiar al pedido actual</button>' : ""}
              <button type="button" data-hb="borrar" class="secundario">Borrar</button>
            </div>
            ${
              r
                ? `<table class="tabla"><thead><tr><th>Código</th><th>Producto</th><th>Acción</th><th class="n">Bultos</th><th class="n">Dto. ${pct(h.parametros.descuentoLista ?? 0)}</th><th class="n">Dto. ${pct(h.parametros.extraObjetivos ?? 0)}</th><th class="n">Dto. acción</th><th class="n">Dto. total</th><th class="n">Precio final x bulto</th><th class="n">A pagar</th></tr></thead><tbody>${r.detalle
                    .map(
                      (d) => `<tr><td>${d.producto.codigo ?? "—"}</td><td>${esc(d.producto.descripcion)}</td><td>${esc(etiquetaAccion(d.accion))}</td><td class="n">${num(d.packs)}</td>
                  ${d.resultado.ok ? `${filaDto(desgloseDto(d.resultado, h.parametros))}<td class="n">${$(d.resultado.precioPack)}</td><td class="n">${$(d.resultado.aPagar)}</td>` : `<td colspan="6"><em class="sin-costo">${esc(d.resultado.motivo)}</em></td>`}</tr>`
                    )
                    .join("")}</tbody><tfoot><tr><td colspan="3">Total · ${h.parametros.llegaAObjetivos ? "llegando" : "sin llegar"} a objetivos</td><td class="n">${num(r.totales.packs)}</td><td colspan="5"></td><td class="n">${$(r.totales.aPagar)}</td></tr></tfoot></table>`
                : ""
            }
          </li>`;
          })
          .join("")}</ul></section>`;
      })
      .join("");
}
document.getElementById("tab-historial").addEventListener("click", (e) => {
  const b = e.target.closest("[data-hb]");
  if (!b) return;
  const h = S.historial.find((x) => x.id === b.closest("[data-h]").dataset.h);
  if (b.dataset.hb === "ver") historialAbierto = historialAbierto === h.id ? null : h.id;
  else if (b.dataset.hb === "exportar") return exportarExcel(h);
  else if (b.dataset.hb === "pdf") return exportarPDF(h);
  else if (b.dataset.hb === "copiar") {
    for (const l of h.lineas) S.pedido.lineas.push({ id: uid(), ean: l.ean, accionId: l.accionId, packs: l.packs });
    guardar("pedido", S.pedido);
    avisar(`Copiadas ${h.lineas.length} líneas al pedido actual`);
  } else if (b.dataset.hb === "borrar") {
    if (!confirm("¿Borrar este pedido del historial?")) return;
    S.historial = S.historial.filter((x) => x !== h);
    guardar("historial", S.historial);
  }
  renderHistorial();
});

// --- Exportar a Excel ----------------------------------------------------------
function exportarExcel(snap) {
  const r = calcularSnapshot(snap);
  const periodos = ["Sin acción", ...ORDEN_PERIODOS].filter((per) => r.detalle.some((d) => (d.accion?.periodo ?? "Sin acción") === per));
  const extra = [...new Set(r.detalle.map((d) => d.accion?.periodo).filter((x) => x && !ORDEN_PERIODOS.includes(x)))];
  periodos.push(...extra);
  const porProducto = new Map();
  for (const d of r.detalle) {
    const k = d.producto.ean;
    const f = porProducto.get(k) ?? { p: d.producto, packs: {}, total: 0, aPagar: 0, sinCalcular: [] };
    const per = d.accion?.periodo ?? "Sin acción";
    f.packs[per] = (f.packs[per] ?? 0) + d.packs;
    f.total += d.packs;
    if (d.resultado.ok) f.aPagar += d.resultado.aPagar;
    else f.sinCalcular.push(d.resultado.motivo);
    porProducto.set(k, f);
  }
  const filas = [
    [`Pedido ${nombreMes(snap.mes)}${snap.nota ? ` · ${snap.nota}` : ""}`],
    [`Lista vigente ${fechaLarga(snap.vigenciaLista)} · ${snap.parametros.llegaAObjetivos ? "Llegando" : "Sin llegar"} a objetivos · Exportado ${new Date().toLocaleString("es-AR")}`],
    [],
    ["Código", "EAN", "Producto", ...periodos.map((p) => `Bultos ${p}`), "Total bultos", "A pagar", "Observaciones"],
  ];
  for (const f of porProducto.values())
    filas.push([
      f.p.codigo ?? "",
      String(f.p.ean),
      f.p.descripcion ?? "",
      ...periodos.map((per) => f.packs[per] ?? ""),
      f.total,
      f.sinCalcular.length && !f.aPagar ? "" : Math.round(f.aPagar * 100) / 100,
      f.sinCalcular.length ? `${[...new Set(f.sinCalcular)].join(", ")}: no incluido en el total` : "",
    ]);
  const filaTotal = filas.length;
  filas.push(["", "", "TOTAL", ...periodos.map((per) => r.detalle.filter((d) => (d.accion?.periodo ?? "Sin acción") === per).reduce((s, d) => s + d.packs, 0)), r.detalle.reduce((s, d) => s + d.packs, 0), Math.round(r.totales.aPagar * 100) / 100, r.sinCalcular.length ? `${r.sinCalcular.length} línea(s) sin calcular: no incluidas` : ""]);

  const ws = XLSX.utils.aoa_to_sheet(filas);
  const colAPagar = 3 + periodos.length + 1;
  for (let i = 4; i <= filaTotal; i++) {
    const c = ws[XLSX.utils.encode_cell({ r: i, c: colAPagar })];
    if (c && typeof c.v === "number") c.z = '"$" #,##0';
    const e = ws[XLSX.utils.encode_cell({ r: i, c: 1 })];
    if (e) e.t = "s";
  }
  ws["!cols"] = [{ wch: 8 }, { wch: 15 }, { wch: 44 }, ...periodos.map(() => ({ wch: 10 })), { wch: 11 }, { wch: 14 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Pedido");
  // Hoja con cada línea y sus descuentos separados.
  const P = snap.parametros;
  const det = [["Código", "EAN", "Producto", "Acción", "Bultos", "Precio lista x bulto", `Dto. ${pct(P.descuentoLista ?? 0)}`, `Dto. ${pct(P.extraObjetivos ?? 0)} objetivos`, "Dto. acción", "Dto. total", "Precio final x bulto", "A pagar", "Observaciones"]];
  for (const d of r.detalle) {
    const ok = d.resultado.ok;
    const dd = ok ? desgloseDto(d.resultado, P) : null;
    const r4 = (x) => Math.round(x * 10000) / 10000;
    const r2 = (x) => Math.round(x * 100) / 100;
    det.push([d.producto.codigo ?? "", String(d.producto.ean), d.producto.descripcion ?? "", etiquetaAccion(d.accion), d.packs, d.producto.listaPorPack == null ? "" : r2(d.producto.listaPorPack), ...(ok ? [r4(dd.lista), r4(dd.obj), r4(dd.accion), r4(dd.total), r2(d.resultado.precioPack), r2(d.resultado.aPagar), ""] : ["", "", "", "", "", "", `${d.resultado.motivo}: no incluido en el total`])]);
  }
  const wd = XLSX.utils.aoa_to_sheet(det);
  for (let i = 1; i < det.length; i++) {
    const e = wd[XLSX.utils.encode_cell({ r: i, c: 1 })];
    if (e) e.t = "s";
    for (const c of [5, 10, 11]) { const x = wd[XLSX.utils.encode_cell({ r: i, c })]; if (x && typeof x.v === "number") x.z = '"$" #,##0'; }
    for (const c of [6, 7, 8, 9]) { const x = wd[XLSX.utils.encode_cell({ r: i, c })]; if (x && typeof x.v === "number") x.z = "0.0%"; }
  }
  wd["!cols"] = [{ wch: 8 }, { wch: 15 }, { wch: 40 }, { wch: 28 }, { wch: 8 }, { wch: 13 }, { wch: 9 }, { wch: 13 }, { wch: 11 }, { wch: 10 }, { wch: 13 }, { wch: 13 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wd, "Detalle");
  const fecha = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `pedido-${snap.mes}-${fecha}.xlsx`);
}

// --- Exportar a PDF -------------------------------------------------------------
// Arma un reporte limpio (solo visible al imprimir) y abre el diálogo de
// impresión: ahí se elige "Guardar como PDF". El título del documento es el
// nombre de archivo que proponen los navegadores.
function exportarPDF(snap) {
  const r = calcularSnapshot(snap);
  const t = r.totales;
  const P = snap.parametros;
  const sc = r.sinCalcular.length;
  const ahora = new Date();
  // Fecha del pedido: la que trae (por ejemplo, la de una factura) o la de hoy.
  const fechaPedido = snap.fecha ? fechaLarga(snap.fecha) : ahora.toLocaleDateString("es-AR");
  // Productos fuera de la lista de la embotelladora, con un precio cargado a mano (por ejemplo, el de la factura).
  const extras = snap.extras ?? [];
  const totExtras = extras.reduce((s, x) => s + x.aPagar, 0);
  const totalGeneral = t.aPagar + totExtras;
  const bultos = t.packs + extras.reduce((s, x) => s + x.packs, 0);
  let cont = document.getElementById("impresion");
  if (!cont) {
    cont = document.createElement("section");
    cont.id = "impresion";
    document.body.appendChild(cont);
  }
  const dato = (k, v) => (v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : "");
  cont.innerHTML = `
    <header class="imp-cab">
      <div class="imp-titulo">
        <p class="imp-sobre">Pedido a la embotelladora</p>
        <h1>${snap.cliente ? esc(snap.cliente) : "Pedido"}</h1>
        ${snap.nota ? `<p class="imp-nota-cab">${esc(snap.nota)}</p>` : ""}
      </div>
      <div class="imp-total"><span>Total a pagar</span><strong>${$(totalGeneral)}</strong><small>${num(bultos)} bultos</small></div>
    </header>
    <dl class="imp-datos">
      ${dato("Cliente", snap.cliente || "—")}
      ${dato("Fecha", fechaPedido)}
      ${dato("Precios", `Lista ${fechaLarga(snap.vigenciaLista)} · acciones ${nombreMes(snap.mes)}`)}
      ${dato("Objetivos", P.llegaAObjetivos ? `Llega (${pct(P.extraObjetivos)} extra)` : "No llega")}
    </dl>
    <table class="imp-tabla">
      <thead><tr><th>Código</th><th>Producto</th><th>Acción</th><th class="n">Bultos</th><th class="n">Dto. ${pct(P.descuentoLista ?? 0)}</th><th class="n">Dto. ${pct(P.extraObjetivos ?? 0)}</th><th class="n">Dto. acción</th><th class="n">Dto. total</th><th class="n">Precio final x bulto</th><th class="n">A pagar</th></tr></thead>
      <tbody>${r.detalle
        .map(
          (d) => `<tr${d.resultado.ok ? "" : ' class="imp-sin"'}><td class="cod">${d.producto.codigo ?? "—"}</td><td>${esc(d.producto.descripcion ?? d.producto.ean)}</td><td class="acc">${esc(etiquetaAccion(d.accion))}</td><td class="n">${num(d.packs)}</td>
          ${d.resultado.ok ? `${filaDto(desgloseDto(d.resultado, P))}<td class="n">${$(d.resultado.precioPack)}</td><td class="n fuerte">${$(d.resultado.aPagar)}</td>` : `<td colspan="6" class="n">${esc(d.resultado.motivo)}: no entra en el total</td>`}</tr>`
        )
        .join("")}</tbody>
    </table>
    ${
      extras.length
        ? `<h2 class="imp-sub">Fuera de la lista de la embotelladora · ${esc(snap.extrasNota ?? "precio cargado a mano")}</h2>
    <table class="imp-tabla imp-extras">
      <thead><tr><th>Código</th><th>Producto</th><th class="n">Bultos</th><th class="n">Precio x bulto</th><th class="n">A pagar</th></tr></thead>
      <tbody>${extras.map((x) => `<tr><td class="cod">${esc(x.codigo ?? "—")}</td><td>${esc(x.descripcion)}</td><td class="n">${num(x.packs)}</td><td class="n">${$(x.precioPack)}</td><td class="n fuerte">${$(x.aPagar)}</td></tr>`).join("")}</tbody>
    </table>`
        : ""
    }
    <div class="imp-pie">
      <div class="imp-notas">
        ${sc ? `<p>${sc} ${sc === 1 ? "línea sin calcular no está incluida" : "líneas sin calcular no están incluidas"} en el total.</p>` : ""}
        <p>Generado el ${ahora.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}.</p>
      </div>
      <dl class="imp-desglose">
        <div><dt>A lista</dt><dd>${$(t.compraLista)}</dd></div>
        <div><dt>Descuento ${pct(P.descuentoLista)}</dt><dd>− ${$(t.descuentoLista)}</dd></div>
        <div><dt>Extra ${pct(P.extraObjetivos)} objetivos</dt><dd>${P.llegaAObjetivos ? `− ${$(t.extraObjetivos)}` : "No aplica"}</dd></div>
        <div><dt>Reconocido por la embotelladora</dt><dd>− ${$(t.reconoceEmbotelladora)}</dd></div>
        ${extras.length ? `<div class="imp-parcial"><dt>Productos de la lista</dt><dd>${$(t.aPagar)}</dd></div><div><dt>Fuera de la lista</dt><dd>${$(totExtras)}</dd></div>` : ""}
        <div class="imp-final"><dt>Total a pagar</dt><dd>${$(totalGeneral)}</dd></div>
      </dl>
    </div>`;
  const titulo = document.title;
  document.title = `pedido-${snap.cliente ? snap.cliente.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" : ""}${snap.fecha ?? ahora.toISOString().slice(0, 10)}`;
  const restaurar = () => {
    document.title = titulo;
    window.removeEventListener("afterprint", restaurar);
  };
  window.addEventListener("afterprint", restaurar);
  window.print();
  setTimeout(restaurar, 1000);
}

// --- Actualización mensual ----------------------------------------------------
function renderActualizacion() {
  const cont = document.getElementById("tab-actualizacion");
  const d = S.datos;
  const imp = S.importacion;
  cont.innerHTML = `
    <h1>Actualización mensual</h1>
    <div class="tarjeta">
      <h2>Datos en uso</h2>
      ${!hayDatos() ? "<p>Todavía no hay datos cargados en este dispositivo.</p>" : `<p>Acciones de <strong>${esc(nombreMes(d.mes))}</strong> · lista vigente <strong>${fechaLarga(d.vigenciaLista)}</strong>
      · ${d.productos.length} productos (${d.productos.filter((p) => p.listaPorPack == null).length} sin costo en lista) · ${d.acciones.length} acciones
      ${d.importado ? ` · importados el ${new Date(d.importado).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}` : " · datos incluidos en la página"}</p>`}
    </div>
    <div class="tarjeta">
      <h2>1. Subí los dos Excel</h2>
      <div class="archivos">
        <label class="archivo">Lista de precios <small>hoja ARCA, ej. LDP_REGIONALES_NOA_301126.xlsx</small>
          <input type="file" id="f-lista" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
        <label class="archivo">Acciones del mes <small>hoja Hoja1, ej. EAN_ACCIONES_NOA_11-2026.xlsx</small>
          <input type="file" id="f-acciones" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
      </div>
      <button type="button" class="primario" data-u="leer">Leer archivos</button>
      ${imp?.error ? `<p class="alerta">${esc(imp.error)}</p>` : ""}
    </div>
    ${imp?.resultado ? renderRevision(imp) : ""}
    ${FABRICA.datos.productos.length ? `<div class="tarjeta">
      <h2>Volver a los datos incluidos</h2>
      <p class="ayuda">Restaura los precios y acciones con los que vino la página (${esc(nombreMes(FABRICA.datos.mes))}).</p>
      <button type="button" class="secundario" data-u="fabrica">Restaurar datos incluidos</button>
    </div>` : ""}`;
}

function renderRevision(imp) {
  const { datos, avisos, resumen } = imp.resultado;
  const actual = new Map(S.datos.productos.map((p) => [p.ean, p]));
  const cambiosPrecio = datos.productos.filter((p) => actual.has(p.ean) && p.listaPorPack != null && actual.get(p.ean).listaPorPack != null && Math.abs(actual.get(p.ean).listaPorPack - p.listaPorPack) > 0.005);
  const nuevos = datos.productos.filter((p) => !actual.has(p.ean));
  const categorias = Object.keys(S.parametros.reconocimiento);
  const marcasNuevas = avisos.find((a) => a.tipo === "marcasNuevas")?.marcas ?? [];
  const faltanCategorias = marcasNuevas.filter((m) => !imp.categorias[m]);
  const tablaProd = datos.productos
    .map((p) => `<tr><td>${p.codigo ?? "—"}</td><td>${esc(p.ean)}${p.duplicadoDe ? ` <small>(alias de ${esc(p.duplicadoDe)})</small>` : ""}</td><td>${esc(p.descripcion)}</td><td>${esc(p.marca)}</td><td>${esc(imp.categorias[p.marca] ?? p.categoria ?? "—")}</td><td class="n">${p.unidadesPorPack ?? "—"}</td><td class="n">${p.listaPorPack == null ? '<em class="sin-costo">Sin costo</em>' : $(p.listaPorPack)}</td></tr>`)
    .join("");
  const descPorEan = new Map(datos.productos.map((p) => [p.ean, p.descripcion]));
  const tablaAcc = datos.acciones
    .map((a) => `<tr><td>${esc(a.periodo)}</td><td>${fechaCorta(a.desde)}–${fechaCorta(a.hasta)}</td><td>${esc(a.region)}</td><td>${esc(a.ean)}</td><td>${esc(descPorEan.get(a.ean))}</td><td>${esc(a.dinamica)}</td><td class="n">${a.descuento == null ? "—" : pct(a.descuento)}</td></tr>`)
    .join("");
  const hayPedido = S.pedido.lineas.length > 0;
  return `
    <div class="tarjeta revision">
      <h2>2. Revisá lo que se leyó</h2>
      <ul class="cifras">
        <li><strong>${esc(nombreMes(datos.mes))}</strong><span>mes de las acciones</span></li>
        <li><strong>${fechaLarga(datos.vigenciaLista)}</strong><span>vigencia de la lista</span></li>
        <li><strong>${resumen.productosLista}</strong><span>productos en la lista</span></li>
        <li><strong>${resumen.acciones}</strong><span>acciones</span></li>
        <li><strong>${resumen.productosSinPrecio}</strong><span>con acción y sin precio</span></li>
        <li><strong>${cambiosPrecio.length}</strong><span>cambian de precio</span></li>
        <li><strong>${nuevos.length}</strong><span>productos nuevos</span></li>
      </ul>
      ${avisos.length ? `<h3>Avisos</h3><ul class="avisos">${avisos
        .map(
          (a) => `<li class="aviso-${a.nivel}"><p>${esc(a.texto)}</p>
          ${a.items ? `<details><summary>Ver ${a.items.length}</summary><ul>${a.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></details>` : ""}
          ${a.marcas ? `<div class="marcas-nuevas">${a.marcas.map((m) => `<label>${esc(m)} <select data-marca="${esc(m)}"><option value="">Elegir categoría…</option>${categorias.map((c) => `<option ${imp.categorias[m] === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>`).join("")}</div>` : ""}
        </li>`
        )
        .join("")}</ul>` : '<p class="ok">Sin avisos.</p>'}
      ${cambiosPrecio.length ? `<details><summary>Cambios de precio (${cambiosPrecio.length})</summary><table class="tabla"><thead><tr><th>Código</th><th>Producto</th><th class="n">Antes</th><th class="n">Ahora</th></tr></thead><tbody>${cambiosPrecio.map((p) => `<tr><td>${p.codigo ?? "—"}</td><td>${esc(p.descripcion)}</td><td class="n">${$(actual.get(p.ean).listaPorPack)}</td><td class="n">${$(p.listaPorPack)}</td></tr>`).join("")}</tbody></table></details>` : ""}
      <details><summary>Productos leídos (${datos.productos.length})</summary><div class="tabla-scroll"><table class="tabla"><thead><tr><th>Código</th><th>EAN</th><th>Descripción</th><th>Marca</th><th>Categoría</th><th class="n">U/bulto</th><th class="n">Lista/bulto</th></tr></thead><tbody>${tablaProd}</tbody></table></div></details>
      <details><summary>Acciones leídas (${datos.acciones.length})</summary><div class="tabla-scroll"><table class="tabla"><thead><tr><th>Tipo</th><th>Fechas</th><th>Región</th><th>EAN</th><th>Producto</th><th>Dinámica</th><th class="n">Dto.</th></tr></thead><tbody>${tablaAcc}</tbody></table></div></details>
      <h2>3. Confirmá</h2>
      ${hayPedido ? `<p class="alerta">Tenés un pedido en curso (${S.pedido.lineas.length} líneas, ${esc(nombreMes(S.pedido.mes))}). Al confirmar se guarda en el historial con sus precios y empezás uno nuevo con los precios nuevos.</p>` : ""}
      ${faltanCategorias.length ? `<p class="alerta">Asigná categoría a: ${faltanCategorias.map(esc).join(", ")}. Si no, esos productos no se calculan con acción.</p>` : ""}
      <div class="fila-botones">
        <button type="button" class="primario" data-u="confirmar">Confirmar y usar estos datos</button>
        <button type="button" class="secundario" data-u="descartar">Descartar</button>
      </div>
    </div>`;
}

const tabAct = document.getElementById("tab-actualizacion");
tabAct.addEventListener("change", (e) => {
  if (e.target.dataset.marca !== undefined && S.importacion) {
    S.importacion.categorias[e.target.dataset.marca] = e.target.value || undefined;
    renderActualizacion();
  }
});
tabAct.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-u]");
  if (!b) return;
  const a = b.dataset.u;
  if (a === "leer") {
    const fl = document.getElementById("f-lista").files[0];
    const fa = document.getElementById("f-acciones").files[0];
    if (!fl || !fa) {
      S.importacion = { error: "Elegí los dos archivos: la lista de precios y las acciones." };
      return renderActualizacion();
    }
    try {
      b.disabled = true;
      b.textContent = "Leyendo…";
      const [archivoLista, archivoAcciones] = await Promise.all([fl.arrayBuffer(), fa.arrayBuffer()]);
      const resultado = importarExcel(XLSX, { archivoLista, archivoAcciones, categoriaPorMarca: S.parametros.categoriaPorMarca, reconocimiento: S.parametros.reconocimiento });
      S.importacion = { resultado, categorias: {}, archivos: [fl.name, fa.name] };
    } catch (err) {
      S.importacion = { error: `No pude leer los archivos: ${err.message}` };
    }
    renderActualizacion();
  } else if (a === "descartar") {
    S.importacion = null;
    renderActualizacion();
  } else if (a === "confirmar") {
    const { datos } = S.importacion.resultado;
    const hayPedido = S.pedido.lineas.length > 0;
    const msg = `¿Usar los precios de la lista ${fechaLarga(datos.vigenciaLista)} y las acciones de ${nombreMes(datos.mes)}?` + (hayPedido ? "\n\nEl pedido en curso se guarda en el historial y empezás uno nuevo." : "");
    if (!confirm(msg)) return;
    for (const [m, c] of Object.entries(S.importacion.categorias)) if (c) S.parametros.categoriaPorMarca[m] = c;
    for (const p of datos.productos) if (p.categoria == null && S.parametros.categoriaPorMarca[p.marca]) p.categoria = S.parametros.categoriaPorMarca[p.marca];
    reemplazarDatos({ ...datos, importado: new Date().toISOString() });
    S.importacion = null;
    avisar("Datos actualizados");
    irA("pedido");
  } else if (a === "fabrica") {
    if (!confirm(`¿Volver a los datos incluidos (${nombreMes(FABRICA.datos.mes)})?` + (S.pedido.lineas.length ? "\n\nEl pedido en curso se guarda en el historial." : ""))) return;
    reemplazarDatos(copia(FABRICA.datos));
    avisar("Datos restaurados");
    renderActualizacion();
  }
});

function reemplazarDatos(nuevos) {
  if (S.pedido.lineas.length) archivarPedido(`En curso al cambiar a ${nombreMes(nuevos.mes)}`);
  S.datos = nuevos;
  indexar();
  S.pedido = pedidoNuevo();
  guardarTodo();
}

// --- Parámetros ----------------------------------------------------------------
function renderParametros() {
  const P = S.parametros;
  const categorias = Object.keys(P.reconocimiento);
  const marcas = [...new Set([...Object.keys(P.categoriaPorMarca), ...S.datos.productos.map((p) => p.marca).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "es"));
  const campoPct = (id, v, etq, ayuda) => `<label class="campo">${etq}
      <span class="con-sufijo"><input type="number" inputmode="decimal" step="0.1" min="0" max="100" data-p="${id}" value="${v == null ? "" : +(v * 100).toFixed(4)}" placeholder="Sin definir"><span>%</span></span>
      ${ayuda ? `<small>${ayuda}</small>` : ""}</label>`;
  document.getElementById("tab-parametros").innerHTML = `
    <h1>Parámetros</h1>
    <div class="tarjeta">
      <h2>Descuentos</h2>
      <p class="ayuda">Se suman: descuento total = lista + objetivos + descuento de la acción × % reconocido.</p>
      <div class="campos">
        ${campoPct("descuentoLista", P.descuentoLista, "Descuento de lista", "Va siempre.")}
        ${campoPct("extraObjetivos", P.extraObjetivos, "Extra por objetivos", "Solo con “Llego a objetivos” activado.")}
      </div>
    </div>
    <div class="tarjeta">
      <h2>% que reconoce la embotelladora</h2>
      <p class="ayuda">Vacío = sin definir: los productos de esa categoría no se calculan con acción.</p>
      <div class="campos">${categorias.map((c) => campoPct(`rec:${c}`, P.reconocimiento[c], c)).join("")}</div>
    </div>
    <div class="tarjeta">
      <h2>Categoría de cada marca</h2>
      <div class="marcas">${marcas
        .map(
          (m) => `<label class="marca-fila"><span>${esc(m)}</span>
        <select data-pm="${esc(m)}"><option value="">Sin categoría</option>${categorias.map((c) => `<option ${P.categoriaPorMarca[m] === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>`
        )
        .join("")}</div>
    </div>
    <div class="tarjeta">
      <button type="button" class="secundario" data-pr="fabrica">Restablecer valores de fábrica</button>
      <p class="ayuda">Los cambios se aplican al pedido en curso. Los pedidos del historial conservan los suyos.</p>
    </div>`;
}
const tabPar = document.getElementById("tab-parametros");
tabPar.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.p) {
    const v = t.value === "" ? null : Number(t.value) / 100;
    if (v != null && !(v >= 0 && v <= 1)) return avisar("Tiene que estar entre 0 y 100%");
    if (t.dataset.p.startsWith("rec:")) S.parametros.reconocimiento[t.dataset.p.slice(4)] = v;
    else {
      if (v == null) return avisar("Este valor no puede quedar vacío");
      S.parametros[t.dataset.p] = v;
    }
  } else if (t.dataset.pm !== undefined) {
    if (t.value) S.parametros.categoriaPorMarca[t.dataset.pm] = t.value;
    else delete S.parametros.categoriaPorMarca[t.dataset.pm];
  } else return;
  guardar("parametros", S.parametros);
  avisar("Guardado");
});
tabPar.addEventListener("click", (e) => {
  if (e.target.closest("[data-pr='fabrica']") && confirm("¿Restablecer todos los parámetros a los valores de fábrica?")) {
    S.parametros = copia(FABRICA.parametros);
    guardar("parametros", S.parametros);
    renderParametros();
    avisar("Parámetros restablecidos");
  }
});

// Para las pruebas automáticas: el mismo cálculo que usa la página.
window.calculadora = { calcularLinea, calcularPedido, estado: S };

render();
if (avisoMesNuevo) avisar(avisoMesNuevo);
