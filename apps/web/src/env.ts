export const env = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:3000',
  platformName: (import.meta.env.VITE_PLATFORM_NAME as string | undefined) ?? 'Campus Events Platform',
  isDev: import.meta.env.DEV,
};
