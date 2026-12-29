jest.mock('../utils/helper', () => ({
  customHttpException: (error: any) => {
    throw new Error(typeof error === 'string' ? error : error?.message);
  },
  sendEmailHandler: jest.fn().mockResolvedValue(undefined),
  contactusEmail: jest.fn().mockResolvedValue(undefined),
}));

import { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { AuthGuard } from '../gaurds/auth.guard';
import { SalesProductsResolver } from './sales-products.resolver';
import { SalesProductsService } from './sales-products.service';

// Runs every sales operation through the same guards main.ts installs, with
// the service mocked, so it checks who may call what without touching a
// database or sending mail.

const SECRET = 'sales-auth-spec-secret';

// Payloads shaped like the ones the login resolvers sign: adminLogin signs the
// Admins row (has role), superAdminLogin signs role "super_admin", userLogin
// signs the User row (no role column).
const sign = (payload: object, secret = SECRET) =>
  jwt.sign(payload, secret, { expiresIn: '5m' });
const tokens = {
  admin: () => sign({ id: 3, fullname: 'Test Admin', email: 'admin@example.com', role: 'Admin' }),
  superAdmin: () => sign({ id: '7', fullname: 'Super', email: 'super@example.com', role: 'super_admin' }),
  customer: () => sign({ id: 9, name: 'Test Customer', email: 'buyer@example.com', phone: null }),
  forged: () => sign({ id: 3, email: 'admin@example.com', role: 'Admin' }, 'wrong-secret'),
};

const orderInput = {
  firstName: 'A',
  lastName: 'B',
  email: 'buyer@example.com',
  country: 'UAE',
  city: 'Dubai',
  address: 'Somewhere',
  note: '',
  phone: '000',
  emirate: 'Dubai',
  products: [],
  shipmentFee: 0,
  totalPrice: 0,
  shippingMethod: {},
};

type Op = { name: string; query: string; variables?: object; method: string };

const ADMIN_OPS: Op[] = [
  { name: 'AllOrders', query: 'query { AllOrders { __typename } }', method: 'findAll' },
  { name: 'AllOrdersFree', query: 'query { AllOrdersFree { __typename } }', method: 'findAllFreesample' },
  { name: 'GET_ALL_RECORDS', query: 'query { GET_ALL_RECORDS { __typename } }', method: 'get_all_records' },
  { name: 'MONTHLYCHARTS', query: 'query { MONTHLYCHARTS { __typename } }', method: 'getMonthlyAppointments' },
  { name: 'WEEKLYCHARTS', query: 'query { WEEKLYCHARTS { __typename } }', method: 'getLast7DaysStats' },
  {
    name: 'updateOrderStatus',
    query: 'mutation { updateOrderStatus(orderId: "ORD-1", status: shipped) { __typename } }',
    method: 'updateOrderStatus',
  },
  {
    name: 'updateOrderDeliveryDate',
    query:
      'mutation { updateOrderDeliveryDate(orderId: "ORD-1", deliveryDate: "2026-12-01T00:00:00.000Z") { __typename } }',
    method: 'updateOrderdeliveryDate',
  },
];

const PUBLIC_OPS: Op[] = [
  {
    name: 'createSalesProduct',
    query:
      'mutation ($input: CreateOrderInput!) { createSalesProduct(createSalesProductInput: $input) { __typename } }',
    variables: { input: orderInput },
    method: 'create',
  },
  {
    name: 'freeSample',
    query: 'mutation ($input: CreateOrderInput!) { freeSample(createFreesample: $input) { __typename } }',
    variables: { input: orderInput },
    method: 'freeSample',
  },
  {
    name: 'postpaymentStatus',
    query: 'mutation { postpaymentStatus(postpaymentStatus: { orderId: "ORD-1" }) { __typename } }',
    method: 'findOne',
  },
  { name: 'Order', query: 'query { Order(orderId: "ORD-1") { __typename } }', method: 'findOne' },
  {
    name: 'Contact_email',
    query:
      'mutation { Contact_email(contactUsEmail: { firstName: "A", LastName: "B", email: "a@example.com", phoneNumber: "1", message: "hi" }) { __typename } }',
    method: 'contactUs',
  },
];

// The frontend's GET_ORDER_HISTORY declares $email as String!.
const USERS_ORDERS = 'query ($email: String!) { usersOrders(email: $email) { __typename } }';

describe('SalesProductsResolver auth', () => {
  let app: INestApplication;
  let service: Record<string, jest.Mock>;
  const savedSecret = process.env.TOKEN_SECRET;

  beforeAll(async () => {
    process.env.TOKEN_SECRET = SECRET;
    service = {
      create: jest.fn().mockResolvedValue({}),
      freeSample: jest.fn().mockResolvedValue({}),
      findOne: jest.fn().mockResolvedValue({}),
      findAll: jest.fn().mockResolvedValue([]),
      findAllFreesample: jest.fn().mockResolvedValue([]),
      findOrderByMail: jest.fn().mockResolvedValue([]),
      updateOrderStatus: jest.fn().mockResolvedValue({}),
      updateOrderdeliveryDate: jest.fn().mockResolvedValue({}),
      get_all_records: jest.fn().mockResolvedValue({}),
      contactUs: jest.fn().mockResolvedValue({}),
      getMonthlyAppointments: jest.fn().mockResolvedValue({}),
      getLast7DaysStats: jest.fn().mockResolvedValue([]),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          autoSchemaFile: true,
          csrfPrevention: false,
          context: ({ req, res }) => ({ req, res }),
        }),
      ],
      providers: [
        SalesProductsResolver,
        { provide: SalesProductsService, useValue: service },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.useGlobalGuards(new AuthGuard(new Reflector()));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    process.env.TOKEN_SECRET = savedSecret;
  });

  beforeEach(() => Object.values(service).forEach((fn) => fn.mockClear()));

  const gql = (
    op: { query: string; variables?: object },
    auth?: { bearer?: string; cookie?: string },
  ) => {
    const req = request(app.getHttpServer()).post('/graphql');
    if (auth?.bearer) req.set('Authorization', `Bearer ${auth.bearer}`);
    if (auth?.cookie) req.set('Cookie', auth.cookie);
    return req.send({ query: op.query, variables: op.variables });
  };
  const errorCode = (res: request.Response) =>
    res.body.errors?.[0]?.extensions?.code;

  describe.each(ADMIN_OPS)('$name (admin only)', (op) => {
    it('rejects a call with no token', async () => {
      const res = await gql(op);
      expect(errorCode(res)).toBe('UNAUTHENTICATED');
      expect(service[op.method]).not.toHaveBeenCalled();
    });

    it('rejects a token signed with another secret', async () => {
      const res = await gql(op, { bearer: tokens.forged() });
      expect(errorCode(res)).toBe('UNAUTHENTICATED');
      expect(service[op.method]).not.toHaveBeenCalled();
    });

    it('rejects a customer token', async () => {
      const res = await gql(op, { bearer: tokens.customer() });
      expect(errorCode(res)).toBe('FORBIDDEN');
      expect(service[op.method]).not.toHaveBeenCalled();
    });

    it('allows an admin bearer token (dashboard server fetches)', async () => {
      const res = await gql(op, { bearer: tokens.admin() });
      expect(res.body.errors).toBeUndefined();
      expect(service[op.method]).toHaveBeenCalledTimes(1);
    });

    it('allows a super admin bearer token', async () => {
      const res = await gql(op, { bearer: tokens.superAdmin() });
      expect(res.body.errors).toBeUndefined();
      expect(service[op.method]).toHaveBeenCalledTimes(1);
    });

    it('allows the admin cookie the backend sets at login (dashboard browser calls)', async () => {
      const res = await gql(op, { cookie: `admin_access_token=${tokens.admin()}` });
      expect(res.body.errors).toBeUndefined();
      expect(service[op.method]).toHaveBeenCalledTimes(1);
    });
  });

  describe.each(PUBLIC_OPS)('$name (public)', (op) => {
    it('still works with no token', async () => {
      const res = await gql(op);
      expect(res.body.errors).toBeUndefined();
      expect(service[op.method]).toHaveBeenCalledTimes(1);
    });
  });

  describe('usersOrders', () => {
    it('rejects a call with no token', async () => {
      const res = await gql({ query: USERS_ORDERS, variables: { email: 'buyer@example.com' } });
      expect(errorCode(res)).toBe('UNAUTHENTICATED');
      expect(service.findOrderByMail).not.toHaveBeenCalled();
    });

    it("returns the signed-in customer's own orders", async () => {
      const res = await gql(
        { query: USERS_ORDERS, variables: { email: 'buyer@example.com' } },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(service.findOrderByMail).toHaveBeenCalledWith('buyer@example.com');
    });

    it('treats the email case-insensitively but queries the token email', async () => {
      const res = await gql(
        { query: USERS_ORDERS, variables: { email: 'Buyer@Example.com' } },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(service.findOrderByMail).toHaveBeenCalledWith('buyer@example.com');
    });

    it("refuses another customer's email", async () => {
      const res = await gql(
        { query: USERS_ORDERS, variables: { email: 'someone-else@example.com' } },
        { bearer: tokens.customer() },
      );
      expect(errorCode(res)).toBe('FORBIDDEN');
      expect(service.findOrderByMail).not.toHaveBeenCalled();
    });

    it('works without the email argument', async () => {
      const res = await gql(
        { query: 'query { usersOrders { __typename } }' },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(service.findOrderByMail).toHaveBeenCalledWith('buyer@example.com');
    });

    it('rejects a forged token', async () => {
      const res = await gql(
        { query: USERS_ORDERS, variables: { email: 'buyer@example.com' } },
        { bearer: tokens.forged() },
      );
      expect(errorCode(res)).toBe('UNAUTHENTICATED');
      expect(service.findOrderByMail).not.toHaveBeenCalled();
    });
  });
});
