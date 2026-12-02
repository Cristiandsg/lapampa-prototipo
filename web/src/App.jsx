import { Navigate, Route, Routes } from 'react-router-dom';
import { SesionProvider } from './sesion/SesionContext';
import RequiereSesion from './components/RequiereSesion';
import Ingreso from './pages/Ingreso';
import Panel from './pages/Panel';
import Usuarios from './pages/Usuarios';
import Carta from './pages/Carta';
import Mesas from './pages/Mesas';
import Caja from './pages/Caja';
import Cobrar from './pages/Cobrar';
import Cierre from './pages/Cierre';
import TomarPedido from './pages/TomarPedido';
import VerPedido from './pages/VerPedido';
import Inicio from './pages/Inicio';
import GuiaEstilo from './pages/GuiaEstilo';
import PedirDomicilio from './pages/PedirDomicilio';
import Domicilios from './pages/Domicilios';

// Las rutas de cada módulo se agregan sprint a sprint (mesas, carta, caja, domicilios, reportes).
// /pedir es pública: el cliente pide a domicilio desde su casa sin cuenta (HU09).
export default function App() {
  return (
    <SesionProvider>
      <Routes>
        <Route path="/ingresar" element={<Ingreso />} />
        <Route path="/estado" element={<Inicio />} />
        <Route path="/estilo" element={<GuiaEstilo />} />
        <Route path="/pedir" element={<PedirDomicilio />} />
        <Route
          path="/"
          element={
            <RequiereSesion>
              <Panel />
            </RequiereSesion>
          }
        />
        <Route
          path="/usuarios"
          element={
            <RequiereSesion roles={['propietario']}>
              <Usuarios />
            </RequiereSesion>
          }
        />
        <Route
          path="/carta"
          element={
            <RequiereSesion roles={['propietario']}>
              <Carta />
            </RequiereSesion>
          }
        />
        <Route
          path="/mesas"
          element={
            <RequiereSesion roles={['mesero', 'propietario']}>
              <Mesas />
            </RequiereSesion>
          }
        />
        <Route
          path="/domicilios"
          element={
            <RequiereSesion roles={['cajero', 'propietario']}>
              <Domicilios />
            </RequiereSesion>
          }
        />
        <Route
          path="/domicilios/nuevo"
          element={
            <RequiereSesion roles={['cajero', 'propietario']}>
              <PedirDomicilio cajero />
            </RequiereSesion>
          }
        />
        <Route
          path="/caja"
          element={
            <RequiereSesion roles={['cajero', 'propietario']}>
              <Caja />
            </RequiereSesion>
          }
        />
        <Route
          path="/caja/cobrar/:id"
          element={
            <RequiereSesion roles={['cajero', 'propietario']}>
              <Cobrar />
            </RequiereSesion>
          }
        />
        <Route
          path="/caja/cierre"
          element={
            <RequiereSesion roles={['cajero', 'propietario']}>
              <Cierre />
            </RequiereSesion>
          }
        />
        <Route
          path="/mesas/:id/pedido"
          element={
            <RequiereSesion roles={['mesero', 'propietario']}>
              <TomarPedido />
            </RequiereSesion>
          }
        />
        <Route
          path="/pedidos/:id/agregar"
          element={
            <RequiereSesion roles={['mesero', 'propietario']}>
              <TomarPedido adicion />
            </RequiereSesion>
          }
        />
        <Route
          path="/pedidos/:id"
          element={
            <RequiereSesion>
              <VerPedido />
            </RequiereSesion>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SesionProvider>
  );
}
