// HU11 — Seguimiento de domicilios por estado, confirmación de transferencias, cobro al
// entregar, cancelación con motivo y datos del cliente (Ley 1581 de 2012)
const { crearCuenta, tokenDe, app, pool, request } = require('./apoyo/ayudas');

let chumblun;
let cajeroId;
const token = {};
const ENVIO = 7000;

async function limpiar() {
  await pool.query('DELETE FROM trabajo_impresion');
  await pool.query('DELETE FROM pago');
  await pool.query('DELETE FROM propina');
  await pool.query('DELETE FROM domicilio');
  await pool.query('DELETE FROM detalle_pedido');
  await pool.query('DELETE FROM pedido');
  await pool.query('DELETE FROM cliente');
  await pool.query("DELETE FROM historial_cambio WHERE entidad IN ('pedido', 'domicilio')");
}

beforeAll(async () => {
  await limpiar();
  [[chumblun]] = await pool.query("SELECT id, precio FROM producto WHERE nombre = 'Chumblún'");
  chumblun.precio = Number(chumblun.precio);
  cajeroId = await crearCuenta('seguimiento.cajero', 'cajero');
  await crearCuenta('seguimiento.propietario', 'propietario');
  await crearCuenta('seguimiento.mesero', 'mesero');
  token.cajero = await tokenDe('seguimiento.cajero');
  token.propietario = await tokenDe('seguimiento.propietario');
  token.mesero = await tokenDe('seguimiento.mesero');
});

beforeEach(async () => {
  await limpiar();
  await pool.query('UPDATE producto SET activo = TRUE, agotado_hoy = FALSE');
  await pool.query('UPDATE categoria SET activa = TRUE');
});

afterAll(async () => {
  await limpiar();
  await pool.end();
});

const como = (rol, req) => (rol ? req.set('Authorization', `Bearer ${token[rol]}`) : req);

// Registra un domicilio como lo haría el cajero (HU10) y devuelve la respuesta
async function nuevoDomicilio({ metodoPago = 'contra_entrega', telefono = '3157778899' } = {}) {
  const res = await como(
    'cajero',
    request(app)
      .post('/api/domicilios')
      .send({
        autorizaDatos: true,
        items: [{ productoId: chumblun.id, cantidad: 2 }],
        cliente: {
          nombre: 'Doña Eulalia Riascos',
          telefono,
          direccion: 'Calle 70 # 1A-25',
          barrio: 'La Primavera',
        },
        metodoPago,
      }),
  );
  expect(res.status).toBe(201);
  return res.body;
}

const total = () => chumblun.precio * 2 + ENVIO;

const avanzar = (id, cuerpo, rol = 'cajero') =>
  como(rol, request(app).patch(`/api/domicilios/${id}/estado`).send(cuerpo));
const confirmar = (id, cuerpo = {}, rol = 'cajero') =>
  como(rol, request(app).patch(`/api/domicilios/${id}/confirmar-pago`).send(cuerpo));
const cancelar = (id, cuerpo, rol = 'cajero') =>
  como(rol, request(app).patch(`/api/domicilios/${id}/cancelar`).send(cuerpo));
const tablero = (rol = 'cajero') => como(rol, request(app).get('/api/domicilios'));

// Lleva un domicilio contra entrega hasta 'en camino'
async function hastaEnCamino(id) {
  expect((await avanzar(id, { estado: 'en_preparacion' })).status).toBe(200);
  expect((await avanzar(id, { estado: 'en_camino' })).status).toBe(200);
}

