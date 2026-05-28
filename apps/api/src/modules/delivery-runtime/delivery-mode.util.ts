export function isStubDeliveryAllowed() {
  const explicit = String(process.env.ALLOW_STUB_DELIVERY || '').trim().toLowerCase();
  if (explicit === 'true') {
    return true;
  }

  return process.env.NODE_ENV === 'test';
}

export function isStubExecutionMetadata(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  return String((value as Record<string, any>).mode || '').trim().toLowerCase() === 'stub';
}
