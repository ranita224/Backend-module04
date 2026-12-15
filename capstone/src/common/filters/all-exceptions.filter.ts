import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

export interface ErrorBody {
  success: false;
  error: {
    statusCode: number;
    code: string;
    message: string;
    details?: string[];
    path: string;
    timestamp: string;
    requestId?: string;
  };
}

interface NormalizedError {
  status: number;
  code: string;
  message: string;
  details?: string[];
}

const GENERIC_MESSAGES: Partial<Record<number, string>> = {
  [HttpStatus.TOO_MANY_REQUESTS]:
    'Too many requests. Please slow down and try again shortly.',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal server error',
};

/**
 * EXCEPTION FILTER job: whatever goes wrong at ANY step of the lifecycle
 * (middleware, guard, interceptor, pipe, handler) leaves the API in ONE format.
 * Unknown errors become a generic 500: the stack trace goes to the log, never to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') return;

    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const normalized = this.normalize(exception);

    const line = `${req.method} ${req.originalUrl.split('?')[0]} -> ${normalized.status} ${normalized.code}`;
    if (normalized.status >= 500) {
      this.logger.error(
        line,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn(line);
    }

    const body: ErrorBody = {
      success: false,
      error: {
        statusCode: normalized.status,
        code: normalized.code,
        message: normalized.message,
        ...(normalized.details ? { details: normalized.details } : {}),
        path: req.originalUrl.split('?')[0],
        timestamp: new Date().toISOString(),
        requestId: res.locals.requestId as string | undefined,
      },
    };
    res.status(normalized.status).json(body);
  }

  private normalize(exception: unknown): NormalizedError {
    // Express' body parser errors (malformed JSON, body too large) arrive as an HttpException whose
    // `cause` is the original error. Give them a fixed message instead of the parser's own text.
    const cause = (
      exception instanceof HttpException ? exception.cause : exception
    ) as { type?: string } | undefined;
    if (cause?.type === 'entity.parse.failed') {
      return {
        status: 400,
        code: 'MALFORMED_BODY',
        message: 'Request body is not valid JSON',
      };
    }
    if (cause?.type === 'entity.too.large') {
      return {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large',
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const fallbackCode = (HttpStatus[status] ?? 'ERROR').toString();

      if (typeof response === 'string') {
        return {
          status,
          code: fallbackCode,
          message: GENERIC_MESSAGES[status] ?? response,
        };
      }

      const body = response as { message?: string | string[]; code?: string };
      if (Array.isArray(body.message)) {
        return {
          status,
          code: 'VALIDATION_FAILED',
          message: 'Validation failed',
          details: body.message,
        };
      }
      return {
        status,
        code: body.code ?? fallbackCode,
        message: GENERIC_MESSAGES[status] ?? body.message ?? exception.message,
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: GENERIC_MESSAGES[HttpStatus.INTERNAL_SERVER_ERROR]!,
    };
  }
}
