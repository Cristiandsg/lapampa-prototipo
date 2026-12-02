# API de La Pampa

Base: `https://lapampa-api.onrender.com/api` en la nube y `http://localhost:3000/api` en local. Todas las respuestas son JSON; los errores traen `{ "error": "mensaje en español" }`.

## Sesión y permisos (HU01)

Las rutas protegidas piden el encabezado `Authorization: Bearer <token>`. El token dura 12 horas (`JWT_EXPIRA`).

| Código | Cuándo |
|---|---|
| 401 | No hay token, el token venció o la cuenta ya no está activa |
| 403 | La cuenta no tiene el rol que pide la ruta |
| 423 | Cuenta bloqueada por 5 intentos fallidos seguidos (10 minutos) |

En el backend, cada ruta nueva se protege así:

```js
const { verificarToken, permitirRoles } = require('../middlewares/autenticacion');
router.post('/', verificarToken, permitirRoles('propietario', 'cajero'), controlador.crear);
// En el controlador, req.usuario = { id, nombre, usuario, rol }: es quien hizo la operación.
```

## Rutas

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| GET | `/salud` | Público | Estado de la API y de la base de datos |
| POST | `/auth/login` | Público | `{ usuario, contrasena }` → `{ token, usuario: { id, nombre, usuario, rol } }` |
| GET | `/auth/yo` | Con sesión | Datos actuales de quien tiene la sesión |
| GET | `/usuarios` | Propietario | Lista de cuentas (sin contraseñas) |
| GET | `/usuarios/roles` | Propietario | Roles: propietario, cajero, mesero |
| POST | `/usuarios` | Propietario | `{ nombre, usuario, contrasena, rol }` → crea la cuenta (409 si el usuario ya existe) |
| PUT | `/usuarios/:id` | Propietario | Cualquiera de `{ nombre, rol, contrasena, activo }`. Cambiar la contraseña desbloquea la cuenta. El propietario no puede desactivarse ni quitarse el rol a sí mismo |
| GET | `/categorias` | Con sesión | Categorías en el orden de la carta (`?activas=true` para ocultar las desactivadas) |
| POST | `/categorias` | Propietario | `{ nombre, orden? }` (409 si el nombre ya existe) |
| PATCH | `/categorias/:id` | Propietario | Cualquiera de `{ nombre, orden, activa }`. Una categoría desactivada saca sus productos de los pedidos |
| DELETE | `/categorias/:id` | Propietario | Solo si no tiene productos (si tiene, 409: se desactiva) |
| GET | `/productos` | Con sesión | Carta completa. Filtros: `categoria_id`, `activos=true` y `disponibles=true` (activo, no agotado y de categoría activa: lo que se puede pedir hoy, para HU04 y HU09) |
| GET | `/productos/:id` | Con sesión | Un producto |
| POST | `/productos` | Propietario | `{ categoriaId, nombre, descripcion?, precio }`; precio mayor a cero (409 si el nombre ya existe) |
| PATCH | `/productos/:id` | Propietario; mesero y cajero solo `agotadoHoy` | Cualquiera de `{ categoriaId, nombre, descripcion, precio, activo, agotadoHoy }`. No hay DELETE: los productos se desactivan con `{ "activo": false }` |
| GET | `/mesas` | Con sesión | Mesas activas de la jornada con su estado (`libre`, `ocupada`, `por_cobrar`), quién la creó y el resumen del pedido vigente (`pedido: { id, total, minutos }` o `null`) |
| POST | `/mesas` | Mesero, propietario | `{ nombre }` libre, de 1 a 40 caracteres (409 si ya hay una mesa activa con ese nombre, sin importar mayúsculas ni tildes) |
| PATCH | `/mesas/:id` | Mesero, propietario | `{ nombre }`: renombrar. 409 si tiene pedido abierto o si el nombre ya está en uso |
| DELETE | `/mesas/:id` | Mesero, propietario | Desactiva la mesa (no la borra). 409 si tiene pedido abierto |
| POST | `/mesas/quitar-libres` | Mesero, propietario | Al cerrar la jornada: desactiva todas las mesas libres y responde `{ cantidad }` |
| POST | `/pedidos` | Mesero, propietario | `{ mesaId, items: [{ productoId, cantidad (1-99), nota? }], observaciones? }`. Responde el pedido con número (`id`), hora, mesero, detalle y `comanda`. 409 si la mesa ya tiene pedido o un producto está agotado o desactivado; 400 sin productos |
| GET | `/pedidos/:id` | Con sesión | Pedido con mesa, mesero, detalle (precio guardado en el momento del pedido), total, comanda e `historial` (quién, qué, cuándo y motivo) |
| POST | `/pedidos/:id/items` | Mesero, propietario | `{ items: [{ productoId, cantidad (1-99), nota? }] }`: agrega productos a un pedido abierto. Responde el pedido actualizado y `ajuste` (la tirilla de "ADICIÓN" para cocina). 409 si el pedido no está abierto o un producto está agotado |
| PUT | `/pedidos/:id/items/:itemId` | Mesero, propietario | Cualquiera de `{ cantidad, nota }`, más `motivo` (3 a 150 caracteres), obligatorio si baja la cantidad. Responde el pedido y `ajuste` (`null` si no cambió nada) |
| DELETE | `/pedidos/:id/items/:itemId` | Mesero, propietario | `{ motivo }` obligatorio. Quita la línea; si era la única, el pedido queda `cancelado` y la mesa `libre`. 404 si la línea ya no está en el pedido |
| PATCH | `/pedidos/:id/cerrar` | Mesero, propietario, cajero | Cierra el pedido y genera la cuenta: pedido y mesa pasan a `por_cobrar` y la cuenta queda en la cola de la impresora de caja. Responde el pedido con `cuenta` (texto de la tirilla). 409 si no está abierto |
| PATCH | `/pedidos/:id/reabrir` | Mesero, propietario, cajero | `{ motivo }` obligatorio. Devuelve un pedido `por_cobrar` a `abierto` (el cliente pidió algo más). 409 si no está por cobrar o ya tiene pagos |
| GET | `/impresion/pendientes?impresora=` | Agente (`X-Clave-Agente`) | HU16: trabajos `pendiente` o `error` en orden de llegada (máx. 20), opcionalmente de una impresora (`cocina` o `caja`): `[{ id, tipo, impresora, pedidoId, contenido, estado, intentos, ultimoError, creadoEn }]`. 401 con clave equivocada; 503 si el servidor no tiene `CLAVE_AGENTE_IMPRESION` |
| PATCH | `/impresion/:id` | Agente (`X-Clave-Agente`) | HU16: `{ estado: 'impreso' }` o `{ estado: 'error', error }`. Marcar impreso es idempotente; un error no saca de `impreso`. 404 si no existe |
| GET | `/impresion/estado` | mesero, cajero, propietario | HU16: por impresora `{ pendientes, conError, segundosEsperando, ultimoError, agenteConectado }` (el agente cuenta como conectado si consultó en los últimos 30 s) |
| POST | `/impresion/reimprimir` | comanda y cuenta: mesero, cajero, propietario · comprobante: cajero, propietario | HU16: `{ pedidoId, tipo }` vuelve a encolar la tirilla con el encabezado `*** REIMPRESIÓN ***`, a nombre de quien la pidió. 409 si todavía no existe (cuenta sin generar, comprobante sin pagar, pedido sin productos) |
| GET | `/caja/por-cobrar` | Propietario, cajero | Bandeja del cajero: `[{ id, mesa, mesero, subtotal, productos, cerrado_en, minutos }]`, la más antigua primero. El mesero recibe 403 |
| POST | `/caja/pedidos/:id/pagos` | Propietario, cajero | `{ propina: { respuesta: 'aceptada' \| 'modificada' \| 'rechazada', valor? }, pagos: [{ medio, valor, referencia? }] }` (1 a 3 pagos, un medio por pago, valores enteros en pesos). Cobra el pedido: responde 201 con el pedido `pagado`, sus `pagos`, `propina` y `comprobante`. 400 si los pagos no suman consumo + propina; 409 si no está por cobrar |
| GET | `/caja/cierre?fecha=AAAA-MM-DD` | Propietario, cajero | Cierre de caja del día (sin fecha: hoy en Colombia): `{ fecha, pedidosPagados, consumo, propinas: { total, porMesero }, envios: { total, domicilios }, porMedio, totalRecaudado, porCobrar }`. `consumo + propinas + envíos = totalRecaudado` |
| GET | `/caja/cierre/excel?fecha=` · `/caja/cierre/pdf?fecha=` | Propietario, cajero | HU17: el mismo cierre como archivo para descargar (`cierre-caja-AAAA-MM-DD.xlsx` o `.pdf`), con el día y quién lo generó. Documento interno, no es factura. 400 si la fecha está mal escrita |
| GET | `/domicilios/publico/carta` | Público | Carta que se puede pedir hoy, agrupada por categoría (`{ categorias: [{ id, nombre, productos: [{ id, nombre, descripcion, precio }] }], valorEnvio, whatsapp, transferencia: { banco, tipo, numero, titular } }`). Solo datos públicos |
| POST | `/domicilios/publico` | Público (máx. 5 por hora por dispositivo) | `{ autorizaDatos: true, items: [{ productoId, cantidad (1-99), nota? }], cliente: { nombre, telefono, direccion, barrio?, referencia? }, metodoPago: 'contra_entrega' \| 'transferencia', observaciones? }`. Responde 201 con `{ pedidoId, domicilioId, estado, metodoPago, items, subtotal, valorEnvio, total, pago }` (`pago` = datos de la cuenta y WhatsApp, solo si es transferencia). 400 sin autorización, sin productos o con datos inválidos; 409 si un producto está agotado o salió de la carta; 429 si pasó el límite |
| GET | `/domicilios/clientes?telefono=` | cajero, propietario | HU10: datos de un cliente ya registrado `{ id, nombre, telefono, direccion, barrio, referencia, autorizacionFecha, autorizacionMedio }`. Acepta el celular con espacios o `+57`. 404 si es un cliente nuevo; 400 si el celular no es válido |
| POST | `/domicilios` | cajero, propietario | HU10: registra un domicilio que llegó por llamada o WhatsApp. Mismo cuerpo, validaciones y respuesta que `POST /domicilios/publico`, pero queda con `canal = 'telefono_whatsapp'`, `registrado_por` = quien está en sesión y autorización con medio `telefono_whatsapp`. Sin límite de envíos |
| GET | `/domicilios` | cajero, propietario | HU11: tablero. Domicilios activos (de cualquier día) y los entregados o cancelados hoy: `[{ id, pedidoId, estado, canal, metodoPago, cliente, telefono, direccion, barrio, referencia, items, subtotal, valorEnvio, total, minutos, pagoConfirmadoEn, motivoCancelacion }]`, el más antiguo primero |
| PATCH | `/domicilios/:id/estado` | cajero, propietario | HU11: `{ estado: 'en_preparacion' \| 'en_camino' \| 'entregado', pagos? }`. Avanza **un** paso, en orden. Al entregar uno contra entrega van los `pagos` (1 a 3, como en caja) y deben sumar pedido + envío. 409 si salta o devuelve un paso, si está pendiente de pago o ya terminó; 400 si faltan o sobran pagos |
| PATCH | `/domicilios/:id/confirmar-pago` | cajero, propietario | HU11: `{ referencia? }` (máx. 60). Transferencia verificada: registra el pago por pedido + envío, pasa a `recibido`, guarda quién y cuándo confirmó y manda la comanda a cocina. 409 si es contra entrega o ya se confirmó |
| PATCH | `/domicilios/:id/cancelar` | cajero, propietario | HU11: `{ motivo }` (3 a 150). Domicilio y pedido quedan `cancelado`. 409 si ya terminó o si ya tiene un pago registrado |
| PUT | `/domicilios/clientes/:id` | cajero, propietario | HU11, Ley 1581: corrige `{ nombre, telefono, direccion, barrio?, referencia? }`. 409 si el celular es de otro cliente |
| DELETE | `/domicilios/clientes/:id` | cajero, propietario | HU11, Ley 1581: elimina los datos personales (nombre, celular, dirección y la copia de la dirección en sus domicilios). El registro se conserva sin datos para no romper las ventas. 409 si tiene un domicilio en curso; 404 si no existe o ya se eliminaron |
| * | `/reportes/...` | Propietario | Se construye en el Sprint 4 (hoy: 403 para mesero y cajero, 404 para el propietario) |

