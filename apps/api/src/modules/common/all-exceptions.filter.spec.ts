import { ArgumentsHost, BadRequestException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  it('marks bad requests as user input errors with issue details', () => {
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({
          method: 'POST',
          url: '/api/v1/process-library',
          traceId: 'trace-1',
        }),
      }),
    } as unknown as ArgumentsHost;
    const filter = new AllExceptionsFilter();

    filter.catch(new BadRequestException(['流程定义内容无法解析，请检查 JSON 格式']), host);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'USER_INPUT_INVALID',
      userMessage: '用户传入的信息有问题，请按提示修改后重试',
      message: ['流程定义内容无法解析，请检查 JSON 格式'],
      issues: [{ message: '流程定义内容无法解析，请检查 JSON 格式' }],
    }));
  });
});
