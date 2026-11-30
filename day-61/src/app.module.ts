import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventsModule } from './events/events.module.js';
import { UsersModule } from './users/users.module.js';
import { AuthModule } from './auth/auth.module.js';
import { LoggerMiddleware } from './common/logger.middleware.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (env: Record<string, unknown>) => {
        const access = env.JWT_ACCESS_SECRET;
        const refresh = env.JWT_REFRESH_SECRET;
        if (!access || !refresh) {
          throw new Error(
            'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in .env (see .env.example)',
          );
        }
        if (access === refresh) {
          throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
        }
        return env;
      },
    }),
    EventsModule,
    UsersModule,
    AuthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('{*path}');
  }
}
