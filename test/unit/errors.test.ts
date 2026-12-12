import { describe, expect, it } from 'vitest';
import { ErrorCode, exitCodeForError, ProxyError } from '../../src/index.js';

describe('ProxyError', () => {
  it('carries a stable code and structured details', () => {
    const error = new ProxyError(ErrorCode.ConfigInvalid, 'bad config', {
      details: { field: 'proxy.listen.port' },
    });
    expect(error.code).toBe('PP_CONFIG_INVALID');
    expect(error.toJSON()).toMatchObject({ code: 'PP_CONFIG_INVALID', message: 'bad config' });
    expect(exitCodeForError(error)).toBe(2);
  });

  it('uses exit code 1 for unexpected errors', () => {
    expect(exitCodeForError(new Error('boom'))).toBe(1);
  });
});
