import { env } from '../env';
import { createApiClient } from './client';

let token: string | null = null;
export const setAccessToken = (t: string | null) => { token = t; };

export const api = createApiClient({ baseUrl: env.apiBaseUrl, getToken: () => token });
export { ApiError } from './client';