## Reglas de la carta (HU02)

- Los productos no se borran: se desactivan, para no romper los pedidos ya registrados.
- Un cambio de precio solo aplica a los pedidos nuevos: cada `detalle_pedido` guarda el precio del momento.
- "Agotado hoy" oculta un producto de los pedidos de la jornada sin desactivarlo; lo pueden marcar el propietario, el cajero y el mesero.

## Reglas de las mesas (HU03)

- No hay mesas fijas: el mesero crea las de la jornada con el nombre que quiera. El nombre es único solo entre las mesas activas (columna generada `nombre_activo`), así que "Terraza 1" se puede volver a crear otro día.
- Renombrar y eliminar bloquean la mesa con `SELECT ... FOR UPDATE` y revisan que no tenga un pedido `abierto` o `por_cobrar`: si otro mesero está abriendo un pedido en ese instante (HU04), uno espera al otro.
- Cada creación, cambio de nombre y eliminación queda en `historial_cambio` con quién lo hizo.

## Reglas de los pedidos (HU04)

- Todo va en una sola transacción: se bloquea la mesa (`SELECT ... FOR UPDATE`), se revisa que esté libre, se toma el precio actual de cada producto, se guardan pedido y detalle, la mesa pasa a `ocupada`, la comanda queda en `trabajo_impresion` (cocina) y el registro en `historial_cambio`. Si algo falla, no queda nada a medias.
- Si dos meseros abren la misma mesa a la vez, uno espera al otro y el segundo recibe 409.
- El número del pedido es su `id` (consecutivo). Las líneas con el mismo producto y la misma nota se juntan.
- La conexión a la base trabaja en hora de Colombia (`SET time_zone = '-05:00'` en `api/src/config/db.js`).

