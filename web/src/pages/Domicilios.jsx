import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Encabezado from '../components/Encabezado';
import Hoja from '../components/Hoja';
import { pesos } from '../components/LineaCarta';
import {
  avanzarDomicilio,
  buscarClientePorTelefono,
  cancelarDomicilio,
  confirmarPagoDomicilio,
  corregirCliente,
  eliminarDatosCliente,
  listarDomicilios,
  mensajeDeError,
} from '../services/api';

const REFRESCO_MS = 15000; // los pedidos web llegan solos: el tablero se actualiza cada 15 s
const MINUTOS_TARDE = 45; // un domicilio con más de 45 minutos se resalta en rojo

// Una columna por estado, en el orden en que avanza un domicilio
const COLUMNAS = [
  { estado: 'pendiente_pago', titulo: 'Pendiente de pago' },
  { estado: 'recibido', titulo: 'Recibido' },
  { estado: 'en_preparacion', titulo: 'En preparación' },
  { estado: 'en_camino', titulo: 'En camino' },
];
const SIGUIENTE = {
  recibido: { estado: 'en_preparacion', texto: 'Pasar a en preparación' },
  en_preparacion: { estado: 'en_camino', texto: 'Salió: en camino' },
  en_camino: { estado: 'entregado', texto: 'Marcar entregado' },
};
const MEDIOS = [
  { medio: 'efectivo', texto: 'Efectivo' },
  { medio: 'tarjeta', texto: 'Tarjeta (datáfono)' },
  { medio: 'transferencia', texto: 'Transferencia' },
];

function hace(minutos) {
  if (minutos < 1) return 'recién';
  if (minutos < 60) return `hace ${minutos} min`;
  return `hace ${Math.floor(minutos / 60)} h ${minutos % 60} min`;
}

const resumenItems = (items) => items.map((i) => `${i.cantidad} x ${i.nombre}`).join(', ');

function TarjetaDomicilio({ d, onAccion }) {
  const tarde = d.minutos > MINUTOS_TARDE;
  const siguiente = SIGUIENTE[d.estado];
  return (
    <li className={`domicilio${tarde ? ' tarde' : ''}`}>
      <div className="domicilio-cabeza">
        <span className="cuenta-mesa">
          #{d.pedidoId} · {d.cliente}
        </span>
        <span className="cuenta-total">{pesos.format(d.total)}</span>
      </div>
      <p className="cuenta-detalle">
        {d.direccion}
        {d.barrio ? ` · ${d.barrio}` : ''}
      </p>
      <p className="cuenta-detalle">{resumenItems(d.items)}</p>
      <p className="cuenta-detalle">
        <a href={`tel:${d.telefono}`}>{d.telefono}</a> ·{' '}
        {d.metodoPago === 'transferencia' ? 'Transferencia' : 'Contra entrega'} ·{' '}
        <span className={tarde ? 'texto-tarde' : undefined}>
          {tarde ? `Lleva ${d.minutos} min` : `Pidió ${hace(d.minutos)}`}
        </span>
      </p>
      <div className="acciones">
        {d.estado === 'pendiente_pago' && (
          <button type="button" className="boton chico" onClick={() => onAccion('pago', d)}>
            Confirmar pago
          </button>
        )}
        {siguiente && (
          <button
            type="button"
            className="boton chico"
            onClick={() =>
              siguiente.estado === 'entregado'
                ? onAccion('entregar', d)
                : onAccion('avanzar', d, siguiente.estado)
            }
          >
            {siguiente.texto}
          </button>
        )}
        {d.estado !== 'en_camino' && (
          <button
            type="button"
            className="boton chico secundario"
            onClick={() => onAccion('cancelar', d)}
          >
            Cancelar
          </button>
        )}
      </div>
    </li>
  );
}

