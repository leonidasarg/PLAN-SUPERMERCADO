// Cálculo de referencia. Sin dependencias. No redondear acá: redondear solo al mostrar.

/** @returns línea calculada, o { ok:false, motivo } si falta un dato */
export function calcularLinea({ producto, accion = null, packs, parametros }) {
  const { descuentoLista, extraObjetivos, llegaAObjetivos, modo, precioGondola, reconocimiento } = parametros;
  if (!Number.isFinite(packs) || packs < 0) return { ok: false, motivo: "Cantidad inválida" };
  if (producto.listaPorPack == null) return { ok: false, motivo: "Sin costo en lista" };
  if (accion && accion.ean !== producto.ean) return { ok: false, motivo: "La acción no es de este producto" };

  const dto = accion ? accion.descuento : 0; // 0.25 = 25%
  const pct = reconocimiento[producto.categoria];
  if (dto > 0 && pct == null) return { ok: false, motivo: "Falta % reconocido" };

  const lista = producto.listaPorPack;
  const cascada = modo === "cascada";
  const dLista = lista * descuentoLista;
  const dObjetivos = (llegaAObjetivos ? extraObjetivos : 0) * (lista - (cascada ? dLista : 0));
  const dAccion = dto > 0 ? dto * pct * (lista - (cascada ? dLista + dObjetivos : 0)) : 0;
  const precioPack = lista - dLista - dObjetivos - dAccion;

  const pvp = accion?.sugerido != null && precioGondola === "acciones" ? accion.sugerido : producto.sugeridoLista;
  const pvpPromo = pvp * (1 - dto);
  const unidades = packs * producto.unidadesPorPack;
  const aPagar = packs * precioPack;
  const venta = unidades * pvpPromo;

  return {
    ok: true,
    precioPack,
    costoUnidad: precioPack / producto.unidadesPorPack,
    descuentoTotal: 1 - precioPack / lista,
    unidades,
    compraLista: packs * lista,
    descuentoListaImporte: packs * dLista,
    extraObjetivosImporte: packs * dObjetivos,
    reconoceEmbotelladora: packs * dAccion,
    // Neta, sin impuestos: es la que da la calculadora de la embotelladora
    notaCreditoNeta: packs * dto * (pct ?? 0) * (producto.netoPorPack ?? 0),
    aPagar,
    pvp,
    pvpPromo,
    aCargoDelSuper: unidades * (pvp - pvpPromo) - packs * dAccion,
    venta,
    margen: venta - aPagar,
    margenPorcentaje: 1 - precioPack / producto.unidadesPorPack / pvpPromo,
  };
}

/** Suma solo las líneas válidas y devuelve aparte las que no se pudieron calcular. */
export function calcularPedido(lineas, parametros) {
  const detalle = lineas.map((l) => ({ ...l, resultado: calcularLinea({ ...l, parametros }) }));
  const validas = detalle.filter((l) => l.resultado.ok);
  const suma = (k) => validas.reduce((t, l) => t + l.resultado[k], 0);
  const totales = {
    packs: validas.reduce((t, l) => t + l.packs, 0),
    compraLista: suma("compraLista"),
    descuentoLista: suma("descuentoListaImporte"),
    extraObjetivos: suma("extraObjetivosImporte"),
    reconoceEmbotelladora: suma("reconoceEmbotelladora"),
    notaCreditoNeta: suma("notaCreditoNeta"),
    aPagar: suma("aPagar"),
    aCargoDelSuper: suma("aCargoDelSuper"),
    venta: suma("venta"),
    margen: suma("margen"),
  };
  return { detalle, totales, sinCalcular: detalle.filter((l) => !l.resultado.ok) };
}
