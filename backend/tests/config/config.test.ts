import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

const base = { COLLEGE_EMAIL_DOMAINS: 'example.edu, mail.example.edu' };

describe('loadConfig', () => {
  it('applies defaults and parses lists and numbers', () => {
    const c = loadConfig({ ...base, API_PORT: '8080', CORS_ORIGINS: 'http://a.test,http://b.test' });
    expect(c.API_PORT).toBe(8080);
    expect(c.COLLEGE_EMAIL_DOMAINS).toEqual(['example.edu', 'mail.example.edu']);
    expect(c.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(c.TRUST_PROXY).toBe(false);
    expect(c.PLATFORM_NAME).toBe('Campus Events Platform');
  });
  it('treats empty strings as unset for optional values', () => {
    expect(loadConfig({ ...base, DATABASE_URL: '' }).DATABASE_URL).toBeUndefined();
  });
  it('fails fast and names the offending variable', () => {
    expect(() => loadConfig({})).toThrow(/COLLEGE_EMAIL_DOMAINS/);
    expect(() => loadConfig({ ...base, API_PORT: 'abc' })).toThrow(/API_PORT/);
  });
  it('requires CORS origins in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/CORS_ORIGINS/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', CORS_ORIGINS: 'https://app.test' }).NODE_ENV).toBe('production');
  });
});
