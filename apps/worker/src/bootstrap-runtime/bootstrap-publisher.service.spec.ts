import { BootstrapPublisherService } from './bootstrap-publisher.service';

describe('BootstrapPublisherService', () => {
  it('compiles detailed runtime execution contracts for publishable flows', () => {
    const service = new BootstrapPublisherService();

    const contract = service.buildRuntimeContract({
      decision: {
        decision: 'pass',
        publishable: true,
        reason: 'runtime verified',
        missingEvidence: [],
        publishableFlowCodes: ['flow_leave'],
        blockedFlowCodes: ['flow_guest'],
      },
      validationResults: [
        {
          processCode: 'flow_leave',
          overall: 'passed',
          runtimeFieldContracts: [
            {
              fieldKey: 'start_date',
              label: '开始日期',
              selector: '#field0001',
              controlFamily: 'date',
              probeStrategy: 'date_input',
              verifyStrategy: 'dom_readback',
              truthLevel: 'readback_verified',
              requestFieldName: 'field0001',
              requestPatches: [{ path: 'body.field0001', source: 'start_date' }],
              evidence: ['dom_binding', 'request_binding', 'readback_verified'],
              source: 'runtime_field_contracts',
              readbackVerified: true,
              verificationStatus: 'readback_verified',
            },
          ],
          businessRecordEvidence: {
            exists: true,
            recordIds: ['REQ-1001'],
          },
        },
        {
          processCode: 'flow_guest',
          overall: 'partial',
          failureType: 'truth_missing',
          reason: 'missing business truth',
          runtimeFieldContracts: [],
        },
      ],
      flowModels: [
        {
          processCode: 'flow_leave',
          processName: '请假申请',
          accessMode: 'url',
          runtimeModel: {
            accessMode: 'url',
            authRequirements: [],
            preflightInteractions: [],
            submitStrategy: 'browser_submit',
            statusStrategy: 'network_status',
            resultVerificationStrategy: 'business_record_query',
            fallbackStrategy: 'retry_runtime_probe',
            learnedQueryRuntime: {
              deliveryPath: 'url',
              matchedRecordIds: ['REQ-1001'],
              networkStatus: {
                url: 'https://oa.example.com/query',
                method: 'POST',
                bodyMode: 'json',
              },
            },
          },
          verificationState: {
            completenessScore: 0.92,
            fieldCoverageScore: 0.95,
            controlCoverageScore: 0.9,
            tableCoverageScore: 1,
            branchCoverageScore: 1,
            submitReliabilityScore: 0.9,
            businessTruthScore: 0.9,
            publishRisk: 'low',
            unresolvedItems: [],
          },
          fieldSemantics: [],
          groupSchemas: [],
          tableSchemas: [],
          controlGraph: [],
          branchRules: [],
          attachmentSemantics: [],
          postActions: [],
          flowIdentity: {
            processCode: 'flow_leave',
            processName: '请假申请',
            sourceFingerprint: 'hash',
            versionTag: 'v1',
          },
          flowScope: {},
          launchContext: {
            stage: 'launch',
            entryAction: 'goto',
            launchFieldKeys: ['start_date'],
            launchInteractionCount: 1,
          },
          sourceType: 'page_flow',
          sourceEvidenceRefs: [],
        } as any,
      ],
    });

    expect(contract.contractVersion).toBe('runtime_execution_contract.v1');
    expect(contract.publishableFlowCodes).toEqual(['flow_leave']);
    expect(contract.blockedFlowCodes).toContain('flow_guest');
    expect(contract.flowExecutionContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        processCode: 'flow_leave',
        publishable: true,
        runtimeVerified: true,
        accessMode: 'url',
        networkFieldContracts: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'start_date',
            inputMode: 'network_patch',
            verificationStatus: 'runtime_verified',
          }),
        ]),
        evidenceLedger: expect.arrayContaining([
          expect.objectContaining({
            ref: 'field:start_date',
            kind: 'field',
            truthLevel: 'readback_verified',
          }),
          expect.objectContaining({
            ref: 'query_status:learned_runtime',
            kind: 'query_status',
          }),
          expect.objectContaining({
            ref: 'business_record:confirmed',
            kind: 'business_record',
            truthLevel: 'business_verified',
          }),
        ]),
      }),
    ]));
  });
});
