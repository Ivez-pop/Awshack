import { Outlet } from 'react-router-dom';
import { env } from '../env';

export const AuthLayout = () => (
  <main className="cep-auth">
    <p className="cep-brand">{env.platformName}</p>
    <Outlet />
  </main>
);
