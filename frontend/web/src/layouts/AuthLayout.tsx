import { Outlet } from 'react-router-dom';
import { env } from '../env';

export const AuthLayout = () => (
  <main style={{ maxWidth: 420, margin: '4rem auto', padding: '1rem' }}>
    <p><strong>{env.platformName}</strong></p>
    <Outlet />
  </main>
);
