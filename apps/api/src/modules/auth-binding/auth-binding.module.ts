import { Module } from '@nestjs/common';
import { BootstrapRecoveryModule } from '../bootstrap/bootstrap-recovery.module';
import { AuthBindingController } from './auth-binding.controller';
import { AuthBindingService } from './auth-binding.service';

@Module({
  imports: [BootstrapRecoveryModule],
  controllers: [AuthBindingController],
  providers: [AuthBindingService],
  exports: [AuthBindingService],
})
export class AuthBindingModule {}
