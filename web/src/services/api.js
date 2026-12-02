import axios from 'axios';

// Cliente HTTP único para toda la app.
// El tiempo de espera es largo porque el servidor gratuito de Render tarda
// hasta un minuto en despertar después de un rato sin uso.
const api = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL || ''}/api`,
  timeout: 70000,
});

// La sesión (SesionContext) le dice al cliente qué token usar y qué hacer si vence.
let obtenerToken = () => null;
let alVencerSesion = () => {};

export function configurarSesion({ token, vencida }) {
  obtenerToken = token;
  alVencerSesion = vencida;
}

api.interceptors.request.use((config) => {
  const token = obtenerToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (respuesta) => respuesta,
  (error) => {
    // Un 401 en cualquier ruta que no sea el login significa que la sesión venció
    // o que la cuenta ya no está activa: se cierra la sesión y se vuelve al ingreso.
    const esLogin = error.config?.url?.includes('/auth/login');
    if (error.response?.status === 401 && !esLogin) alVencerSesion(error.response.data?.error);
    return Promise.reject(error);
  },
);

// Mensaje para mostrarle a la persona, en español, sea cual sea el error.
export function mensajeDeError(error) {
  if (error.response?.data?.error) return error.response.data.error;
  if (error.code === 'ECONNABORTED') {
    return 'El servidor tardó demasiado en responder. Intenta de nuevo.';
  }
  return 'No hay conexión con el servidor. Revisa el internet e intenta de nuevo.';
}

export async function obtenerSalud() {
  const { data } = await api.get('/salud');
  return data;
}

// ---------- Sesión (HU01) ----------
export async function iniciarSesion(usuario, contrasena) {
  const { data } = await api.post('/auth/login', { usuario, contrasena });
  return data; // { token, usuario }
}

export async function quienSoy() {
  const { data } = await api.get('/auth/yo');
  return data.usuario;
}

// ---------- Usuarios (HU01, solo propietario) ----------
export async function listarUsuarios() {
  const { data } = await api.get('/usuarios');
  return data.usuarios;
}

export async function crearUsuario(datos) {
  const { data } = await api.post('/usuarios', datos);
  return data.usuario;
}

export async function actualizarUsuario(id, cambios) {
  const { data } = await api.put(`/usuarios/${id}`, cambios);
  return data.usuario;
}

// ---------- Carta (HU02) ----------
export async function listarCategorias() {
  const { data } = await api.get('/categorias');
  return data;
}

export async function crearCategoria(datos) {
  const { data } = await api.post('/categorias', datos);
  return data;
}

export async function actualizarCategoria(id, cambios) {
  const { data } = await api.patch(`/categorias/${id}`, cambios);
  return data;
}

export async function eliminarCategoria(id) {
  await api.delete(`/categorias/${id}`);
}

// filtros: { categoria_id, activos: true, disponibles: true }
export async function listarProductos(filtros = {}) {
  const { data } = await api.get('/productos', { params: filtros });
  return data;
}

export async function crearProducto(datos) {
  const { data } = await api.post('/productos', datos);
  return data;
}

export async function actualizarProducto(id, cambios) {
  const { data } = await api.patch(`/productos/${id}`, cambios);
  return data;
}

// ---------- Mesas (HU03) ----------
export async function listarMesas() {
  const { data } = await api.get('/mesas');
  return data;
}

export async function crearMesa(nombre) {
  const { data } = await api.post('/mesas', { nombre });
  return data;
}

export async function renombrarMesa(id, nombre) {
  const { data } = await api.patch(`/mesas/${id}`, { nombre });
  return data;
}

export async function eliminarMesa(id) {
  await api.delete(`/mesas/${id}`);
}

export async function quitarMesasLibres() {
  const { data } = await api.post('/mesas/quitar-libres');
  return data.cantidad;
}

// ---------- Pedidos (HU04) ----------
// datos: { mesaId, items: [{ productoId, cantidad, nota }], observaciones }
export async function crearPedido(datos) {
  const { data } = await api.post('/pedidos', datos);
  return data;
}

export async function obtenerPedido(id) {
  const { data } = await api.get(`/pedidos/${id}`);
  return data;
}

// ---------- Modificar pedido (HU05) ----------
// Cada una responde el pedido actualizado y `ajuste`: la tirilla que va a cocina.
// items: [{ productoId, cantidad, nota }]
export async function agregarAlPedido(pedidoId, items) {
  const { data } = await api.post(`/pedidos/${pedidoId}/items`, { items });
  return data;
}

// cambios: { cantidad?, nota?, motivo? } — bajar la cantidad exige motivo
export async function cambiarLineaPedido(pedidoId, itemId, cambios) {
  const { data } = await api.put(`/pedidos/${pedidoId}/items/${itemId}`, cambios);
  return data;
}

// Si era el único producto, el pedido queda anulado y la mesa libre
export async function quitarDelPedido(pedidoId, itemId, motivo) {
  const { data } = await api.delete(`/pedidos/${pedidoId}/items/${itemId}`, { data: { motivo } });
  return data;
}

// ---------- Cuenta (HU06) ----------
// El pedido pasa a 'por cobrar' y responde con `cuenta`: el texto de la tirilla de caja
export async function cerrarPedido(pedidoId) {
  const { data } = await api.patch(`/pedidos/${pedidoId}/cerrar`);
  return data;
}

// El cliente pidió algo más después de la cuenta: vuelve a 'abierto' (con motivo)
export async function reabrirPedido(pedidoId, motivo) {
  const { data } = await api.patch(`/pedidos/${pedidoId}/reabrir`, { motivo });
  return data;
}

// Bandeja del cajero: [{ id, mesa, mesero, subtotal, productos, cerrado_en, minutos }]
export async function listarPorCobrar() {
  const { data } = await api.get('/caja/por-cobrar');
  return data;
}

// ---------- Cobro y propina (HU07, HU08) ----------
// datos: { propina: { respuesta: 'aceptada' | 'modificada' | 'rechazada', valor? },
//          pagos: [{ medio: 'efectivo' | 'tarjeta' | 'transferencia', valor, referencia? }] }
// Responde el pedido pagado, con `pagos`, `propina` y `comprobante`.
// ---------- Impresión (HU16) ----------
// { cocina: { pendientes, conError, segundosEsperando, ultimoError, agenteConectado }, caja: {…} }
export async function estadoImpresion() {
  const { data } = await api.get('/impresion/estado');
  return data;
}

// tipo: 'comanda' | 'cuenta' | 'comprobante'. La tirilla sale marcada como REIMPRESIÓN.
export async function reimprimir(pedidoId, tipo) {
  const { data } = await api.post('/impresion/reimprimir', { pedidoId, tipo });
  return data;
}

export async function cobrarPedido(pedidoId, datos) {
  const { data } = await api.post(`/caja/pedidos/${pedidoId}/pagos`, datos);
  return data;
}

// Cierre de caja de un día ('AAAA-MM-DD'; sin fecha, hoy en Colombia)
export async function obtenerCierre(fecha) {
  const { data } = await api.get('/caja/cierre', { params: fecha ? { fecha } : {} });
  return data;
}

// HU17 — El cierre del día como archivo: formato 'excel' | 'pdf'. Responde { archivo, nombre }.
export async function descargarCierre(formato, fecha) {
  const respuesta = await api.get(`/caja/cierre/${formato}`, {
    params: fecha ? { fecha } : {},
    responseType: 'blob',
  });
  const nombre =
    /filename="([^"]+)"/.exec(respuesta.headers['content-disposition'] ?? '')?.[1] ??
    `cierre-caja.${formato === 'excel' ? 'xlsx' : 'pdf'}`;
  return { archivo: respuesta.data, nombre };
}

// ---------- Domicilios (HU09) — formulario público, sin sesión ----------
// { categorias: [{ id, nombre, productos: [{ id, nombre, descripcion, precio }] }],
//   valorEnvio, whatsapp, transferencia: { banco, tipo, numero, titular } }
export async function cartaDomicilio() {
  const { data } = await api.get('/domicilios/publico/carta');
  return data;
}

// datos: { autorizaDatos: true, items: [{ productoId, cantidad, nota }],
//          cliente: { nombre, telefono, direccion, barrio, referencia },
//          metodoPago: 'contra_entrega' | 'transferencia', observaciones }
// Responde { pedidoId, estado, items, subtotal, valorEnvio, total, pago } (pago solo si es
// transferencia: a dónde consignar y el WhatsApp para el comprobante).
export async function enviarDomicilio(datos) {
  const { data } = await api.post('/domicilios/publico', datos);
  return data;
}

// ---------- Domicilios por llamada o WhatsApp (HU10) — cajero y propietario ----------
// Mismo cuerpo que enviarDomicilio; queda con canal 'telefono_whatsapp' y el cajero de la sesión
export async function registrarDomicilio(datos) {
  const { data } = await api.post('/domicilios', datos);
  return data;
}

// Datos de un cliente ya registrado, o 404 si es nuevo:
// { id, nombre, telefono, direccion, barrio, referencia, autorizacionFecha, autorizacionMedio }
export async function buscarClientePorTelefono(telefono) {
  const { data } = await api.get('/domicilios/clientes', { params: { telefono } });
  return data;
}

// ---------- Seguimiento de domicilios (HU11) — cajero y propietario ----------
// Tablero: [{ id, pedidoId, estado, metodoPago, cliente, telefono, direccion, barrio,
//             items, subtotal, valorEnvio, total, minutos, motivoCancelacion }]
export async function listarDomicilios() {
  const { data } = await api.get('/domicilios');
  return data;
}

// Avanza un paso: 'en_preparacion' | 'en_camino' | 'entregado'.
// Al entregar uno contra entrega van los pagos: [{ medio, valor, referencia? }]
export async function avanzarDomicilio(id, estado, pagos) {
  const { data } = await api.patch(
    `/domicilios/${id}/estado`,
    pagos ? { estado, pagos } : { estado },
  );
  return data;
}

// Transferencia verificada: pasa de 'pendiente_pago' a 'recibido'
export async function confirmarPagoDomicilio(id, referencia) {
  const { data } = await api.patch(`/domicilios/${id}/confirmar-pago`, {
    referencia: referencia || null,
  });
  return data;
}

export async function cancelarDomicilio(id, motivo) {
  const { data } = await api.patch(`/domicilios/${id}/cancelar`, { motivo });
  return data;
}

// Ley 1581 de 2012: corregir o eliminar los datos de un cliente que lo pida
export async function corregirCliente(id, datos) {
  const { data } = await api.put(`/domicilios/clientes/${id}`, datos);
  return data;
}

export async function eliminarDatosCliente(id) {
  const { data } = await api.delete(`/domicilios/clientes/${id}`);
  return data;
}

export default api;