## Reglas para modificar un pedido (HU05)

- Solo se modifica un pedido `abierto`. Con la cuenta generada (`por_cobrar`), pagado o anulado responde 409.
- Todo lo que está en el pedido ya se envió a cocina: bajar una cantidad o quitar un producto **exige el motivo**. Subir una cantidad o agregar productos no lo pide.
- Cada cambio deja en la cola de cocina (`trabajo_impresion`, tipo `ajuste_comanda`) una tirilla con **solo lo que cambió**: `ADICIÓN`, `ANULAR`, `CAMBIO` (nota) o `PEDIDO ANULADO`, con quién lo hizo y el motivo.
- Una adición se suma a la línea que tenga el mismo producto, la misma nota y el mismo precio. Si el precio de la carta cambió, va en otra línea con el precio nuevo.
- Quitar el único producto anula el pedido y deja la mesa libre (decisión del PO: el cliente se fue sin consumir).
- Cada cambio queda en `historial_cambio` (`agregar_item`, `cambiar_item`, `quitar_item`, `anular`) con el antes, el después, el motivo y el usuario.
- Bloqueo: mesa y luego pedido con `SELECT ... FOR UPDATE`, en el mismo orden que HU03 y HU04. Si dos celulares cambian el mismo pedido a la vez, el segundo espera y trabaja sobre el pedido ya actualizado (si la línea ya no existe, recibe 404).

