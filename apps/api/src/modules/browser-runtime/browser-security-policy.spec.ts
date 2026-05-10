import { BrowserSecurityPolicy } from './browser-security-policy';

describe('BrowserSecurityPolicy', () => {
  it('drops unsafe element hrefs from snapshots without allowing unsafe navigation', () => {
    const policy = new BrowserSecurityPolicy();
    const snapshot = policy.sanitizeSnapshot({
      snapshotId: 'snapshot-1',
      title: 'Form',
      url: 'https://example.com/form',
      generatedAt: new Date().toISOString(),
      regions: [],
      forms: [],
      tables: [],
      dialogs: [],
      importantTexts: [],
      structuredText: '',
      interactiveElements: [
        {
          ref: 'e1',
          role: 'link',
          label: 'Save',
          text: 'Save',
          href: 'javascript:void(0)',
        },
        {
          ref: 'e2',
          role: 'link',
          label: 'Help',
          text: 'Help',
          href: 'https://example.com/help',
        },
      ],
    } as any);

    expect(snapshot.interactiveElements[0]?.href).toBeUndefined();
    expect(snapshot.interactiveElements[1]?.href).toBe('https://example.com/help');
    expect(() => policy.sanitizeUrl('javascript:void(0)')).toThrow('Blocked unsafe URL');
    expect(() => policy.assertStepAllowed({
      type: 'goto',
      value: 'javascript:void(0)',
    } as any)).toThrow('Blocked unsafe URL');
  });
});
