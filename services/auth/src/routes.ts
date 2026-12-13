import { z } from 'zod';
import { defineModule } from '@cep/shared';
import { OkMessage } from '@cep/validation';
import { auth as v } from '@cep/validation';

const admin = { roles: ['admin'] } as const;
const strict = { max: 10, windowSeconds: 60 }; // credential endpoints get a tighter limit than the global default

export const authModule = defineModule({
  number: 1,
  id: 'auth',
  name: 'Authentication & Role Management',
  routes: [
    { name: 'register', method: 'POST', path: '/v1/auth/register', summary: 'Register with a college email', auth: 'public', body: v.RegisterBody, response: { schema: v.UserSummary }, rateLimit: strict },
    { name: 'verifyEmail', method: 'POST', path: '/v1/auth/verify-email', summary: 'Confirm college email ownership', auth: 'public', body: v.VerifyEmailBody, response: { status: 200, schema: OkMessage }, rateLimit: strict },
    { name: 'resendVerification', method: 'POST', path: '/v1/auth/resend-verification', summary: 'Resend the verification email', auth: 'public', body: v.EmailBody, response: { status: 202, schema: OkMessage }, rateLimit: strict },
    { name: 'login', method: 'POST', path: '/v1/auth/login', summary: 'Sign in', auth: 'public', body: v.LoginBody, response: { status: 200, schema: v.SessionTokens }, rateLimit: strict },
    { name: 'refresh', method: 'POST', path: '/v1/auth/refresh', summary: 'Rotate refresh token', auth: 'public', body: v.RefreshBody, response: { status: 200, schema: v.SessionTokens }, rateLimit: strict },
    { name: 'logout', method: 'POST', path: '/v1/auth/logout', summary: 'End the current session', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'requestPasswordReset', method: 'POST', path: '/v1/auth/password-reset/request', summary: 'Email a password reset link (always 202, no account enumeration)', auth: 'public', body: v.EmailBody, response: { status: 202, schema: OkMessage }, rateLimit: strict },
    { name: 'confirmPasswordReset', method: 'POST', path: '/v1/auth/password-reset/confirm', summary: 'Set a new password using a reset token', auth: 'public', body: v.PasswordResetConfirmBody, response: { status: 200, schema: OkMessage }, rateLimit: strict },
    { name: 'listSessions', method: 'GET', path: '/v1/auth/sessions', summary: 'List own active sessions', auth: 'authenticated', response: { schema: v.SessionInfo, list: true } },
    { name: 'revokeSession', method: 'DELETE', path: '/v1/auth/sessions/{sessionId}', summary: 'Revoke one of own sessions', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'getMe', method: 'GET', path: '/v1/users/me', summary: 'Get own profile', auth: 'authenticated', response: { schema: v.ProfileSchema } },
    { name: 'updateMe', method: 'PATCH', path: '/v1/users/me', summary: 'Update own profile', auth: 'authenticated', body: v.UpdateProfileBody, response: { status: 200, schema: v.ProfileSchema } },
    { name: 'listUserRoles', method: 'GET', path: '/v1/users/{userId}/roles', summary: 'List roles of a user', auth: admin, response: { schema: z.array(z.string()) } },
    { name: 'grantRole', method: 'PUT', path: '/v1/users/{userId}/roles/{role}', summary: 'Grant a role (audited)', auth: admin, response: { status: 200, schema: v.UserSummary } },
    { name: 'revokeRole', method: 'DELETE', path: '/v1/users/{userId}/roles/{role}', summary: 'Revoke a role (audited)', auth: admin, response: { status: 200, schema: v.UserSummary } },
  ],
});
