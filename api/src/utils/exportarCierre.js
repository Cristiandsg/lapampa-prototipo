// HU17 — Exporta el cierre de caja (HU07, HU08 y envíos de HU11) a Excel y a PDF, para que el
// propietario lo guarde, lo imprima o se lo pase al contador. Es un documento interno: no es
// una factura (la facturación electrónica DIAN está fuera del alcance).
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

const MEDIO = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };
const NEGOCIO = 'La Pampa Gastro Bar';
const AVISO = 'Documento interno de control. No es una factura.';

const pesos = (n) => `$${Math.round(n).toLocaleString('es-CO')}`;

// La hora en que se generó, siempre en hora de Colombia aunque el servidor esté en otro país
const ahoraColombia = () =>
  new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota', hour12: false });

// Las filas que van en los dos formatos, para que el Excel y el PDF digan exactamente lo mismo
function resumen(cierre) {
  const ventas = [
    ['Consumo (ventas del gastrobar)', cierre.consumo],
    ['Propinas (son de los meseros)', cierre.propinas.total],
  ];
  if (cierre.envios?.domicilios > 0) {
    ventas.push([`Envíos de domicilios (${cierre.envios.domicilios})`, cierre.envios.total]);
  }
  return {
    medios: cierre.porMedio.map((m) => [MEDIO[m.medio], m.pagos, m.total]),
    ventas,
    meseros: cierre.propinas.porMesero.map((p) => [
      p.mesero,
      p.pedidos,
      p.aceptadas,
      p.modificadas,
      p.rechazadas,
      p.total,
    ]),
  };
}

// ---------- Excel ----------

async function cierreExcel(cierre, generadoPor) {
  const { medios, ventas, meseros } = resumen(cierre);
  const libro = new ExcelJS.Workbook();
  libro.creator = NEGOCIO;
  const hoja = libro.addWorksheet('Cierre de caja');
  hoja.columns = [
    { width: 36 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
  ];
  const formatoPesos = '"$"#,##0';

  const titulo = (texto) => {
    const fila = hoja.addRow([texto]);
    fila.font = { bold: true, size: 12 };
    return fila;
  };
  const encabezado = (valores) => {
    const fila = hoja.addRow(valores);
    fila.font = { bold: true };
    fila.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8B95E' } };
    });
  };

  hoja.addRow([`${NEGOCIO} — Cierre de caja`]).font = { bold: true, size: 14 };
  hoja.addRow([`Día: ${cierre.fecha}`]);
  hoja.addRow([`Generado por ${generadoPor} el ${ahoraColombia()}`]);
  hoja.addRow([]);

  titulo('Recaudado por medio de pago');
  encabezado(['Medio', 'Pagos', 'Total']);
  for (const [medio, pagos, total] of medios) hoja.addRow([medio, pagos, total]);
  const filaTotal = hoja.addRow(['Total recaudado', '', cierre.totalRecaudado]);
  filaTotal.font = { bold: true };
  hoja.addRow([]);

  titulo('Ventas y propinas');
  for (const [concepto, valor] of ventas) hoja.addRow([concepto, '', valor]);
  hoja.addRow(['Total recaudado', '', cierre.totalRecaudado]).font = { bold: true };
  hoja.addRow([`Pedidos pagados: ${cierre.pedidosPagados}`]);
  hoja.addRow([]);

  titulo('Propinas por mesero');
  encabezado(['Mesero', 'Mesas', 'Aceptaron', 'Otro valor', 'Sin propina', 'Total']);
  if (meseros.length === 0) hoja.addRow(['No hay propinas registradas este día.']);
  for (const fila of meseros) hoja.addRow(fila);

  if (cierre.porCobrar.cantidad > 0) {
    hoja.addRow([]);
    hoja.addRow([
      `Quedaron ${cierre.porCobrar.cantidad} cuentas por cobrar (${pesos(cierre.porCobrar.total)}).`,
    ]).font = { bold: true, color: { argb: 'FFA63D25' } };
  }
  hoja.addRow([]);
  hoja.addRow([AVISO]).font = { italic: true };

  // Los valores en pesos van en la última columna con datos de cada tabla
  hoja.eachRow((fila) => {
    fila.eachCell((celda, columna) => {
      const esPesos = typeof celda.value === 'number' && (columna === 3 || columna === 6);
      if (esPesos) celda.numFmt = formatoPesos;
    });
  });

  return Buffer.from(await libro.xlsx.writeBuffer());
}

