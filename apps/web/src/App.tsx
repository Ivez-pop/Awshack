import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/auth-context';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { AuthLayout } from './layouts/AuthLayout';
import { AppLayout } from './layouts/AppLayout';
import { ForbiddenPage, NotFoundPage } from './pages/others';
import { appRoutes } from './routes';

export function AppRoutes() {
  const authPaths = new Set(['/login', '/register', '/verify-email', '/forgot-password']);
  const render = (r: (typeof appRoutes)[number]) => (
    <Route
      key={r.path}
      path={r.path}
      element={r.access === 'public' ? r.element : <ProtectedRoute roles={r.access === 'any' ? undefined : r.access}>{r.element}</ProtectedRoute>}
    />
  );
  return (
    <Routes>
      <Route element={<AuthLayout />}>{appRoutes.filter((r) => authPaths.has(r.path)).map(render)}</Route>
      <Route element={<AppLayout />}>
        {appRoutes.filter((r) => !authPaths.has(r.path)).map(render)}
        <Route path="/forbidden" element={<ForbiddenPage />} />
        <Route path="/" element={<Navigate to="/events" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export const App = () => (
  <AuthProvider>
    <BrowserRouter><AppRoutes /></BrowserRouter>
  </AuthProvider>
);
