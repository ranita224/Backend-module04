import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function run(exception: unknown) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', originalUrl: '/api/x?token=secret' }),
      getResponse: () => ({ status, locals: { requestId: 'req-1' } }),
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return {
    status: status.mock.calls[0][0] as number,
    body: json.mock.calls[0][0],
  };
}

describe('AllExceptionsFilter', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('hides the details of unexpected errors (no message, no stack)', () => {
    const { status, body } = run(
      new Error('database password is hunter2 at /srv/app/db.ts:42'),
    );
    expect(status).toBe(500);
    expect(body.error.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toMatch(/hunter2|db\.ts/);
  });

  it('keeps one shape for HttpExceptions and drops the query string from the path', () => {
    const { status, body } = run(new ForbiddenException('nope'));
    expect(status).toBe(403);
    expect(body).toMatchObject({
      success: false,
      error: {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'nope',
        path: '/api/x',
        requestId: 'req-1',
      },
    });
  });

  it('turns validation message arrays into details', () => {
    const { body } = run(
      new BadRequestException(['a must be a string', 'b is required']),
    );
    expect(body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: ['a must be a string', 'b is required'],
    });
  });
});
