import { Module } from '@nestjs/common';
import { BootstrapModule } from '../bootstrap/bootstrap.module';
import { ProcessLibraryController } from './process-library.controller';
import { ProcessLibraryService } from './process-library.service';
import { ProcessToolRegistryService } from './process-tool-registry.service';

@Module({
  imports: [BootstrapModule],
  controllers: [ProcessLibraryController],
  providers: [ProcessLibraryService, ProcessToolRegistryService],
  exports: [ProcessLibraryService, ProcessToolRegistryService],
})
export class ProcessLibraryModule {}
