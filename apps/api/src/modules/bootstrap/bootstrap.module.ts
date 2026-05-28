import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BootstrapController } from './bootstrap.controller';
import { BootstrapRecoveryModule } from './bootstrap-recovery.module';
import { BootstrapRuntimeFieldProbeExecutorService } from './bootstrap-runtime-field-probe-executor.service';
import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';
import { BootstrapRuntimeProbeValidationService } from './bootstrap-runtime-probe-validation.service';
import { BootstrapService } from './bootstrap.service';
import { BootstrapRuntimeLearningService } from './bootstrap-runtime-learning.service';
import { PrismaService } from '../common/prisma.service';
import { WorkerAvailabilityService } from './worker-availability.service';
import { TextGuideLlmParserService } from './text-guide-llm-parser.service';
import { AdapterRuntimeModule } from '../adapter-runtime/adapter-runtime.module';
import { DeliveryRuntimeModule } from '../delivery-runtime/delivery-runtime.module';

@Module({
  imports: [
    AdapterRuntimeModule,
    DeliveryRuntimeModule,
    BootstrapRecoveryModule,
    BullModule.registerQueue({
      name: 'bootstrap',
    }),
  ],
  controllers: [BootstrapController],
  providers: [
    BootstrapService,
    BootstrapRuntimeFieldProbeExecutorService,
    BootstrapRuntimeProberService,
    BootstrapRuntimeProbeValidationService,
    BootstrapRuntimeLearningService,
    PrismaService,
    TextGuideLlmParserService,
    WorkerAvailabilityService,
  ],
  exports: [
    BootstrapService,
    BootstrapRuntimeFieldProbeExecutorService,
    BootstrapRuntimeProberService,
    BootstrapRuntimeProbeValidationService,
    BootstrapRuntimeLearningService,
    WorkerAvailabilityService,
    TextGuideLlmParserService,
  ],
})
export class BootstrapModule {}
