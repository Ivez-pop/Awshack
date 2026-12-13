import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/cognito', async (orig) => ({
  ...(await orig<typeof import('../src/auth/cognito')>()),
  signUp: vi.fn(async () => undefined),
  confirmSignUp: vi.fn(async () => undefined),
  resendCode: vi.fn(async () => undefined),
  forgotPassword: vi.fn(async () => undefined),
  confirmForgotPassword: vi.fn(async () => undefined),
  signIn: vi.fn(),
  completeNewPassword: vi.fn(),
}));
import * as cognito from '../src/auth/cognito';
import { AuthProvider } from '../src/auth/auth-context';
import { ForgotPasswordPage, LoginPage, SignUpPage, VerifyPage } from '../src/pages/auth';

const at = (path: string) => render(
  <AuthProvider>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/profile" element={<div>profile page</div>} />
      </Routes>
    </MemoryRouter>
  </AuthProvider>,
);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('auth pages', () => {
  it('rejects a weak or mismatched password before calling Cognito', async () => {
    at('/signup');
    type('Name', 'Ann'); type('College email', 'a@college.edu'); type('Password', 'short'); type('Confirm password', 'other');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('At least 12 characters')).toBeTruthy();
    expect(cognito.signUp).not.toHaveBeenCalled();
  });

  it('signs up then lands on the verification page with the email filled in', async () => {
    at('/signup');
    type('Name', 'Ann'); type('College email', 'a@college.edu'); type('Password', 'Passw0rd-long-1'); type('Confirm password', 'Passw0rd-long-1');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Verify your email')).toBeTruthy();
    expect(cognito.signUp).toHaveBeenCalledWith('a@college.edu', 'Passw0rd-long-1', 'Ann');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('a@college.edu');
  });

  it('shows the server-side domain rejection', async () => {
    vi.mocked(cognito.signUp).mockRejectedValueOnce(new Error('Sign-up is limited to college email addresses.'));
    at('/signup');
    type('Name', 'Ann'); type('College email', 'a@evil.com'); type('Password', 'Passw0rd-long-1'); type('Confirm password', 'Passw0rd-long-1');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Sign-up is limited to college email addresses.')).toBeTruthy();
  });

  it('verifies a code and resends one', async () => {
    at('/verify?email=a%40college.edu');
    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    await waitFor(() => expect(cognito.resendCode).toHaveBeenCalledWith('a@college.edu'));
    type('Code', '123456');
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(cognito.confirmSignUp).toHaveBeenCalledWith('a@college.edu', '123456'));
    expect(await screen.findByText('Sign in', { selector: 'h1' })).toBeTruthy();
  });

  it('sends an unverified user to verification when sign-in says so', async () => {
    vi.mocked(cognito.signIn).mockRejectedValueOnce(new cognito.AuthError('UserNotConfirmedException', 'Verify your email first.'));
    at('/login');
    type('Email', 'a@college.edu'); type('Password', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Verify your email')).toBeTruthy();
  });

  it('handles the new-password-required challenge', async () => {
    vi.mocked(cognito.signIn).mockResolvedValueOnce({ kind: 'new-password', challenge: { session: 's', email: 'a@college.edu' } });
    vi.mocked(cognito.completeNewPassword).mockResolvedValueOnce({ userId: 'u', displayName: 'A', roles: ['student'], accessToken: 't' });
    at('/login');
    type('Email', 'a@college.edu'); type('Password', 'temp');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Choose a new password')).toBeTruthy();
    type('New password', 'NewPassw0rd-long'); type('Confirm new password', 'NewPassw0rd-long');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText('profile page')).toBeTruthy();
    expect(cognito.completeNewPassword).toHaveBeenCalledWith({ session: 's', email: 'a@college.edu' }, 'NewPassw0rd-long');
  });

  it('requests a reset code then sets a new password', async () => {
    at('/forgot-password');
    type('Email', 'a@college.edu');
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('Set a new password')).toBeTruthy();
    type('Code', '654321'); type('New password', 'NewPassw0rd-long'); type('Confirm new password', 'NewPassw0rd-long');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await waitFor(() => expect(cognito.confirmForgotPassword).toHaveBeenCalledWith('a@college.edu', '654321', 'NewPassw0rd-long'));
  });
});
