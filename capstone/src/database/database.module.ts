import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service.js';
import { SeedService } from './seed.service.js';

/** Global: any service can inject DatabaseService without importing this module again. */
@Global()
@Module({
  providers: [DatabaseService, SeedService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
