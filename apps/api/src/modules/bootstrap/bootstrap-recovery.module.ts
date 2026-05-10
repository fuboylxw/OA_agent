import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BootstrapRecoveryService } from './bootstrap-recovery.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'bootstrap',
    }),
  ],
  providers: [BootstrapRecoveryService],
  exports: [BootstrapRecoveryService],
})
export class BootstrapRecoveryModule {}