## Reglas de la cuenta (HU06)

- Todo pedido trae `cuenta` (el texto de la tirilla de caja) y `propina_sugerida`. En un pedido abierto, la cuenta es la vista previa.
- Al cerrar, el subtotal se recalcula del detalle: la cuenta siempre cuadra con lo que hay en el pedido, incluidos los cambios de HU05.
- La cuenta dice "CUENTA" y "Este documento no es factura" (la facturación electrónica DIAN está fuera del alcance).
- La propina sugerida es el 10 % del subtotal y va **aparte**: la cuenta dice que es voluntaria (Ley 1935 de 2018) y nunca se suma al total. El cliente la decide al pagar (HU08).
- Después de generar la cuenta el pedido no admite cambios. Si el cliente pide algo más, se **reabre** con motivo (queda en el historial), siempre que no tenga pagos.
- Si dos celulares generan la cuenta a la vez, sale una sola (el segundo recibe 409).

## Reglas del cobro y la propina (HU07, HU08)

- Solo se cobra un pedido `por_cobrar`, bloqueado con `SELECT ... FOR UPDATE`: dos cajeros no lo cobran dos veces.
- La propina **nunca se suma sola**: el cajero marca la respuesta del cliente. `aceptada` = 10 % del consumo; `modificada` = el valor que diga el cliente (mayor que 0 y no más que el consumo); `rechazada` = 0. Queda en la tabla `propina` con el mesero que tomó el pedido (a quién se le liquida) y el cajero que la confirmó.
- Los pagos (efectivo, tarjeta, transferencia, combinados) tienen que sumar **exactamente** consumo + propina; si no cuadran, 400 y no se guarda nada. Las vueltas del efectivo se calculan en pantalla y no se registran como pago.
- Todo va en una transacción: propina, pagos, pedido `pagado`, mesa `libre`, historial (`pagar`) y comprobante en la cola de la impresora de caja.
- Quién cobra sale de la sesión (`req.usuario`), nunca del cuerpo de la petición.
- El cierre usa el día de Colombia (la conexión trabaja en `-05:00`) y filtra por rango de fechas para usar los índices. Lo recaudado = consumo + propinas; las propinas son de los meseros, no venta del gastrobar.