function HojaConfirmarPago({ d, onCerrar, onListo }) {
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const confirmar = async () => {
    setEnviando(true);
    try {
      await confirmarPagoDomicilio(d.id, referencia.trim());
      onListo(`Pago del pedido #${d.pedidoId} confirmado: la comanda salió para cocina.`);
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  };
  return (
    <Hoja
      titulo="Confirmar transferencia"
      onCerrar={onCerrar}
      acciones={
        <button type="button" className="boton ancho" onClick={confirmar} disabled={enviando}>
          Ya llegó el pago de {pesos.format(d.total)}
        </button>
      }
    >
      <p className="nota">
        Revisa en WhatsApp el comprobante de {d.cliente} por {pesos.format(d.total)} (pedido más
        envío). Al confirmarlo, el pedido pasa a cocina.
      </p>
      <div className="campo">
        <label htmlFor="referencia-pago">Número del comprobante (opcional)</label>
        <input
          id="referencia-pago"
          maxLength={60}
          value={referencia}
          onChange={(e) => setReferencia(e.target.value)}
        />
      </div>
      {error && (
        <p className="alerta" role="alert">
          {error}
        </p>
      )}
    </Hoja>
  );
}

function HojaEntregar({ d, onCerrar, onListo }) {
  const [medio, setMedio] = useState(null);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const pagado = d.metodoPago === 'transferencia';
  const entregar = async () => {
    setEnviando(true);
    try {
      await avanzarDomicilio(d.id, 'entregado', pagado ? undefined : [{ medio, valor: d.total }]);
      onListo(`Pedido #${d.pedidoId} entregado${pagado ? '' : ' y cobrado'}.`);
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  };
  return (
    <Hoja
      titulo="Entregar domicilio"
      onCerrar={onCerrar}
      acciones={
        <button
          type="button"
          className="boton ancho"
          onClick={entregar}
          disabled={enviando || (!pagado && !medio)}
        >
          {pagado ? 'Confirmar entrega' : `Entregado y cobrado ${pesos.format(d.total)}`}
        </button>
      }
    >
      {pagado ? (
        <p className="nota">
          Este pedido ya se pagó por transferencia: solo falta confirmar la entrega.
        </p>
      ) : (
        <fieldset className="campo">
          <legend>¿Cómo pagó {d.cliente}?</legend>
          <div className="filtros">
            {MEDIOS.map((m) => (
              <button
                key={m.medio}
                type="button"
                className="filtro"
                aria-pressed={medio === m.medio}
                onClick={() => setMedio(m.medio)}
              >
                {m.texto}
              </button>
            ))}
          </div>
          <small>
            Pedido {pesos.format(d.subtotal)} + envío {pesos.format(d.valorEnvio)}
          </small>
        </fieldset>
      )}
      {error && (
        <p className="alerta" role="alert">
          {error}
        </p>
      )}
    </Hoja>
  );
}

function HojaCancelar({ d, onCerrar, onListo }) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const cancelar = async () => {
    setEnviando(true);
    try {
      await cancelarDomicilio(d.id, motivo.trim());
      onListo(`Pedido #${d.pedidoId} cancelado.`);
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  };
  return (
    <Hoja
      titulo="Cancelar domicilio"
      onCerrar={onCerrar}
      etiquetaCerrar="No cancelar"
      acciones={
        <button
          type="button"
          className="boton peligro ancho"
          onClick={cancelar}
          disabled={enviando || motivo.trim().length < 3}
        >
          Cancelar el pedido #{d.pedidoId}
        </button>
      }
    >
      <div className="campo">
        <label htmlFor="motivo-cancelacion">Motivo</label>
        <textarea
          id="motivo-cancelacion"
          maxLength={150}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>
      {error && (
        <p className="alerta" role="alert">
          {error}
        </p>
      )}
    </Hoja>
  );
}

// Ley 1581 de 2012: el cliente puede pedir que corrijan o eliminen sus datos
function HojaCliente({ onCerrar, onListo }) {
  const [telefono, setTelefono] = useState('');
  const [cliente, setCliente] = useState(null);
  const [eliminar, setEliminar] = useState(false);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);

  const buscar = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const c = await buscarClientePorTelefono(telefono);
      setCliente({ ...c, barrio: c.barrio ?? '', referencia: c.referencia ?? '' });
    } catch (err) {
      setError(
        err.response?.status === 404 ? 'No hay un cliente con ese celular.' : mensajeDeError(err),
      );
    }
  };
  const cambiar = (campo) => (e) => setCliente({ ...cliente, [campo]: e.target.value });

  const guardar = async () => {
    setEnviando(true);
    try {
      const { nombre, direccion, barrio, referencia } = cliente;
      await corregirCliente(cliente.id, {
        nombre,
        telefono: cliente.telefono,
        direccion,
        barrio,
        referencia,
      });
      onListo(`Datos de ${nombre} corregidos.`);
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  };
  const borrar = async () => {
    setEnviando(true);
    try {
      await eliminarDatosCliente(cliente.id);
      onListo('Datos del cliente eliminados. Sus pedidos pasados quedan sin datos personales.');
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  };

  let acciones = null;
  if (cliente && !eliminar) {
    acciones = (
      <>
        <button type="button" className="boton ancho" onClick={guardar} disabled={enviando}>
          Guardar cambios
        </button>
        <button type="button" className="boton peligro ancho" onClick={() => setEliminar(true)}>
          Eliminar sus datos
        </button>
      </>
    );
  }
  if (cliente && eliminar) {
    acciones = (
      <button type="button" className="boton peligro ancho" onClick={borrar} disabled={enviando}>
        Sí, eliminar los datos de {cliente.nombre}
      </button>
    );
  }

  return (
    <Hoja titulo="Datos de un cliente" onCerrar={onCerrar} acciones={acciones}>
      {!cliente && (
        <form className="formulario" onSubmit={buscar}>
          <div className="campo">
            <label htmlFor="telefono-cliente">Celular del cliente</label>
            <input
              id="telefono-cliente"
              inputMode="tel"
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
            />
          </div>
          <button type="submit" className="boton ancho" disabled={!telefono.trim()}>
            Buscar
          </button>
        </form>
      )}
      {cliente && !eliminar && (
        <div className="formulario">
          {[
            ['nombre', 'Nombre', 80],
            ['telefono', 'Celular', 20],
            ['direccion', 'Dirección', 150],
            ['barrio', 'Barrio', 60],
            ['referencia', 'Referencia', 150],
          ].map(([campo, etiqueta, max]) => (
            <div className="campo" key={campo}>
              <label htmlFor={`cliente-${campo}`}>{etiqueta}</label>
              <input
                id={`cliente-${campo}`}
                maxLength={max}
                value={cliente[campo]}
                onChange={cambiar(campo)}
              />
            </div>
          ))}
        </div>
      )}
      {cliente && eliminar && (
        <p className="nota">
          Se borran el nombre, el celular y la dirección de {cliente.nombre}. Sus pedidos pasados se
          conservan para las ventas, sin datos personales. No se puede deshacer.
        </p>
      )}
      {error && (
        <p className="alerta" role="alert">
          {error}
        </p>
      )}
    </Hoja>
  );
}

// HU11 — Tablero de domicilios del cajero: una columna por estado, se actualiza cada 15 s y
// resalta en rojo los que llevan más de 45 minutos. Desde aquí se confirma la transferencia,
// se avanza cada domicilio en orden, se cobra al entregar (contra entrega) y se cancela con
// motivo. También se corrigen o eliminan los datos de un cliente que lo pida (Ley 1581).
export default function Domicilios() {
  const [domicilios, setDomicilios] = useState(null);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [hoja, setHoja] = useState(null); // { tipo, d }

  const cargar = useCallback(async () => {
    try {
      setDomicilios(await listarDomicilios());
      setError(null);
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }, []);

  useEffect(() => {
    cargar();
    const intervalo = setInterval(() => {
      if (document.visibilityState === 'visible') cargar();
    }, REFRESCO_MS);
    return () => clearInterval(intervalo);
  }, [cargar]);

  const listo = (mensaje) => {
    setHoja(null);
    setAviso(mensaje);
    cargar();
  };

  const alAccion = async (tipo, d, estado) => {
    setAviso(null);
    if (tipo !== 'avanzar') return setHoja({ tipo, d });
    try {
      await avanzarDomicilio(d.id, estado);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  const terminados = domicilios?.filter((d) => ['entregado', 'cancelado'].includes(d.estado));
  const cerrar = () => setHoja(null);

  return (
    <main className="pagina">
      <Encabezado titulo="Domicilios" volver />

      <Link to="/domicilios/nuevo" className="boton ancho">
        Registrar domicilio
      </Link>

      {aviso && (
        <p className="aviso-ok" role="status">
          {aviso}
        </p>
      )}
      {error && (
        <p className="alerta" role="alert">
          {error}
        </p>
      )}
      {!domicilios && !error && <p className="nota">Cargando los domicilios…</p>}

      {domicilios &&
        COLUMNAS.map(({ estado, titulo }) => {
          const deEstado = domicilios.filter((d) => d.estado === estado);
          return (
            <section key={estado} className="bloque" aria-labelledby={`columna-${estado}`}>
              <div className="fila-titulo">
                <h2 id={`columna-${estado}`} className="seccion-titulo">
                  {titulo}
                </h2>
                <span className="chip">{deEstado.length}</span>
              </div>
              {deEstado.length === 0 ? (
                <p className="nota centrado">Ninguno.</p>
              ) : (
                <ul className="lista-cuentas">
                  {deEstado.map((d) => (
                    <TarjetaDomicilio key={d.id} d={d} onAccion={alAccion} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}

      {terminados?.length > 0 && (
        <section className="bloque" aria-labelledby="columna-terminados">
          <h2 id="columna-terminados" className="seccion-titulo">
            Terminados hoy
          </h2>
          <ul className="lista-cuentas">
            {terminados.map((d) => (
              <li key={d.id} className="domicilio terminado">
                <div className="domicilio-cabeza">
                  <span className="cuenta-mesa">
                    #{d.pedidoId} · {d.cliente}
                  </span>
                  <span className="cuenta-total">{pesos.format(d.total)}</span>
                </div>
                <p className="cuenta-detalle">
                  {d.estado === 'entregado' ? 'Entregado' : `Cancelado: ${d.motivoCancelacion}`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        className="boton secundario ancho"
        onClick={() => setHoja({ tipo: 'cliente' })}
      >
        Corregir o eliminar datos de un cliente
      </button>
      <p className="nota">
        Los domicilios se actualizan solos cada 15 segundos. En rojo, los que llevan más de 45
        minutos desde que el cliente pidió.
      </p>

      {hoja?.tipo === 'pago' && <HojaConfirmarPago d={hoja.d} onCerrar={cerrar} onListo={listo} />}
      {hoja?.tipo === 'entregar' && <HojaEntregar d={hoja.d} onCerrar={cerrar} onListo={listo} />}
      {hoja?.tipo === 'cancelar' && <HojaCancelar d={hoja.d} onCerrar={cerrar} onListo={listo} />}
      {hoja?.tipo === 'cliente' && <HojaCliente onCerrar={cerrar} onListo={listo} />}
    </main>
  );
}
