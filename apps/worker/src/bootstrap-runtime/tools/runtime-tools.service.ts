import { Injectable } from '@nestjs/common';

@Injectable()
export class RuntimeToolsService {
  listAvailableTools() {
    return [
      'auth_probe',
      'login_probe',
      'session_verify',
      'browser_preflight',
      'extract_hidden_fields',
      'inspect_field_contracts',
      'capture_submit',
      'replay_submit',
      'replay_query',
      'patch_runtime_hypothesis',
      'propose_runtime_patch',
      'compute_runtime_fingerprint',
    ];
  }
}
