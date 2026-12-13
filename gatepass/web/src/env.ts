const get = (k: string) => (import.meta.env[k] as string | undefined) ?? '';

export const env = {
  apiBaseUrl: get('VITE_API_BASE_URL') || 'http://localhost:3000',
  platformName: get('VITE_PLATFORM_NAME') || 'Campus Events Platform',
  userPoolId: get('VITE_COGNITO_USER_POOL_ID'),
  clientId: get('VITE_COGNITO_CLIENT_ID'),
};
