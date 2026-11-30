import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App';
import * as api from '../services/api';

vi.mock('../services/api', async (original) => ({
  ...(await original()),
  quienSoy: vi.fn(),
  listarDomicilios: vi.fn(),
  avanzarDomicilio: vi.fn(),
  confirmarPagoDomicilio: vi.fn(),
  cancelarDomicilio: vi.fn(),
  buscarClientePorTelefono: vi.fn(),
  corregirCliente: vi.fn(),
  eliminarDatosCliente: vi.fn(),
}));

const CAJERO = { id: 2, nombre: 'Cajero de prueba', usuario: 'cajero', rol: 'cajero' };

const base = {
  canal: 'web',
  direccion: 'Calle 70 # 1A-25',
  barrio: 'La Primavera',
  telefono: '3157778899',
  items: [{ nombre: 'Chumblún', cantidad: 2, nota: null }],
  subtotal: 46000,
  valorEnvio: 7000,
  total: 53000,
  minutos: 10,
};
const DOMICILIOS = [
  {
    ...base,
    id: 1,
    pedidoId: 50,
    cliente: 'Eulalia',
    estado: 'pendiente_pago',
    metodoPago: 'transferencia',
  },
  {
    ...base,
    id: 2,
    pedidoId: 51,
    cliente: 'Aurelio',
    estado: 'recibido',
    metodoPago: 'contra_entrega',
    minutos: 52,
  },
  {
    ...base,
    id: 3,
    pedidoId: 52,
    cliente: 'Yesenia',
    estado: 'en_camino',
    metodoPago: 'contra_entrega',
  },
];

function tokenFalso() {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600 })}.firma`;
}

function abrir(ruta = '/domicilios', quien = CAJERO) {
  localStorage.setItem('lapampa.sesion', JSON.stringify({ token: tokenFalso(), usuario: quien }));
  api.quienSoy.mockResolvedValue(quien);
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.listarDomicilios.mockResolvedValue(DOMICILIOS);
  api.avanzarDomicilio.mockResolvedValue({});
  api.confirmarPagoDomicilio.mockResolvedValue({});
  api.cancelarDomicilio.mockResolvedValue({});
});

const tarjeta = async (texto) => (await screen.findByText(texto)).closest('li');
const boton = (nombre) => screen.getByRole('button', { name: nombre });

describe('Tablero de domicilios (HU11)', () => {
  it('muestra una columna por estado con sus domicilios', async () => {
    abrir();
    const columna = (await screen.findByRole('heading', { name: 'Recibido' })).closest('section');
    expect(within(columna).getByText(/Aurelio/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pendiente de pago' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'En preparación' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'En camino' })).toBeInTheDocument();
  });

  it('resalta en rojo los domicilios con más de 45 minutos', async () => {
    abrir();
    expect(await tarjeta('#51 · Aurelio')).toHaveClass('tarde');
    expect(await tarjeta('#50 · Eulalia')).not.toHaveClass('tarde');
    expect(screen.getByText('Lleva 52 min')).toBeInTheDocument();
  });

  it('una transferencia pendiente solo se puede confirmar, no avanzar', async () => {
    const usuario = userEvent.setup();
    abrir();
    const li = await tarjeta('#50 · Eulalia');
    expect(within(li).queryByRole('button', { name: /en preparación/ })).toBeNull();
    await usuario.click(within(li).getByRole('button', { name: 'Confirmar pago' }));
    await usuario.type(screen.getByLabelText(/Número del comprobante/), 'Nequi 4455');
    await usuario.click(boton(/Ya llegó el pago de \$\s?53\.000/));
    expect(api.confirmarPagoDomicilio).toHaveBeenCalledWith(1, 'Nequi 4455');
    expect(await screen.findByText(/comanda salió para cocina/)).toBeInTheDocument();
  });

  it('avanza un domicilio recibido a en preparación', async () => {
    const usuario = userEvent.setup();
    abrir();
    const li = await tarjeta('#51 · Aurelio');
    await usuario.click(within(li).getByRole('button', { name: 'Pasar a en preparación' }));
    expect(api.avanzarDomicilio).toHaveBeenCalledWith(2, 'en_preparacion');
  });

  it('al entregar uno contra entrega pide el medio de pago y cobra el total', async () => {
    const usuario = userEvent.setup();
    abrir();
    const li = await tarjeta('#52 · Yesenia');
    await usuario.click(within(li).getByRole('button', { name: 'Marcar entregado' }));
    const cobrar = boton(/Entregado y cobrado/);
    expect(cobrar).toBeDisabled();
    await usuario.click(boton('Efectivo'));
    await usuario.click(cobrar);
    expect(api.avanzarDomicilio).toHaveBeenCalledWith(3, 'entregado', [
      { medio: 'efectivo', valor: 53000 },
    ]);
  });

  it('para cancelar exige el motivo', async () => {
    const usuario = userEvent.setup();
    abrir();
    const li = await tarjeta('#51 · Aurelio');
    await usuario.click(within(li).getByRole('button', { name: 'Cancelar' }));
    const confirmar = boton('Cancelar el pedido #51');
    expect(confirmar).toBeDisabled();
    await usuario.type(screen.getByLabelText('Motivo'), 'Dirección equivocada');
    await usuario.click(confirmar);
    expect(api.cancelarDomicilio).toHaveBeenCalledWith(2, 'Dirección equivocada');
  });

  it('corrige los datos de un cliente que lo pide (Ley 1581)', async () => {
    const usuario = userEvent.setup();
    api.buscarClientePorTelefono.mockResolvedValue({
      id: 9,
      nombre: 'Aurelio',
      telefono: '3157778899',
      direccion: 'Carrera 1 # 72-10',
      barrio: null,
      referencia: null,
    });
    api.corregirCliente.mockResolvedValue({});
    abrir();
    await usuario.click(await screen.findByRole('button', { name: /Corregir o eliminar datos/ }));
    await usuario.type(screen.getByLabelText('Celular del cliente'), '3157778899');
    await usuario.click(boton('Buscar'));
    const direccion = await screen.findByLabelText('Dirección');
    await usuario.clear(direccion);
    await usuario.type(direccion, 'Carrera 1 # 72-12');
    await usuario.click(boton('Guardar cambios'));
    expect(api.corregirCliente).toHaveBeenCalledWith(9, {
      nombre: 'Aurelio',
      telefono: '3157778899',
      direccion: 'Carrera 1 # 72-12',
      barrio: '',
      referencia: '',
    });
  });

  it('un mesero no puede entrar', async () => {
    abrir('/domicilios', { ...CAJERO, rol: 'mesero' });
    expect(await screen.findByText('Esta opción no es para tu rol')).toBeInTheDocument();
    expect(api.listarDomicilios).not.toHaveBeenCalled();
  });
});