describe('Tablero de domicilios', () => {
  it('el cajero ve los domicilios activos con cliente, productos, total y minutos', async () => {
    const d = await nuevoDomicilio();
    const res = await tablero();
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: d.domicilioId,
      pedidoId: d.pedidoId,
      estado: 'recibido',
      metodoPago: 'contra_entrega',
      cliente: 'Doña Eulalia Riascos',
      telefono: '3157778899',
      subtotal: chumblun.precio * 2,
      valorEnvio: ENVIO,
      total: total(),
      minutos: 0,
      items: [{ nombre: 'Chumblún', cantidad: 2, nota: null }],
    });
  });

  it('el propietario también lo ve', async () => {
    await nuevoDomicilio();
    expect((await tablero('propietario')).status).toBe(200);
  });

  it('un mesero no puede ver el tablero (403)', async () => {
    expect((await tablero('mesero')).status).toBe(403);
  });

  it('sin sesión responde 401', async () => {
    expect((await tablero(null)).status).toBe(401);
  });

  it('los entregados de días anteriores ya no aparecen; los de hoy sí', async () => {
    const viejo = await nuevoDomicilio();
    const deHoy = await nuevoDomicilio({ telefono: '3001112233' });
    await pool.query(
      "UPDATE domicilio SET estado = 'entregado', actualizado_en = NOW() - INTERVAL 2 DAY WHERE id = ?",
      [viejo.domicilioId],
    );
    const res = await tablero();
    expect(res.body.map((d) => d.id)).toEqual([deHoy.domicilioId]);
  });
});

