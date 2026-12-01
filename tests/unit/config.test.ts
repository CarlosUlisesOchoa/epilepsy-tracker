import { describe, expect, it } from 'vitest'
import { parseConfig } from '@/lib/config'
import { TEST_ENV } from '../support/env'

const deployed = {
  ...TEST_ENV,
  APP_ENV: 'production',
  APP_URL: 'https://diario.example',
  RATE_LIMIT_BACKEND: 'upstash',
  UPSTASH_REDIS_REST_URL: 'https://fake.upstash.io',
  UPSTASH_REDIS_REST_TOKEN: 'fake-token',
  TRUSTED_IP_HEADER: 'X-Real-IP',
}

describe('configuration validation', () => {
  it('accepts a valid test configuration', () => {
    const cfg = parseConfig({ ...TEST_ENV })
    expect(cfg.APP_URL).toBe('http://localhost:3999')
    expect(cfg.POSTGRES_POOL_MAX).toBe(10)
  })
  it('accepts a valid production configuration and lowercases the IP header', () => {
    expect(parseConfig(deployed).TRUSTED_IP_HEADER).toBe('x-real-ip')
  })
  it('refuses to start production without Upstash, https or a trusted IP header', () => {
    expect(() => parseConfig({ ...deployed, UPSTASH_REDIS_REST_URL: undefined })).toThrow(/UPSTASH_REDIS_REST_URL/)
    expect(() => parseConfig({ ...deployed, UPSTASH_REDIS_REST_TOKEN: '' })).toThrow(/UPSTASH_REDIS_REST_TOKEN/)
    expect(() => parseConfig({ ...deployed, RATE_LIMIT_BACKEND: 'memory' })).toThrow(/RATE_LIMIT_BACKEND/)
    expect(() => parseConfig({ ...deployed, APP_URL: 'http://diario.example' })).toThrow(/https/)
    expect(() => parseConfig({ ...deployed, TRUSTED_IP_HEADER: undefined })).toThrow(/TRUSTED_IP_HEADER/)
    expect(() => parseConfig({ ...deployed, APP_ENV: 'staging', RATE_LIMIT_BACKEND: 'memory' })).toThrow()
  })
  it('requires independent secrets of at least 32 bytes', () => {
    expect(() => parseConfig({ ...TEST_ENV, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/)
    expect(() => parseConfig({ ...TEST_ENV, RATE_LIMIT_KEY_SECRET: undefined })).toThrow(/RATE_LIMIT_KEY_SECRET/)
    expect(() => parseConfig({ ...TEST_ENV, RATE_LIMIT_KEY_SECRET: TEST_ENV.SESSION_SECRET })).toThrow(/different/)
    expect(() => parseConfig({ ...TEST_ENV, SESSION_SECRET: 'change-me-change-me-change-me-change-me' })).toThrow(/placeholder/)
  })
  it('requires APP_URL to be a bare origin', () => {
    expect(() => parseConfig({ ...TEST_ENV, APP_URL: 'http://localhost:3999/app' })).toThrow(/origin/)
    expect(parseConfig({ ...TEST_ENV, APP_URL: 'http://localhost:3999/' }).APP_URL).toBe('http://localhost:3999')
  })
  it('never echoes secret values in errors', () => {
    try {
      parseConfig({ ...TEST_ENV, SESSION_SECRET: 'tiny-secret-value' })
    } catch (e) {
      expect(String(e)).not.toContain('tiny-secret-value')
    }
  })
})
