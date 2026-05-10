import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    PrismaService,
    { provide: 'PrismaService', useExisting: PrismaService },
  ],
  exports: [
    PrismaService,
    'PrismaService',
  ],
})
export class PrismaModule {}