// ---------- PDF ----------

function cierrePdf(cierre, generadoPor) {
  const { medios, ventas, meseros } = resumen(cierre);
  const doc = new PDFDocument({ size: 'LETTER', margin: 56, info: { Title: 'Cierre de caja' } });
  const partes = [];
  doc.on('data', (p) => partes.push(p));
  const listo = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(partes))));

  const ancho = doc.page.width - 112;
  const cafe = '#4A3418';

  doc.fillColor(cafe).font('Helvetica-Bold').fontSize(18).text(NEGOCIO);
  doc.fontSize(14).text('Cierre de caja');
  doc.moveDown(0.3).font('Helvetica').fontSize(10);
  doc.text(`Día: ${cierre.fecha}`);
  doc.text(`Generado por ${generadoPor} el ${ahoraColombia()}`);

  const seccion = (texto) => {
    doc.moveDown(1).font('Helvetica-Bold').fontSize(12).text(texto.toUpperCase());
    doc.moveDown(0.3).font('Helvetica').fontSize(10);
  };
  // Una fila de tabla: textos a la izquierda y el último valor (pesos) a la derecha
  const fila = (columnas, { negrita = false } = {}) => {
    const y = doc.y;
    const ultimo = columnas.length - 1;
    const anchoColumna = (ancho - 200) / Math.max(ultimo, 1);
    doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica');
    columnas.forEach((valor, i) => {
      const texto = i === ultimo && typeof valor === 'number' ? pesos(valor) : String(valor);
      if (i === 0) doc.text(texto, 56, y, { width: 200 });
      else if (i === ultimo) doc.text(texto, 56, y, { width: ancho, align: 'right' });
      else doc.text(texto, 256 + (i - 1) * anchoColumna, y, { width: anchoColumna });
    });
    doc.moveDown(0.4);
  };

  seccion('Recaudado por medio de pago');
  fila(['Medio', 'Pagos', 'Total'], { negrita: true });
  for (const m of medios) fila(m);
  fila(['Total recaudado', '', cierre.totalRecaudado], { negrita: true });

  seccion('Ventas y propinas');
  for (const [concepto, valor] of ventas) fila([concepto, valor]);
  fila(['Total recaudado', cierre.totalRecaudado], { negrita: true });
  fila([`Pedidos pagados: ${cierre.pedidosPagados}`, '']);

  seccion('Propinas por mesero');
  if (meseros.length === 0) {
    doc.text('No hay propinas registradas este día.');
  } else {
    fila(['Mesero', 'Mesas', 'Sí / otro / no', 'Total'], { negrita: true });
    for (const [mesero, mesas, si, otro, no, total] of meseros) {
      fila([mesero, mesas, `${si} / ${otro} / ${no}`, total]);
    }
  }

  if (cierre.porCobrar.cantidad > 0) {
    doc.moveDown(1).fillColor('#A63D25').font('Helvetica-Bold');
    doc.text(
      `Quedaron ${cierre.porCobrar.cantidad} cuentas por cobrar (${pesos(cierre.porCobrar.total)}).`,
      56,
      doc.y,
      { width: ancho },
    );
    doc.fillColor(cafe);
  }
  doc.moveDown(2).font('Helvetica-Oblique').fontSize(9).text(AVISO, 56, doc.y, { width: ancho });
  doc.end();
  return listo;
}

module.exports = { cierreExcel, cierrePdf };
