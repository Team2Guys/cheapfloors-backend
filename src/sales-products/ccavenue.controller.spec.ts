import { CCAvenueController } from './ccavenue.controller';

const callback = async (params: Record<string, string>) => {
  const ccavenue = {
    decrypt: jest.fn(),
    parseResponseParams: jest.fn().mockReturnValue(params),
  };
  const orders = { postpaymentStatus: jest.fn() };
  const res = { redirect: jest.fn() };
  await new CCAvenueController(ccavenue as any, orders as any).callback(
    'enc',
    res as any,
  );
  return new URL(res.redirect.mock.calls[0][1]).searchParams;
};

describe('CCAvenue callback redirect', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('tells the storefront which detail was refused', async () => {
    const query = await callback({
      order_id: 'CF1',
      order_status: 'Invalid',
      status_message: 'Billing City required parameter missing',
    });
    expect(Object.fromEntries(query)).toEqual({
      success: 'false',
      order: 'CF1',
      status: 'Invalid',
      field: 'city',
    });
  });

  it('a declined card has a status and no field', async () => {
    const query = await callback({ order_id: 'CF1', order_status: 'Failure' });
    expect(query.get('status')).toBe('Failure');
    expect(query.has('field')).toBe(false);
  });

  it('a paid order is unchanged', async () => {
    const query = await callback({ order_id: 'CF1', order_status: 'Success' });
    expect(Object.fromEntries(query)).toEqual({ success: 'true', order: 'CF1' });
  });
});
