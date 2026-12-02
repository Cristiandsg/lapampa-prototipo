// HU17 — Exportar el cierre de caja del día a Excel y a PDF
const ExcelJS = require('exceljs');
const { crearCuenta, tokenDe, app, pool, request } = require('./apoyo/ayudas');

const token = {};
let total;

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

const como = (rol, req) => (rol ? req.set('Authorization', `Bearer ${token[rol]}`) : req);

// Un domicilio contra entrega entregado y cobrado en efectivo: deja consumo y envío en el cierre
async function ventaDelDia() {
  const [[chumblun]] = await pool.query(
    "SELECT id, precio FROM producto WHERE nombre = 'Chumblún'",
  );
  const res = await como(
    'cajero',
    request(app)
      .post('/api/domicilios')
      .send({
        autorizaDatos: true,
        items: [{ productoId: chumblun.id, cantidad: 1 }],
        cliente: { nombre: 'Doña Eulalia', telefono: '3157778899', direccion: 'Calle 70 # 1A-25' },
        metodoPago: 'contra_entrega',
      }),
  );
  total = Number(chumblun.precio) + 7000;
  const id = res.body.domicilioId;
  for (const estado of ['en_preparacion', 'en_camino']) {
    await como('cajero', request(app).patch(`/api/domicilios/${id}/estado`).send({ estado }));
  }
  const entregado = await como(
    'cajero',
    request(app)
      .patch(`/api/domicilios/${id}/estado`)
      .send({ estado: 'entregado', pagos: [{ medio: 'efectivo', valor: total }] }),
  );
  expect(entregado.status).toBe(200);
}

// Supertest no junta los binarios por sí solo
const binario = (req) =>
  req.buffer(true).parse((res, listo) => {
    const partes = [];
    res.on('data', (p) => partes.push(p));
    res.on('end', () => listo(null, Buffer.concat(partes)));
  });

beforeAll(async () => {
  await limpiar();
  await crearCuenta('exportar.cajero', 'cajero');
  await crearCuenta('exportar.propietario', 'propietario');
  await crearCuenta('exportar.mesero', 'mesero');
  token.cajero = await tokenDe('exportar.cajero');
  token.propietario = await tokenDe('exportar.propietario');
  token.mesero = await tokenDe('exportar.mesero');
  await pool.query('UPDATE producto SET activo = TRUE, agotado_hoy = FALSE');
  await pool.query('UPDATE categoria SET activa = TRUE');
  await ventaDelDia();
});

afterAll(async () => {
  await limpiar();
  await pool.end();
});

describe('Exportar el cierre de caja a Excel', () => {
  it('descarga un .xlsx con el día, el total recaudado y quién lo generó', async () => {
    const res = await binario(como('propietario', request(app).get('/api/caja/cierre/excel')));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="cierre-caja-\d{4}-\d{2}-\d{2}\.xlsx"/,
    );

    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(res.body);
    const hoja = libro.getWorksheet('Cierre de caja');
    const filas = [];
    hoja.eachRow((fila) => filas.push(fila.values.slice(1)));
    const buscar = (texto) => filas.find((f) => String(f[0]).startsWith(texto));

    expect(buscar('La Pampa Gastro Bar')).toBeDefined();
    expect(buscar('Generado por')[0]).toMatch(/Prueba exportar\.propietario/);
    expect(buscar('Efectivo')).toEqual(['Efectivo', 1, total]);
    expect(buscar('Envíos de domicilios')[2]).toBe(7000);
    expect(buscar('Total recaudado')[2]).toBe(total);
    expect(buscar('Documento interno')).toBeDefined(); // nunca dice "factura" como título
  });

  it('acepta un día anterior y uno sin ventas sale en ceros', async () => {
    const res = await binario(
      como('cajero', request(app).get('/api/caja/cierre/excel').query({ fecha: '2026-01-02' })),
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/cierre-caja-2026-01-02\.xlsx/);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(res.body);
    const filas = [];
    libro.getWorksheet('Cierre de caja').eachRow((f) => filas.push(f.values.slice(1)));
    expect(filas.find((f) => f[0] === 'Total recaudado')[2]).toBe(0);
  });
});

describe('Exportar el cierre de caja a PDF', () => {
  it('descarga un PDF del día', async () => {
    const res = await binario(como('cajero', request(app).get('/api/caja/cierre/pdf')));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/cierre-caja-\d{4}-\d{2}-\d{2}\.pdf/);
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('Permisos y validación', () => {
  it('una fecha mal escrita responde 400', async () => {
    const res = await como(
      'cajero',
      request(app).get('/api/caja/cierre/pdf').query({ fecha: '30/11/2026' }),
    );
    expect(res.status).toBe(400);
  });

  it('un mesero no puede exportar el cierre (403)', async () => {
    expect((await como('mesero', request(app).get('/api/caja/cierre/excel'))).status).toBe(403);
    expect((await como('mesero', request(app).get('/api/caja/cierre/pdf'))).status).toBe(403);
  });

  it('sin sesión responde 401', async () => {
    expect((await request(app).get('/api/caja/cierre/excel')).status).toBe(401);
  });
});