## Reglas del formulario web de domicilio (HU09)

- Es público: no pide inicio de sesión. El pedido queda con `canal = 'domicilio'` (sin mesa ni mesero) y el domicilio con `canal = 'web'` y `registrado_por = NULL`. En el historial, `usuario_id = NULL` significa que lo hizo el cliente.
- **Sin la autorización de datos no se recibe el pedido** (Ley 1581 de 2012): `autorizaDatos` tiene que ser exactamente `true`. El cliente se guarda con la fecha y el medio de la autorización (`formulario_web`). El texto de la autorización y de la política está en `web/src/components/PoliticaDatos.jsx` y en [politica-datos.md](politica-datos.md) (borrador pendiente de aprobación).
- El cliente se reconoce por su celular: si vuelve a pedir, se actualizan sus datos y su autorización, sin duplicarlo (lo reutiliza la búsqueda por teléfono de HU10). El celular se guarda con sus 10 dígitos, sin espacios ni `+57`: `3xxxxxxxxx` o fijo `60xxxxxxxx`.
- **Por transferencia** el domicilio queda en `pendiente_pago` y **no va a cocina**: la comanda sale cuando el cajero confirme el pago (HU11). **Contra entrega** queda en `recibido` y la comanda entra de una vez en la cola de cocina, encabezada con `*** DOMICILIO ***`.
- Todo va en una transacción: cliente, pedido, detalle con el precio del momento, domicilio con el valor del envío del momento, historial y comanda. Si un producto se agotó, no queda nada guardado (ni el cliente).
- El valor del envío (fijo, $7.000 por ahora), el WhatsApp del local y los datos de la cuenta salen de `api/src/config/negocio.js` y se pueden cambiar con variables de entorno (`VALOR_ENVIO`, `WHATSAPP_LOCAL`, `TRANSFERENCIA_*`) sin tocar el código.
- **Límite por dispositivo:** máximo 5 pedidos registrados por hora desde la misma IP (`LIMITE_PEDIDOS_HORA`); el sexto recibe 429 con `Retry-After`. Los formularios con errores no gastan intentos. El conteo vive en memoria: se reinicia si Render duerme la API. Varias personas en el mismo Wi-Fi comparten la IP.

### Domicilios por llamada o WhatsApp (HU10)

