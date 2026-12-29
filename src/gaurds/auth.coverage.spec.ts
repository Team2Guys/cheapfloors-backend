jest.mock('../utils/helper', () => ({
  customHttpException: (error: any) => {
    throw new Error(typeof error === 'string' ? error : error?.message);
  },
}));

import { INestApplication, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import {
  GraphQLField,
  GraphQLInputType,
  getNamedType,
  isCompositeType,
  isEnumType,
  isInputObjectType,
  isListType,
  isNonNullType,
  isScalarType,
} from 'graphql';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { AuthGuard } from './auth.guard';
import { ADMIN_ONLY_MESSAGE } from './admin.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AccessoriesResolver } from '../accessories/accessories.resolver';
import { AdminsResolver } from '../admins/admins.resolver';
import { AppointmentsResolver } from '../appointments/appointments.resolver';
import { B2bQuotesResolver } from '../b2b_quotes/b2b_quotes.resolver';
import { BlogsResolver } from '../blogs/blogs.resolver';
import { CategoriesResolver } from '../categories/categories.resolver';
import { FileUploadingResolver } from '../file_uploading/file_uploading.resolver';
import { GeneralResolver } from '../general/general.resolver';
import { ProductsResolver } from '../products/products.resolver';
import { RequestCallbacksResolver } from '../request_callbacks/request_callbacks.resolver';
import { SalesProductsResolver } from '../sales-products/sales-products.resolver';
import { SubCategoriesResolver } from '../sub_categories/sub_categories.resolver';
import { UserResolver } from '../user/user.resolver';
import { WhatsAppClicksResolver } from '../whatsapp-clicks/whatsapp-clicks.resolver';

// Builds the whole GraphQL schema with every service mocked, then sends each
// Query and Mutation through the guards main.ts installs, with no token, a
// forged token, a customer token and admin tokens. It pins down which
// operations are reachable without admin rights, so a new resolver is
// admin-only unless someone deliberately adds it to a list below.

const RESOLVERS: Type[] = [
  AccessoriesResolver,
  AdminsResolver,
  AppointmentsResolver,
  B2bQuotesResolver,
  BlogsResolver,
  CategoriesResolver,
  FileUploadingResolver,
  GeneralResolver,
  ProductsResolver,
  RequestCallbacksResolver,
  SalesProductsResolver,
  SubCategoriesResolver,
  UserResolver,
  WhatsAppClicksResolver,
];

// Reachable with no token. Adding to this list makes an operation public:
// check what it returns or changes first.
const PUBLIC_OPS = [
  'Contact_email',
  'Created_appointments',
  'Created_b2bQuote',
  'DeleteImage',
  'Order',
  'accessories',
  'accessory',
  'adminLogin',
  'b2bQuote',
  'blog',
  'blogs',
  'categories',
  'category',
  'createFileUploading',
  'createRequestCallback',
  'createSalesProduct',
  'createSubCategory',
  'createUser',
  'fetchMetatTitle',
  'findAllRedirecturls',
  'findOneRedirecturls',
  'freeSample',
  'get_All_Reviews',
  // Storefront WhatsApp button clicks: stores a validated source ref only.
  'logWhatsAppClick',
  'postpaymentStatus',
  'product',
  'products',
  'subCategories',
  'subCategory',
  'superAdminLogin',
  'userLogin',
];

// Reachable with a customer's token (@AllowCustomer). Each must keep the
// customer to their own data.
const CUSTOMER_OPS = ['find_one', 'updateUser', 'usersOrders'];

// Ops whose arguments cannot be sent as JSON variables (file uploads). Their
// @Public() marker is checked directly instead.
const UPLOAD_OPS: Record<string, [Type, string]> = {
  createFileUploading: [FileUploadingResolver, 'createFileUploading'],
};

const SECRET = 'auth-coverage-spec-secret';
const sign = (payload: object, secret = SECRET) =>
  jwt.sign(payload, secret, { expiresIn: '5m' });
// Shaped like the payloads the login resolvers sign. The old customer token is
// what userLogin signed before this change (the whole User row): it must be
// refused too, since such tokens stay valid for 24 hours after a deploy.
const tokens = {
  admin: () =>
    sign({
      id: 3,
      fullname: 'Test Admin',
      email: 'admin@example.com',
      role: 'Admin',
    }),
  superAdmin: () =>
    sign({
      id: '7',
      fullname: 'Super',
      email: 'super@example.com',
      role: 'super_admin',
    }),
  customer: () =>
    sign({ id: 9, email: 'buyer@example.com', name: 'Test Customer' }),
  oldCustomer: () =>
    sign({
      id: 9,
      name: 'Test Customer',
      email: 'buyer@example.com',
      phone: '0500000000',
      userImageUrl: null,
    }),
  emptyRole: () => sign({ id: 9, email: 'buyer@example.com', role: '' }),
  forged: () =>
    sign({ id: 3, email: 'admin@example.com', role: 'Admin' }, 'wrong-secret'),
};

type Op = { name: string; query: string; variables: Record<string, unknown> };
type Auth = { bearer?: string; cookie?: string };
type Verdict = 'unauthenticated' | 'admin-only' | 'reached' | 'invalid-request';

const sampleValue = (type: GraphQLInputType): unknown => {
  if (isNonNullType(type)) return sampleValue(type.ofType);
  if (isListType(type)) return [];
  if (isEnumType(type)) return type.getValues()[0].name;
  if (isInputObjectType(type)) {
    const out: Record<string, unknown> = {};
    for (const field of Object.values(type.getFields())) {
      if (isNonNullType(field.type)) out[field.name] = sampleValue(field.type);
    }
    return out;
  }
  if (isScalarType(type)) {
    switch (type.name) {
      case 'Int':
      case 'Float':
        return 1;
      case 'Boolean':
        return true;
      case 'ID':
        return '1';
      case 'String':
        return 'x';
      case 'DateTime':
      case 'Date':
        return '2026-12-01T00:00:00.000Z';
      case 'JSON':
      case 'JSONObject':
        return {};
      case 'SchemaJSON':
        return '{}';
    }
  }
  throw new Error(`No sample value for ${String(type)}`);
};

const buildOp = (
  kind: 'query' | 'mutation',
  field: GraphQLField<unknown, unknown>,
): Op => {
  const defs = field.args.map((a) => `$${a.name}: ${String(a.type)}`);
  const args = field.args.map((a) => `${a.name}: $${a.name}`);
  const variables: Record<string, unknown> = {};
  for (const a of field.args) {
    if (isNonNullType(a.type)) variables[a.name] = sampleValue(a.type);
  }
  const selection = isCompositeType(getNamedType(field.type))
    ? ' { __typename }'
    : '';
  const query =
    `${kind}${defs.length ? `(${defs.join(', ')})` : ''} ` +
    `{ ${field.name}${args.length ? `(${args.join(', ')})` : ''}${selection} }`;
  return { name: field.name, query, variables };
};

describe('Every GraphQL operation: who may call it', () => {
  let app: INestApplication;
  let ops: Op[] = [];
  let serviceCalls = 0;
  const savedSecret = process.env.TOKEN_SECRET;

  // One mock per service class, with a jest.fn for each method, so any
  // resolver can be built and a call that reaches a service is counted.
  const mockService = (cls: Type) => {
    const mock: Record<string, jest.Mock> = {};
    for (const name of Object.getOwnPropertyNames(cls.prototype)) {
      if (name === 'constructor') continue;
      mock[name] = jest.fn(() => {
        serviceCalls++;
        return Promise.resolve(null);
      });
    }
    return mock;
  };

  beforeAll(async () => {
    process.env.TOKEN_SECRET = SECRET;
    // The guard logs every refused token; hundreds of them here.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deps = new Set<Type>();
    for (const resolver of RESOLVERS) {
      for (const dep of Reflect.getMetadata('design:paramtypes', resolver) ??
        [])
        deps.add(dep);
    }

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
        ...RESOLVERS,
        ...[...deps].map((dep) => ({
          provide: dep,
          useValue: mockService(dep),
        })),
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.useGlobalGuards(new AuthGuard(new Reflector()));
    await app.init();

    const { schema } = app.get(GraphQLSchemaHost);
    const roots: [
      'query' | 'mutation',
      ReturnType<typeof schema.getQueryType>,
    ][] = [
      ['query', schema.getQueryType()],
      ['mutation', schema.getMutationType()],
    ];
    for (const [kind, root] of roots) {
      for (const field of Object.values(root?.getFields() ?? {})) {
        if (UPLOAD_OPS[field.name]) continue;
        ops.push(buildOp(kind, field));
      }
    }
  });

  afterAll(async () => {
    await app.close();
    process.env.TOKEN_SECRET = savedSecret;
    jest.restoreAllMocks();
  });

  // Sends one operation and says how far it got: stopped by the guard
  // (no/invalid token, or not an admin), or past the guard into the resolver.
  const send = async (op: Op, auth?: Auth) => {
    serviceCalls = 0;
    const req = request(app.getHttpServer()).post('/graphql');
    if (auth?.bearer) req.set('Authorization', `Bearer ${auth.bearer}`);
    if (auth?.cookie) req.set('Cookie', auth.cookie);
    const res = await req.send({ query: op.query, variables: op.variables });
    const error = res.body.errors?.[0];
    const code = error?.extensions?.code;
    let verdict: Verdict = 'reached';
    if (code === 'UNAUTHENTICATED') verdict = 'unauthenticated';
    else if (code === 'FORBIDDEN' && error.message === ADMIN_ONLY_MESSAGE)
      verdict = 'admin-only';
    else if (
      code === 'GRAPHQL_VALIDATION_FAILED' ||
      code === 'BAD_USER_INPUT' ||
      res.status >= 400
    )
      verdict = 'invalid-request';
    return { verdict, serviceCalls, detail: error?.message };
  };

  const sweep = async (auth?: () => Auth) => {
    const out: Record<string, Awaited<ReturnType<typeof send>>> = {};
    for (const op of ops) out[op.name] = await send(op, auth?.());
    return out;
  };
  const named = (
    results: Record<string, { verdict: Verdict }>,
    verdict: Verdict,
  ) =>
    Object.keys(results)
      .filter((name) => results[name].verdict === verdict)
      .sort();
  const withoutUploads = (names: string[]) =>
    names.filter((n) => !UPLOAD_OPS[n]).sort();

  it('finds the resolver operations in the schema', () => {
    // A guard against the sweep silently testing nothing, and against the
    // lists above naming operations that no longer exist.
    expect(ops.length).toBeGreaterThanOrEqual(70);
    const names = [...ops.map((o) => o.name), ...Object.keys(UPLOAD_OPS)];
    expect(
      [...PUBLIC_OPS, ...CUSTOMER_OPS].filter((n) => !names.includes(n)),
    ).toEqual([]);
  });

  it('builds a valid request for every operation', async () => {
    const results = await sweep(() => ({ bearer: tokens.admin() }));
    expect(named(results, 'invalid-request')).toEqual([]);
  });

  it('lets a call with no token reach only the public operations', async () => {
    const results = await sweep();
    expect(named(results, 'reached')).toEqual(withoutUploads(PUBLIC_OPS));
    expect(named(results, 'admin-only')).toEqual([]);
    for (const name of withoutUploads(PUBLIC_OPS)) {
      expect({ name, serviceCalls: results[name].serviceCalls }).toEqual({
        name,
        serviceCalls: 1,
      });
    }
  });

  it('refuses a token signed with another secret on every non-public operation', async () => {
    const results = await sweep(() => ({ bearer: tokens.forged() }));
    expect(named(results, 'reached')).toEqual(withoutUploads(PUBLIC_OPS));
  });

  it.each([
    ['current customer token', tokens.customer],
    ['customer token signed before this change', tokens.oldCustomer],
    ['token with an empty role', tokens.emptyRole],
  ])(
    'lets a %s reach only public and customer operations',
    async (_label, token) => {
      const results = await sweep(() => ({ bearer: token() }));
      expect(named(results, 'reached')).toEqual(
        withoutUploads([...PUBLIC_OPS, ...CUSTOMER_OPS]),
      );
      expect(named(results, 'unauthenticated')).toEqual([]);
    },
  );

  it('refuses a customer token sent as the admin cookie too', async () => {
    const results = await sweep(() => ({
      cookie: `admin_access_token=${tokens.customer()}`,
    }));
    expect(named(results, 'reached')).toEqual(
      withoutUploads([...PUBLIC_OPS, ...CUSTOMER_OPS]),
    );
  });

  it.each([
    [
      'admin bearer token (dashboard server fetches)',
      () => ({ bearer: tokens.admin() }),
    ],
    ['super admin bearer token', () => ({ bearer: tokens.superAdmin() })],
    [
      'admin cookie set at login (dashboard browser calls)',
      () => ({ cookie: `admin_access_token=${tokens.admin()}` }),
    ],
    [
      'super admin cookie',
      () => ({ cookie: `super_admin_access_token=${tokens.superAdmin()}` }),
    ],
  ])('lets every operation through with: %s', async (_label, auth) => {
    const results = await sweep(auth);
    expect(named(results, 'reached')).toEqual(ops.map((o) => o.name).sort());
    // Every admin-only operation got as far as its service.
    const adminOnly = ops
      .map((o) => o.name)
      .filter((n) => !PUBLIC_OPS.includes(n) && !CUSTOMER_OPS.includes(n));
    const notCalled = adminOnly.filter((n) => results[n].serviceCalls === 0);
    expect(notCalled).toEqual([]);
  });

  it('keeps the upload operations public', () => {
    const reflector = new Reflector();
    for (const [name, [cls, method]] of Object.entries(UPLOAD_OPS)) {
      expect({
        name,
        isPublic: reflector.get(IS_PUBLIC_KEY, cls.prototype[method]),
      }).toEqual({
        name,
        isPublic: true,
      });
      expect(PUBLIC_OPS).toContain(name);
    }
  });
});
