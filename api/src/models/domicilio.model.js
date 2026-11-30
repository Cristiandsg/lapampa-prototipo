const pool = require('../config/db');
const negocio = require('../config/negocio');
const pedidoModel = require('./pedido.model');

const { agrupar, productosDisponibles, enTransaccion, registrarHistorial, encolarImpresion, leer } =
  pedidoModel.interno;

// Cómo llegó la autorización de datos (Ley 1581 de 2012), según el canal del domicilio
const MEDIO_AUTORIZACION = { web: 'formulario_web', telefono_whatsapp: 'telefono_whatsapp' };

// HU09 — Registra un pedido a domicilio en una sola transacción. La usa el formulario web
// del cliente (canal 'web', registradoPor null) y la reutiliza HU10 cuando el cajero registra
// un pedido que llegó por llamada o WhatsApp (canal 'telefono_whatsapp', registradoPor = cajero).
//
// 1. Guarda el cliente, o actualiza sus datos si el teléfono ya existe, con la fecha y el
//    medio de la autorización de datos. Sin autorización la ruta responde 400 antes de llegar
//    aquí, y la base también lo impide (CHECK ck_cliente_autoriza).
// 2. Toma el precio actual de cada producto (queda guardado en el detalle) y el valor del
//    envío vigente (queda guardado en el domicilio).
// 3. Crea el pedido (canal 'domicilio', sin mesa ni mesero), su detalle y el domicilio:
//    - por transferencia queda en 'pendiente_pago' y NO va a cocina: la comanda sale cuando
//      el cajero confirme el pago (HU11);
//    - contra entrega queda en 'recibido' y la comanda entra de una vez en la cola de cocina.
// 4. Registra el historial del pedido y del domicilio. Si algo falla, no queda nada a medias.
async function crear({ canal, cliente, items, metodoPago, observaciones, registradoPor = null }) {
  const lineas = agrupar(items);
  return enTransaccion(async (conexion) => {
    const porId = await productosDisponibles(conexion, lineas);
    const subtotal = lineas.reduce((s, l) => s + porId.get(l.productoId).precio * l.cantidad, 0);
    const valorEnvio = negocio.valorEnvio;

    // LAST_INSERT_ID(id) hace que insertId sea el id del cliente también cuando ya existía
    const [c] = await conexion.query(
      `INSERT INTO cliente
         (nombre, telefono, direccion, barrio, referencia,
          autoriza_datos, autorizacion_fecha, autorizacion_medio)
       VALUES (?, ?, ?, ?, ?, TRUE, NOW(), ?)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         nombre = VALUES(nombre),
         direccion = VALUES(direccion),
         barrio = VALUES(barrio),
         referencia = VALUES(referencia),
         autoriza_datos = TRUE,
         autorizacion_fecha = NOW(),
         autorizacion_medio = VALUES(autorizacion_medio)`,
      [
        cliente.nombre,
        cliente.telefono,
        cliente.direccion,
        cliente.barrio,
        cliente.referencia,
        MEDIO_AUTORIZACION[canal],
      ],
    );
    const clienteId = c.insertId;

    const [p] = await conexion.query(
      `INSERT INTO pedido (canal, subtotal, observaciones) VALUES ('domicilio', ?, ?)`,
      [subtotal, observaciones],
    );
    const pedidoId = p.insertId;
    for (const l of lineas) {
      await conexion.query(
        `INSERT INTO detalle_pedido (pedido_id, producto_id, cantidad, precio_unitario, nota)
         VALUES (?, ?, ?, ?, ?)`,
        [pedidoId, l.productoId, l.cantidad, porId.get(l.productoId).precio, l.nota],
      );
    }

    const estado = metodoPago === 'transferencia' ? 'pendiente_pago' : 'recibido';
    const [d] = await conexion.query(
      `INSERT INTO domicilio
         (pedido_id, cliente_id, canal, metodo_pago, estado, direccion_entrega,
          valor_envio, registrado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pedidoId,
        clienteId,
        canal,
        metodoPago,
        estado,
        cliente.direccion,
        valorEnvio,
        registradoPor,
      ],
    );

    const origen = canal === 'web' ? 'formulario web' : 'llamada o WhatsApp';
    await registrarHistorial(conexion, pedidoId, 'crear', registradoPor, {
      nuevo: `Domicilio por ${origen} · ${lineas.length} productos · $${subtotal}`,
    });
    await conexion.query(
      `INSERT INTO historial_cambio (entidad, entidad_id, accion, valor_nuevo, usuario_id)
       VALUES ('domicilio', ?, 'crear', ?, ?)`,
      [d.insertId, estado, registradoPor],
    );

    const pedido = await leer(conexion, pedidoId);
    if (estado === 'recibido') {
      await encolarImpresion(conexion, 'comanda', pedidoId, pedido.comanda, registradoPor);
    }

    return {
      pedidoId,
      domicilioId: d.insertId,
      canal,
      estado,
      metodoPago,
      creadoEn: pedido.creado_en,
      items: pedido.items.map((i) => ({
        nombre: i.nombre,
        cantidad: i.cantidad,
        nota: i.nota,
        precioUnitario: i.precio_unitario,
        total: i.total,
      })),
      subtotal,
      valorEnvio,
      total: subtotal + valorEnvio,
      // Si paga por transferencia, el cliente necesita a dónde consignar y a dónde mandar
      // el comprobante. El pedido no se prepara hasta que el cajero confirme el pago (HU11).
      pago:
        metodoPago === 'transferencia'
          ? { ...negocio.transferencia, whatsapp: negocio.whatsapp }
          : null,
    };
  });
}

// Lo que necesita el formulario público antes de pedir: la carta que se puede pedir hoy,
// agrupada por categoría y en el orden de la carta impresa, y los datos del envío y del pago.
// Solo datos públicos: nada de ids de usuarios ni estados internos.
function cartaPublica(productos) {
  const categorias = [];
  const porCategoria = new Map();
  for (const p of productos) {
    if (!porCategoria.has(p.categoria_id)) {
      const categoria = { id: p.categoria_id, nombre: p.categoria_nombre, productos: [] };
      porCategoria.set(p.categoria_id, categoria);
      categorias.push(categoria);
    }
    porCategoria.get(p.categoria_id).productos.push({
      id: p.id,
      nombre: p.nombre,
      descripcion: p.descripcion,
      precio: p.precio,
    });
  }
  return {
    categorias,
    valorEnvio: negocio.valorEnvio,
    whatsapp: negocio.whatsapp,
    transferencia: negocio.transferencia,
  };
}

// HU10 — Datos de un cliente por su celular, para no volver a pedirlos. Incluye cuándo y por
// qué medio dio la autorización de datos, para que el cajero sepa si ya la tiene.
async function buscarClientePorTelefono(telefono) {
  const [filas] = await pool.query(
    `SELECT id, nombre, telefono, direccion, barrio, referencia,
            autorizacion_fecha AS autorizacionFecha, autorizacion_medio AS autorizacionMedio
       FROM cliente
      WHERE telefono = ?`,
    [telefono],
  );
  return filas[0] || null;
}

// ---------- HU11: seguimiento de domicilios por estado ----------

const { error } = pedidoModel.interno;

// Orden en que avanza un domicilio. 'pendiente_pago' solo sale con la confirmación del pago
// de la transferencia; 'cancelado' es aparte y pide motivo.
const SIGUIENTE = {
  recibido: 'en_preparacion',
  en_preparacion: 'en_camino',
  en_camino: 'entregado',
};
const ESTADO_TEXTO = {
  pendiente_pago: 'pendiente de pago',
  recibido: 'recibido',
  en_preparacion: 'en preparación',
  en_camino: 'en camino',
  entregado: 'entregado',
  cancelado: 'cancelado',
};
const FINALES = ['entregado', 'cancelado'];
const MEDIO_TEXTO = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };

// Bloquea el domicilio y su pedido (FOR UPDATE) para que dos personas no lo avancen a la vez.
async function bloquearDomicilio(conexion, domicilioId) {
  const [[d]] = await conexion.query(
    `SELECT d.id, d.pedido_id, d.estado, d.metodo_pago, d.valor_envio, d.cliente_id,
            pe.subtotal, pe.estado AS estado_pedido
       FROM domicilio d JOIN pedido pe ON pe.id = d.pedido_id
      WHERE d.id = ?
      FOR UPDATE`,
    [domicilioId],
  );
  if (!d) throw error(404, 'El domicilio no existe.');
  return { ...d, subtotal: Number(d.subtotal), valor_envio: Number(d.valor_envio) };
}

async function historialDomicilio(conexion, domicilioId, accion, usuarioId, datos = {}) {
  await conexion.query(
    `INSERT INTO historial_cambio
       (entidad, entidad_id, accion, valor_anterior, valor_nuevo, motivo, usuario_id)
     VALUES ('domicilio', ?, ?, ?, ?, ?, ?)`,
    [
      domicilioId,
      accion,
      datos.anterior ?? null,
      datos.nuevo ?? null,
      datos.motivo ?? null,
      usuarioId,
    ],
  );
}

// Los pagos tienen que sumar exactamente el pedido más el envío (lo mismo que exige HU07)
function revisarPagos(pagos, total) {
  const pagado = pagos.reduce((s, p) => s + p.valor, 0);
  if (pagado === total) return;
  const dif = Math.abs(total - pagado).toLocaleString('es-CO');
  const debe = total.toLocaleString('es-CO');
  throw error(
    400,
    pagado < total
      ? `Faltan $${dif}: los pagos tienen que sumar $${debe} (pedido más envío).`
      : `Sobran $${dif}: los pagos tienen que sumar $${debe} (pedido más envío). Las vueltas del efectivo no se registran como pago.`,
  );
}

async function guardarPagos(conexion, pedidoId, pagos, cajeroId) {
  for (const p of pagos) {
    await conexion.query(
      `INSERT INTO pago (pedido_id, medio, valor, referencia, cajero_id) VALUES (?, ?, ?, ?, ?)`,
      [pedidoId, p.medio, p.valor, p.referencia || null, cajeroId],
    );
  }
  await conexion.query("UPDATE pedido SET estado = 'pagado', pagado_en = NOW() WHERE id = ?", [
    pedidoId,
  ]);
}

// GET /domicilios — El tablero del cajero: los domicilios activos (sin importar el día) y los
// que se entregaron o cancelaron hoy, del más antiguo al más nuevo. 'minutos' cuenta desde
// que el cliente pidió: el tablero resalta los que llevan más de 45 minutos.
async function listar() {
  const [filas] = await pool.query(
    `SELECT d.id, d.pedido_id AS pedidoId, d.estado, d.canal, d.metodo_pago AS metodoPago,
            d.direccion_entrega AS direccion, d.valor_envio AS valorEnvio,
            d.pago_confirmado_en AS pagoConfirmadoEn, d.motivo_cancelacion AS motivoCancelacion,
            d.creado_en AS creadoEn, d.actualizado_en AS actualizadoEn,
            TIMESTAMPDIFF(MINUTE, d.creado_en, NOW()) AS minutos,
            pe.subtotal, pe.observaciones,
            c.id AS clienteId, c.nombre AS cliente, c.telefono, c.barrio, c.referencia
       FROM domicilio d
       JOIN pedido pe ON pe.id = d.pedido_id
       JOIN cliente c ON c.id = d.cliente_id
      WHERE d.estado NOT IN ('entregado', 'cancelado') OR d.actualizado_en >= CURDATE()
      ORDER BY d.creado_en, d.id`,
  );
  if (filas.length === 0) return [];
  const [lineas] = await pool.query(
    `SELECT dp.pedido_id, pr.nombre, dp.cantidad, dp.nota
       FROM detalle_pedido dp JOIN producto pr ON pr.id = dp.producto_id
      WHERE dp.pedido_id IN (?)
      ORDER BY dp.id`,
    [filas.map((f) => f.pedidoId)],
  );
  return filas.map((f) => {
    const subtotal = Number(f.subtotal);
    const valorEnvio = Number(f.valorEnvio);
    return {
      ...f,
      subtotal,
      valorEnvio,
      total: subtotal + valorEnvio,
      items: lineas
        .filter((l) => l.pedido_id === f.pedidoId)
        .map((l) => ({ nombre: l.nombre, cantidad: l.cantidad, nota: l.nota })),
    };
  });
}

async function leerDomicilio(conexion, domicilioId) {
  const [[d]] = await conexion.query(
    `SELECT id, pedido_id AS pedidoId, estado, metodo_pago AS metodoPago,
            pago_confirmado_en AS pagoConfirmadoEn, motivo_cancelacion AS motivoCancelacion,
            actualizado_en AS actualizadoEn
       FROM domicilio WHERE id = ?`,
    [domicilioId],
  );
  return d;
}

// PATCH /domicilios/:id/estado — Avanza un paso: recibido → en preparación → en camino →
// entregado. No se salta pasos ni se devuelve. Un domicilio por transferencia que sigue
// 'pendiente de pago' no avanza: primero se confirma el pago (confirmarPago).
// Al entregar uno contra entrega se registra el cobro en la misma transacción, con las
// mismas reglas de HU07: los pagos suman exactamente el pedido más el envío. Cada cambio
// queda en el historial con la hora y quién lo hizo.
async function avanzar({ domicilioId, estado, pagos, usuario }) {
  return enTransaccion(async (conexion) => {
    const d = await bloquearDomicilio(conexion, domicilioId);
    if (d.estado === 'pendiente_pago') {
      throw error(409, 'El domicilio está pendiente de pago: primero confirma la transferencia.');
    }
    if (FINALES.includes(d.estado)) {
      throw error(409, `El domicilio ya fue ${ESTADO_TEXTO[d.estado]}: no se puede cambiar.`);
    }
    const siguiente = SIGUIENTE[d.estado];
    if (estado !== siguiente) {
      throw error(
        409,
        `Un domicilio avanza en orden: de "${ESTADO_TEXTO[d.estado]}" solo puede pasar a "${ESTADO_TEXTO[siguiente]}".`,
      );
    }

    const cobrar = estado === 'entregado' && d.metodo_pago === 'contra_entrega';
    if (cobrar) {
      if (!pagos?.length) {
        throw error(400, 'Registra cómo pagó el cliente al recibir el domicilio.');
      }
      revisarPagos(pagos, d.subtotal + d.valor_envio);
      await guardarPagos(conexion, d.pedido_id, pagos, usuario.id);
      await registrarHistorial(conexion, d.pedido_id, 'pagar', usuario.id, {
        anterior: 'abierto',
        nuevo: pagos
          .map((p) => `${MEDIO_TEXTO[p.medio]} $${p.valor}`)
          .join(' + ')
          .slice(0, 255),
      });
    } else if (pagos?.length) {
      throw error(
        400,
        estado === 'entregado'
          ? 'Este domicilio se pagó por transferencia: no se registra otro pago.'
          : 'El pago se registra al entregar el domicilio.',
      );
    }

    await conexion.query('UPDATE domicilio SET estado = ? WHERE id = ?', [estado, domicilioId]);
    await historialDomicilio(conexion, domicilioId, 'cambiar_estado', usuario.id, {
      anterior: d.estado,
      nuevo: estado,
    });
    return leerDomicilio(conexion, domicilioId);
  });
}

// PATCH /domicilios/:id/confirmar-pago — El cajero ya vio el comprobante de la transferencia:
// registra el pago por el pedido más el envío, el domicilio pasa a 'recibido' con quién y
// cuándo lo confirmó, y la comanda sale para cocina (antes no salía para no preparar un
// pedido sin pagar). Todo en una transacción.
async function confirmarPago({ domicilioId, referencia, usuario }) {
  return enTransaccion(async (conexion) => {
    const d = await bloquearDomicilio(conexion, domicilioId);
    if (d.metodo_pago !== 'transferencia') {
      throw error(409, 'Este domicilio es contra entrega: el pago se registra al entregarlo.');
    }
    if (d.estado !== 'pendiente_pago') {
      throw error(409, `El domicilio ya está ${ESTADO_TEXTO[d.estado]}: el pago ya se confirmó.`);
    }
    const total = d.subtotal + d.valor_envio;
    await guardarPagos(
      conexion,
      d.pedido_id,
      [{ medio: 'transferencia', valor: total, referencia }],
      usuario.id,
    );
    await conexion.query(
      `UPDATE domicilio
          SET estado = 'recibido', pago_confirmado_por = ?, pago_confirmado_en = NOW()
        WHERE id = ?`,
      [usuario.id, domicilioId],
    );
    await registrarHistorial(conexion, d.pedido_id, 'pagar', usuario.id, {
      anterior: 'abierto',
      nuevo: `Transferencia $${total}${referencia ? ` (ref. ${referencia})` : ''}`.slice(0, 255),
    });
    await historialDomicilio(conexion, domicilioId, 'confirmar_pago', usuario.id, {
      anterior: 'pendiente_pago',
      nuevo: 'recibido',
    });
    const pedido = await leer(conexion, d.pedido_id);
    await encolarImpresion(conexion, 'comanda', d.pedido_id, pedido.comanda, usuario.id);
    return leerDomicilio(conexion, domicilioId);
  });
}

// PATCH /domicilios/:id/cancelar — Cancela con motivo un domicilio que no se ha entregado.
// Si ya tiene un pago registrado (transferencia confirmada) no se cancela desde el sistema:
// la devolución del dinero la decide el propietario por fuera.
async function cancelar({ domicilioId, motivo, usuario }) {
  return enTransaccion(async (conexion) => {
    const d = await bloquearDomicilio(conexion, domicilioId);
    if (FINALES.includes(d.estado)) {
      throw error(409, `El domicilio ya fue ${ESTADO_TEXTO[d.estado]}: no se puede cancelar.`);
    }
    const [[{ pagos }]] = await conexion.query(
      'SELECT COUNT(*) AS pagos FROM pago WHERE pedido_id = ?',
      [d.pedido_id],
    );
    if (pagos > 0) {
      throw error(
        409,
        'El domicilio ya tiene el pago registrado: no se puede cancelar desde el sistema. Habla con el propietario para la devolución.',
      );
    }
    await conexion.query(
      "UPDATE domicilio SET estado = 'cancelado', motivo_cancelacion = ? WHERE id = ?",
      [motivo, domicilioId],
    );
    await conexion.query("UPDATE pedido SET estado = 'cancelado' WHERE id = ?", [d.pedido_id]);
    await historialDomicilio(conexion, domicilioId, 'cancelar', usuario.id, {
      anterior: d.estado,
      nuevo: 'cancelado',
      motivo,
    });
    await registrarHistorial(conexion, d.pedido_id, 'anular', usuario.id, {
      anterior: 'abierto',
      nuevo: 'cancelado',
      motivo,
    });
    return leerDomicilio(conexion, domicilioId);
  });
}

// ---------- HU11: datos del cliente (Ley 1581 de 2012) ----------

const DATOS_ELIMINADOS = 'Datos eliminados a solicitud del titular';

// PUT /domicilios/clientes/:id — Corrige los datos de un cliente que lo pide. Si cambia el
// celular y ese número ya es de otro cliente, responde 409.
async function corregirCliente({ clienteId, datos }) {
  const [r] = await pool
    .query(
      `UPDATE cliente
          SET nombre = ?, telefono = ?, direccion = ?, barrio = ?, referencia = ?
        WHERE id = ? AND telefono NOT LIKE 'eliminado-%'`,
      [datos.nombre, datos.telefono, datos.direccion, datos.barrio, datos.referencia, clienteId],
    )
    .catch((err) => {
      if (err.code === 'ER_DUP_ENTRY') {
        throw error(409, 'Ese celular ya es de otro cliente.');
      }
      throw err;
    });
  if (r.affectedRows === 0) throw error(404, 'El cliente no existe o sus datos ya se eliminaron.');
  const [[cliente]] = await pool.query(
    'SELECT id, nombre, telefono, direccion, barrio, referencia FROM cliente WHERE id = ?',
    [clienteId],
  );
  return cliente;
}

// DELETE /domicilios/clientes/:id — Elimina los datos personales de un cliente que lo pide.
// El registro no se borra porque sus pedidos pasados hacen parte de las ventas: se reemplazan
// el nombre, el celular y la dirección (también la copia guardada en cada domicilio). No se
// puede mientras tenga un domicilio en curso.
async function eliminarDatosCliente({ clienteId }) {
  return enTransaccion(async (conexion) => {
    const [[cliente]] = await conexion.query(
      "SELECT id FROM cliente WHERE id = ? AND telefono NOT LIKE 'eliminado-%' FOR UPDATE",
      [clienteId],
    );
    if (!cliente) throw error(404, 'El cliente no existe o sus datos ya se eliminaron.');
    const [[{ enCurso }]] = await conexion.query(
      `SELECT COUNT(*) AS enCurso FROM domicilio
        WHERE cliente_id = ? AND estado NOT IN ('entregado', 'cancelado')`,
      [clienteId],
    );
    if (enCurso > 0) {
      throw error(
        409,
        'El cliente tiene un domicilio en curso: elimina sus datos cuando se entregue o se cancele.',
      );
    }
    await conexion.query(
      `UPDATE cliente
          SET nombre = 'Cliente eliminado', telefono = CONCAT('eliminado-', id),
              direccion = ?, barrio = NULL, referencia = NULL
        WHERE id = ?`,
      [DATOS_ELIMINADOS, clienteId],
    );
    await conexion.query('UPDATE domicilio SET direccion_entrega = ? WHERE cliente_id = ?', [
      DATOS_ELIMINADOS,
      clienteId,
    ]);
    return { id: clienteId, eliminado: true };
  });
}

module.exports = {
  crear,
  cartaPublica,
  buscarClientePorTelefono,
  listar,
  avanzar,
  confirmarPago,
  cancelar,
  corregirCliente,
  eliminarDatosCliente,
};
