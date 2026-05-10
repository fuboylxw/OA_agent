import { ElementRefCache } from './element-ref-cache';

describe('ElementRefCache', () => {
  it('keeps refs stable only for elements present in the latest snapshot', () => {
    const cache = new ElementRefCache();

    const first = cache.cacheElements('session-1', 'tab-1', [
      {
        ref: '',
        role: 'button',
        label: 'Old Submit',
        text: 'Old Submit',
        selector: '#old-submit',
      },
      {
        ref: '',
        role: 'input',
        label: 'Amount',
        fieldKey: 'amount',
        selector: '#amount',
      },
    ]);
    const second = cache.cacheElements('session-1', 'tab-1', [
      {
        ref: '',
        role: 'input',
        label: 'Amount',
        fieldKey: 'amount',
        selector: '#amount',
      },
      {
        ref: '',
        role: 'button',
        label: 'New Submit',
        text: 'New Submit',
        selector: '#new-submit',
      },
    ]);

    expect(first[1]?.ref).toBe(second[0]?.ref);
    expect(cache.resolveElement('session-1', 'tab-1', {
      type: 'click',
      target: {
        kind: 'element_ref',
        value: first[0]!.ref,
      },
    } as any)).toBeUndefined();
    expect(cache.resolveElement('session-1', 'tab-1', {
      type: 'click',
      target: {
        kind: 'text',
        value: 'Old Submit',
      },
    } as any)).toBeUndefined();
    expect(cache.resolveElement('session-1', 'tab-1', {
      type: 'click',
      target: {
        kind: 'text',
        value: 'New Submit',
      },
    } as any)?.ref).toBe(second[1]?.ref);
  });
});
