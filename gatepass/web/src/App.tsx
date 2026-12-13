import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/auth-context';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { AuthLayout } from './layouts/AuthLayout';
import { AppLayout } from './layouts/AppLayout';
import { appRoutes } from './routes';

const Forbidden = () => <div role="alert"><h1>Not allowed</h1><p>Your account does not have a role that can open this page.</p></div>;
const NotFound = () => <div><h1>Page not found</h1></div>;

export function AppRoutes() {
  const render = (r: (typeof appRoutes)[number]) => (
    <Route key={r.path} path={r.path}
      element={r.access === 'public' ? r.element : <ProtectedRoute roles={r.access === 'any' ? undefined : r.access}>{r.element}</ProtectedRoute>} />
  );
  return (
    <Routes>
      <Route element={<AuthLayout />}>{appRoutes.filter((r) => r.access === 'public').map(render)}</Route>
      <Route element={<AppLayout />}>
        {appRoutes.filter((r) => r.access !== 'public').map(render)}
        <Route path="/forbidden" element={<Forbidden />} />
        <Route path="/" element={<Navigate to="/profile" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export const App = () => (
  <AuthProvider>
    <BrowserRouter><AppRoutes /></BrowserRouter>
  </AuthProvider>
);
