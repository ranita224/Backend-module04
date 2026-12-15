import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { Paginated } from '../pagination.js';

/**
 * INTERCEPTOR job: wraps the handler's return value on the way OUT so every success
 * looks the same: { success: true, data, meta? }. Handlers just return plain data.
 * (A pipe or guard cannot do this: they run before the handler, not after it.)
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    return next.handle().pipe(
      map((value: unknown) => {
        if (value instanceof StreamableFile) return value; // file downloads stay raw
        if (value instanceof Paginated) {
          return { success: true, data: value.items, meta: value.meta };
        }
        return { success: true, data: value ?? null };
      }),
    );
  }
}