describe('Avanzar el estado en orden', () => {
  it('pasa de recibido a en preparación y guarda la hora y quién lo hizo', async () => {
    const d = await nuevoDomicilio();
    const res = await avanzar(d.domicilioId, { estado: 'en_preparacion' });
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('en_preparacion');

    const [historial] = await pool.query(
      `SELECT accion, valor_anterior, valor_nuevo, usuario_id, creado_en FROM historial_cambio
        WHERE entidad = 'domicilio' AND entidad_id = ? AND accion = 'cambiar_estado'`,
      [d.domicilioId],
    );
    expect(historial).toHaveLength(1);
    expect(historial[0]).toMatchObject({
      valor_anterior: 'recibido',
      valor_nuevo: 'en_preparacion',
      usuario_id: cajeroId,
    });
    expect(historial[0].creado_en).toBeInstanceOf(Date);
  });

  it('no se salta pasos: de recibido no pasa directo a en camino (409)', async () => {
    const d = await nuevoDomicilio();
    const res = await avanzar(d.domicilioId, { estado: 'en_camino' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/en orden/);
  });

  it('ningún domicilio llega a entregado sin haber estado en camino (409)', async () => {
    const d = await nuevoDomicilio();
    await avanzar(d.domicilioId, { estado: 'en_preparacion' });
    const res = await avanzar(d.domicilioId, {
      estado: 'entregado',
      pagos: [{ medio: 'efectivo', valor: total() }],
    });
    expect(res.status).toBe(409);
    const [pagos] = await pool.query('SELECT * FROM pago');
    expect(pagos).toHaveLength(0);
  });

  it('no se devuelve a un estado anterior (409)', async () => {
    const d = await nuevoDomicilio();
    await hastaEnCamino(d.domicilioId);
    expect((await avanzar(d.domicilioId, { estado: 'en_preparacion' })).status).toBe(409);
  });

  it('un estado que no existe o que no se puede pedir responde 400', async () => {
    const d = await nuevoDomicilio();
    expect((await avanzar(d.domicilioId, { estado: 'volando' })).status).toBe(400);
    expect((await avanzar(d.domicilioId, { estado: 'cancelado' })).status).toBe(400);
    expect((await avanzar(d.domicilioId, {})).status).toBe(400);
  });

  it('un domicilio que no existe responde 404 y un id inválido 400', async () => {
    expect((await avanzar(999999, { estado: 'en_preparacion' })).status).toBe(404);
    expect((await avanzar('abc', { estado: 'en_preparacion' })).status).toBe(400);
  });

  it('no acepta pagos antes de entregar (400)', async () => {
    const d = await nuevoDomicilio();
    const res = await avanzar(d.domicilioId, {
      estado: 'en_preparacion',
      pagos: [{ medio: 'efectivo', valor: total() }],
    });
    expect(res.status).toBe(400);
  });

  it('si dos personas lo avanzan al tiempo, solo una lo logra', async () => {
    const d = await nuevoDomicilio();
    const [a, b] = await Promise.all([
      avanzar(d.domicilioId, { estado: 'en_preparacion' }),
      avanzar(d.domicilioId, { estado: 'en_preparacion' }, 'propietario'),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it('un mesero no puede avanzar un domicilio (403)', async () => {
    const d = await nuevoDomicilio();
    expect((await avanzar(d.domicilioId, { estado: 'en_preparacion' }, 'mesero')).status).toBe(403);
  });

  it('sin sesión responde 401', async () => {
    const d = await nuevoDomicilio();
    expect((await avanzar(d.domicilioId, { estado: 'en_preparacion' }, null)).status).toBe(401);
  });
});

describe('Entregar un domicilio contra entrega', () => {
  it('registra el pago, deja el pedido pagado y el cierre de caja suma el envío', async () => {
    const d = await nuevoDomicilio();
    await hastaEnCamino(d.domicilioId);
    const res = await avanzar(d.domicilioId, {
      estado: 'entregado',
      pagos: [
        { medio: 'efectivo', valor: 20000 },
        { medio: 'transferencia', valor: total() - 20000, referencia: '  N123  ' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('entregado');

    const [pagos] = await pool.query(
      'SELECT medio, valor, referencia, cajero_id FROM pago WHERE pedido_id = ? ORDER BY id',
      [d.pedidoId],
    );
    expect(pagos.map((p) => [p.medio, Number(p.valor), p.referencia, p.cajero_id])).toEqual([
      ['efectivo', 20000, null, cajeroId],
      ['transferencia', total() - 20000, 'N123', cajeroId],
    ]);
    const [[pedido]] = await pool.query('SELECT estado, pagado_en FROM pedido WHERE id = ?', [
      d.pedidoId,
    ]);
    expect(pedido.estado).toBe('pagado');
    expect(pedido.pagado_en).not.toBeNull();

    const cierre = await como('cajero', request(app).get('/api/caja/cierre'));
    expect(cierre.body.envios).toEqual({ total: ENVIO, domicilios: 1 });
    expect(cierre.body.consumo + cierre.body.propinas.total + cierre.body.envios.total).toBe(
      cierre.body.totalRecaudado,
    );
  });

  it('sin pagos no se puede marcar entregado (400)', async () => {
    const d = await nuevoDomicilio();
    await hastaEnCamino(d.domicilioId);
    const res = await avanzar(d.domicilioId, { estado: 'entregado' });
    expect(res.status).toBe(400);
    const [[domicilio]] = await pool.query('SELECT estado FROM domicilio WHERE id = ?', [
      d.domicilioId,
    ]);
    expect(domicilio.estado).toBe('en_camino');
  });

  it('si los pagos no suman el pedido más el envío, no se guarda nada (400)', async () => {
    const d = await nuevoDomicilio();
    await hastaEnCamino(d.domicilioId);
    const res = await avanzar(d.domicilioId, {
      estado: 'entregado',
      pagos: [{ medio: 'efectivo', valor: chumblun.precio * 2 }], // sin el envío
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Faltan \$7\.000/);
    const [pagos] = await pool.query('SELECT * FROM pago');
    expect(pagos).toHaveLength(0);
  });

  it('un medio de pago inventado o un valor negativo responde 400, nunca 500', async () => {
    const d = await nuevoDomicilio();
    await hastaEnCamino(d.domicilioId);
    expect(
      (
        await avanzar(d.domicilioId, {
          estado: 'entregado',
          pagos: [{ medio: 'bitcoin', valor: total() }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await avanzar(d.domicilioId, {
          estado: 'entregado',
          pagos: [{ medio: 'efectivo', valor: -5 }],
        })
      ).status,
    ).toBe(400);
  });
});

describe('Confirmar el pago de una transferencia', () => {
  it('mientras no se confirme, el domicilio no pasa a preparación (409)', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    expect(d.estado).toBe('pendiente_pago');
    const res = await avanzar(d.domicilioId, { estado: 'en_preparacion' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/pendiente de pago/);
  });

  it('al confirmar registra el pago, pasa a recibido y manda la comanda a cocina', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    const [antes] = await pool.query('SELECT * FROM trabajo_impresion WHERE pedido_id = ?', [
      d.pedidoId,
    ]);
    expect(antes).toHaveLength(0); // sin pago no se prepara

    const res = await confirmar(d.domicilioId, { referencia: 'Nequi 4455' });
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('recibido');
    expect(res.body.pagoConfirmadoEn).not.toBeNull();

    const [[domicilio]] = await pool.query(
      'SELECT pago_confirmado_por FROM domicilio WHERE id = ?',
      [d.domicilioId],
    );
    expect(domicilio.pago_confirmado_por).toBe(cajeroId);
    const [pagos] = await pool.query(
      'SELECT medio, valor, referencia FROM pago WHERE pedido_id = ?',
      [d.pedidoId],
    );
    expect(pagos.map((p) => [p.medio, Number(p.valor), p.referencia])).toEqual([
      ['transferencia', total(), 'Nequi 4455'],
    ]);
    const [cola] = await pool.query(
      'SELECT tipo, impresora FROM trabajo_impresion WHERE pedido_id = ?',
      [d.pedidoId],
    );
    expect(cola).toEqual([{ tipo: 'comanda', impresora: 'cocina' }]);

    // Ya pagado: avanza normal y al entregarlo no se cobra otra vez
    await hastaEnCamino(d.domicilioId);
    expect(
      (
        await avanzar(d.domicilioId, {
          estado: 'entregado',
          pagos: [{ medio: 'efectivo', valor: total() }],
        })
      ).status,
    ).toBe(400);
    expect((await avanzar(d.domicilioId, { estado: 'entregado' })).status).toBe(200);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM pago WHERE pedido_id = ?', [
      d.pedidoId,
    ]);
    expect(n).toBe(1);
  });

  it('no se confirma dos veces (409)', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    expect((await confirmar(d.domicilioId)).status).toBe(200);
    expect((await confirmar(d.domicilioId)).status).toBe(409);
  });

  it('un domicilio contra entrega no tiene pago que confirmar (409)', async () => {
    const d = await nuevoDomicilio();
    expect((await confirmar(d.domicilioId)).status).toBe(409);
  });

  it('una referencia muy larga responde 400', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    expect((await confirmar(d.domicilioId, { referencia: 'x'.repeat(61) })).status).toBe(400);
  });

  it('un mesero no puede confirmar pagos (403)', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    expect((await confirmar(d.domicilioId, {}, 'mesero')).status).toBe(403);
  });
});

describe('Cancelar un domicilio', () => {
  it('se cancela con motivo y el pedido queda anulado', async () => {
    const d = await nuevoDomicilio();
    const res = await cancelar(d.domicilioId, { motivo: 'El cliente ya no lo quiere' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      estado: 'cancelado',
      motivoCancelacion: 'El cliente ya no lo quiere',
    });
    const [[pedido]] = await pool.query('SELECT estado FROM pedido WHERE id = ?', [d.pedidoId]);
    expect(pedido.estado).toBe('cancelado');
    const [[historial]] = await pool.query(
      `SELECT motivo, usuario_id FROM historial_cambio
        WHERE entidad = 'domicilio' AND entidad_id = ? AND accion = 'cancelar'`,
      [d.domicilioId],
    );
    expect(historial).toEqual({ motivo: 'El cliente ya no lo quiere', usuario_id: cajeroId });
  });

  it('sin motivo no se cancela (400)', async () => {
    const d = await nuevoDomicilio();
    expect((await cancelar(d.domicilioId, {})).status).toBe(400);
    expect((await cancelar(d.domicilioId, { motivo: '  ' })).status).toBe(400);
  });

  it('una transferencia ya confirmada no se cancela desde el sistema (409)', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    await confirmar(d.domicilioId);
    const res = await cancelar(d.domicilioId, { motivo: 'Se quedó sin producto' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/pago registrado/);
  });

  it('una transferencia sin confirmar sí se puede cancelar', async () => {
    const d = await nuevoDomicilio({ metodoPago: 'transferencia' });
    expect((await cancelar(d.domicilioId, { motivo: 'Nunca mandó el comprobante' })).status).toBe(
      200,
    );
  });

  it('un domicilio entregado o cancelado ya no cambia (409)', async () => {
    const d = await nuevoDomicilio();
    await cancelar(d.domicilioId, { motivo: 'Dirección equivocada' });
    expect((await cancelar(d.domicilioId, { motivo: 'Otra vez' })).status).toBe(409);
    expect((await avanzar(d.domicilioId, { estado: 'en_preparacion' })).status).toBe(409);
  });

  it('un mesero no puede cancelar (403)', async () => {
    const d = await nuevoDomicilio();
    expect((await cancelar(d.domicilioId, { motivo: 'No' }, 'mesero')).status).toBe(403);
  });
});

describe('Datos del cliente (Ley 1581 de 2012)', () => {
  const datosNuevos = {
    nombre: 'Eulalia Riascos Valencia',
    telefono: '315 777 8899',
    direccion: 'Calle 70 # 1A-27',
    barrio: 'La Primavera',
    referencia: 'Portón verde',
  };
  const corregir = (id, cuerpo, rol = 'cajero') =>
    como(rol, request(app).put(`/api/domicilios/clientes/${id}`).send(cuerpo));
  const eliminar = (id, rol = 'cajero') =>
    como(rol, request(app).delete(`/api/domicilios/clientes/${id}`));
  const idCliente = async () => {
    const [[c]] = await pool.query('SELECT id FROM cliente LIMIT 1');
    return c.id;
  };

  it('el cajero corrige los datos que el cliente pide cambiar', async () => {
    await nuevoDomicilio();
    const id = await idCliente();
    const res = await corregir(id, datosNuevos);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      nombre: 'Eulalia Riascos Valencia',
      telefono: '3157778899',
      direccion: 'Calle 70 # 1A-27',
      referencia: 'Portón verde',
    });
  });

  it('no deja poner el celular de otro cliente (409) ni datos inválidos (400)', async () => {
    await nuevoDomicilio();
    await nuevoDomicilio({ telefono: '3001112233' });
    const [[c]] = await pool.query("SELECT id FROM cliente WHERE telefono = '3001112233'");
    expect((await corregir(c.id, datosNuevos)).status).toBe(409);
    expect((await corregir(c.id, { ...datosNuevos, telefono: '123' })).status).toBe(400);
    expect((await corregir(c.id, { ...datosNuevos, nombre: '' })).status).toBe(400);
  });

  it('un cliente que no existe responde 404', async () => {
    expect((await corregir(999999, datosNuevos)).status).toBe(404);
    expect((await eliminar(999999)).status).toBe(404);
  });

  it('no se eliminan los datos mientras tenga un domicilio en curso (409)', async () => {
    await nuevoDomicilio();
    const res = await eliminar(await idCliente());
    expect(res.status).toBe(409);
  });

  it('elimina los datos personales y conserva el pedido para las ventas', async () => {
    const d = await nuevoDomicilio();
    await cancelar(d.domicilioId, { motivo: 'Cliente canceló' });
    const id = await idCliente();
    const res = await eliminar(id);
    expect(res.status).toBe(200);

    const [[cliente]] = await pool.query('SELECT * FROM cliente WHERE id = ?', [id]);
    expect(cliente).toMatchObject({
      nombre: 'Cliente eliminado',
      telefono: `eliminado-${id}`,
      barrio: null,
      referencia: null,
    });
    const [[domicilio]] = await pool.query('SELECT direccion_entrega FROM domicilio WHERE id = ?', [
      d.domicilioId,
    ]);
    expect(domicilio.direccion_entrega).toMatch(/eliminados/);
    const [[pedido]] = await pool.query('SELECT id FROM pedido WHERE id = ?', [d.pedidoId]);
    expect(pedido).toBeDefined();

    // Ya no aparece al buscarlo por su celular, y no se puede eliminar dos veces
    const buscar = await como(
      'cajero',
      request(app).get('/api/domicilios/clientes').query({ telefono: '3157778899' }),
    );
    expect(buscar.status).toBe(404);
    expect((await eliminar(id)).status).toBe(404);
  });

  it('un mesero no puede corregir ni eliminar datos de clientes (403)', async () => {
    await nuevoDomicilio();
    const id = await idCliente();
    expect((await corregir(id, datosNuevos, 'mesero')).status).toBe(403);
    expect((await eliminar(id, 'mesero')).status).toBe(403);
  });
});