- El cajero usa la misma pantalla del formulario web en `/domicilios/nuevo` (opción "Registrar domicilio" del menú del cajero y del propietario). Lo primero que escribe es el celular: si el cliente ya existe, sus datos se cargan solos con `GET /domicilios/clientes`.
- La casilla dice que **el cliente autorizó** el tratamiento de sus datos por llamada o WhatsApp. Sin marcarla, la API responde 400 y no guarda nada. La autorización se renueva en cada pedido (fecha y medio).
- La misma función del modelo (`domicilio.model.js → crear`) registra los dos canales: cambia solo `canal` y `registradoPor`. Por transferencia queda en `pendiente_pago` sin comanda; la confirmación le muestra al cajero la cuenta para dictársela.

### Seguimiento de domicilios (HU11)

- Pantalla `/domicilios` (opción "Domicilios" del cajero y del propietario): una columna por estado, se actualiza cada 15 segundos y resalta en rojo los que llevan más de 45 minutos desde que el cliente pidió.
- Orden: `pendiente_pago → recibido → en_preparacion → en_camino → entregado`. Solo se avanza un paso a la vez; `pendiente_pago` sale únicamente con la confirmación del pago. Cada cambio queda en `historial_cambio` (entidad `domicilio`) con la hora y quién lo hizo.
- **Transferencia:** al confirmar se registra el pago (medio `transferencia`, pedido + envío) y el pedido queda `pagado`; la comanda sale en ese momento. Al entregarlo no se cobra otra vez.
- **Contra entrega:** el pago se registra al marcar `entregado`, en la misma transacción, con las reglas de HU07 (la suma tiene que cuadrar exacto).
- **Cancelar** pide motivo y no aplica si ya hay un pago registrado: la devolución la decide el propietario por fuera del sistema.
- **Datos del cliente (Ley 1581 de 2012):** se corrigen o se eliminan desde el tablero ("Corregir o eliminar datos de un cliente"). Eliminar reemplaza nombre, celular y dirección; el pedido sigue contando en las ventas.
- El cierre de caja muestra los **envíos** aparte: son plata recaudada que no es consumo ni propina.

## Concurrencia en las transacciones de pedidos

Las transacciones de `pedido.model.js` corren en `READ COMMITTED`: después de esperar el bloqueo de la mesa, cada lectura ve lo último confirmado. En `REPEATABLE READ` (lo normal en MySQL) una transacción que esperó seguía viendo el pedido como estaba antes de esperar (por ejemplo, contaba 0 productos y anulaba un pedido al que otro celular le acababa de agregar algo).

## Impresión de comandas y cuentas (HU16)

- La API no imprime: deja cada tirilla en `trabajo_impresion` (comanda y ajustes → cocina; cuenta y comprobante → caja) y el **agente de impresión** del PC de la caja (`agente-impresion/`, ver su README) la saca por la impresora en ESC/POS.
- El agente se identifica con su propia clave (`CLAVE_AGENTE_IMPRESION` en Render, encabezado `X-Clave-Agente`), no con un usuario. El token de una persona no sirve en sus rutas.
- Nada se pierde: si la impresora falla, el trabajo queda en `error` con el motivo y se reintenta hasta que salga. Nada se duplica: solo se marca `impreso` después de imprimir, la confirmación es idempotente y el agente recuerda lo impreso sin confirmar aunque se reinicie.
- La pantalla del pedido y la de Caja muestran un aviso si una impresora tiene errores o si hay tirillas esperando más de 30 s, e incluyen los botones **Reimprimir** (comanda, cuenta y comprobante).

## Reglas de las cuentas

- Usuario: de 3 a 40 caracteres, minúsculas sin tilde, números, punto, guion o guion bajo. Se guarda en minúsculas.
- Contraseña: mínimo 8 caracteres. Se guarda solo como hash bcrypt (RNF02).
- Un usuario que no existe y una contraseña errada responden el mismo mensaje, para no revelar qué cuentas existen.
- Si el propietario desactiva una cuenta o le cambia el rol, aplica de inmediato: la API revisa la cuenta en cada petición.

## Pruebas

`npm test --prefix api` crea una base aparte, `lapampa_test`, con el mismo `schema.sql` y `seed.sql`, y corre las pruebas ahí; la base `lapampa` de desarrollo no se toca. Necesita MySQL prendido (XAMPP) con los datos de `api/.env`.
