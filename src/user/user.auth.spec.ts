jest.mock('../utils/helper', () => ({
  customHttpException: (error: any) => {
    throw new Error(typeof error === 'string' ? error : error?.message);
  },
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
import { PrismaService } from '../prisma/prisma.service';
import { AdminsResolver } from '../admins/admins.resolver';
import { AdminsService } from '../admins/admins.service';
import { UserResolver } from './user.resolver';
import { UserService } from './user.service';

// Runs the user operations through the guards main.ts installs, with the real
// UserService on a mocked Prisma client, so the login check, the token it
// signs and the own-record rules are all exercised without a database.

const SECRET = 'user-auth-spec-secret';
const sign = (payload: object, secret = SECRET) =>
  jwt.sign(payload, secret, { expiresIn: '5m' });
const tokens = {
  admin: () =>
    sign({
      id: 3,
      fullname: 'Test Admin',
      email: 'admin@example.com',
      role: 'Admin',
    }),
  superAdmin: () =>
    sign({ id: '7', email: 'super@example.com', role: 'super_admin' }),
  customer: () =>
    sign({ id: 9, email: 'buyer@example.com', name: 'Test Customer' }),
};

const BUYER = {
  id: 9,
  name: 'Test Customer',
  email: 'buyer@example.com',
  password: 'right-pass',
  phone: '0500000000',
  userImageUrl: null,
};

const LOGIN = `mutation ($input: UserLogin!) {
  userLogin(userLogin: $input) { id email name token }
}`;
const SIGNUP = `mutation ($input: CreateUserInput!) {
  createUser(createUser: $input) { id email name }
}`;
// The frontend's FIND_ONE_USER and UPDATE_USER documents.
const FIND_ONE = `query FindOne($email: String!) {
  find_one(email: $email) { id name email token userImageUrl }
}`;
const UPDATE = `mutation UpdateUser($updateUser: UpdateUserInput!) {
  updateUser(updateUser: $updateUser) { id name }
}`;
const CREATE_ADMIN = `mutation ($input: CreateAdminInput!) {
  createAdmin(createAdminInput: $input) { id }
}`;

describe('UserResolver auth', () => {
  let app: INestApplication;
  const prisma = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  const adminsService = {
    create: jest.fn().mockResolvedValue({ id: 1 }),
    findAll: jest.fn().mockResolvedValue([]),
  };
  const savedSecret = process.env.TOKEN_SECRET;

  beforeAll(async () => {
    process.env.TOKEN_SECRET = SECRET;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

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
        UserResolver,
        UserService,
        { provide: PrismaService, useValue: prisma },
        AdminsResolver,
        { provide: AdminsService, useValue: adminsService },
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
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    for (const fn of [
      ...Object.values(prisma.user),
      ...Object.values(adminsService),
    ])
      fn.mockClear();
    prisma.user.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(where.email === BUYER.email ? { ...BUYER } : null),
    );
    prisma.user.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(where.email === BUYER.email ? { ...BUYER } : null),
    );
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 10, ...data }),
    );
    prisma.user.update.mockImplementation(({ data }) =>
      Promise.resolve({ ...BUYER, ...data }),
    );
  });

  const gql = (
    query: string,
    variables?: object,
    auth?: { bearer?: string; cookie?: string },
  ) => {
    const req = request(app.getHttpServer()).post('/graphql');
    if (auth?.bearer) req.set('Authorization', `Bearer ${auth.bearer}`);
    if (auth?.cookie) req.set('Cookie', auth.cookie);
    return req.send({ query, variables });
  };
  const errorOf = (res: request.Response) => ({
    code: res.body.errors?.[0]?.extensions?.code,
    message: res.body.errors?.[0]?.message,
  });
  const login = (email: string, password: string) =>
    gql(LOGIN, { input: { email, password } });

  describe('userLogin', () => {
    it('refuses a wrong password for an existing account', async () => {
      const res = await login(BUYER.email, 'wrong-pass');
      expect(errorOf(res)).toEqual({
        code: 'UNAUTHENTICATED',
        message: 'Invalid email or password',
      });
      expect(res.body.data).toBeNull();
    });

    it('gives an unknown email the same answer as a wrong password', async () => {
      const res = await login('nobody@example.com', 'right-pass');
      expect(errorOf(res)).toEqual({
        code: 'UNAUTHENTICATED',
        message: 'Invalid email or password',
      });
    });

    it('refuses an empty password', async () => {
      const res = await login(BUYER.email, '');
      expect(errorOf(res).code).toBe('UNAUTHENTICATED');
    });

    it('refuses a password that only differs in case or by a prefix', async () => {
      for (const attempt of ['Right-pass', 'right-pas', 'right-pass ']) {
        const res = await login(BUYER.email, attempt);
        expect({ attempt, code: errorOf(res).code }).toEqual({
          attempt,
          code: 'UNAUTHENTICATED',
        });
      }
    });

    it('logs in with the stored password and signs a customer token without a role', async () => {
      const res = await login(BUYER.email, 'right-pass');
      expect(res.body.errors).toBeUndefined();
      const { token, ...profile } = res.body.data.userLogin;
      expect(profile).toEqual({ id: 9, email: BUYER.email, name: BUYER.name });

      const payload = jwt.verify(token, SECRET) as jwt.JwtPayload;
      expect(payload).toMatchObject({
        id: 9,
        email: BUYER.email,
        name: BUYER.name,
      });
      expect(payload).not.toHaveProperty('role');
      expect(payload).not.toHaveProperty('password');
      expect(payload).not.toHaveProperty('phone');
    });

    it('does not set the admin_access_token cookie (or any cookie)', async () => {
      const res = await login(BUYER.email, 'right-pass');
      expect(res.body.errors).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('the sign-up-to-admin chain', () => {
    it('stops a new customer account from creating an admin', async () => {
      const signup = await gql(SIGNUP, {
        input: {
          email: 'attacker@example.com',
          password: 'chosen-pass',
          name: 'Attacker',
        },
      });
      expect(signup.body.errors).toBeUndefined();

      // Logging in with any other password used to work.
      prisma.user.findUnique.mockResolvedValue({
        id: 10,
        name: 'Attacker',
        email: 'attacker@example.com',
        password: 'chosen-pass',
        phone: null,
        userImageUrl: null,
      });
      expect(
        errorOf(await login('attacker@example.com', 'anything')).code,
      ).toBe('UNAUTHENTICATED');

      // With the right password the customer gets a token, but it is not an
      // admin token.
      const ok = await login('attacker@example.com', 'chosen-pass');
      const token = ok.body.data.userLogin.token;

      for (const auth of [
        { bearer: token },
        { cookie: `admin_access_token=${token}` },
      ]) {
        const res = await gql(
          CREATE_ADMIN,
          {
            input: {
              fullname: 'Mallory',
              email: 'mallory@example.com',
              password: 'x',
              role: 'Admin',
            },
          },
          auth,
        );
        expect(errorOf(res)).toEqual({
          code: 'FORBIDDEN',
          message: 'Admin access required',
        });
      }
      expect(adminsService.create).not.toHaveBeenCalled();

      for (const query of [
        'query { admins { id } }',
        'query { All_user { id } }',
        'mutation { remove_user(id: 9) { id } }',
      ]) {
        const res = await gql(query, undefined, { bearer: token });
        expect({ query, ...errorOf(res) }).toEqual({
          query,
          code: 'FORBIDDEN',
          message: 'Admin access required',
        });
      }
      expect(prisma.user.findMany).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('still lets an admin create an admin', async () => {
      const res = await gql(
        CREATE_ADMIN,
        { input: { fullname: 'New', email: 'new@example.com', password: 'x' } },
        { bearer: tokens.admin() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(adminsService.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('find_one', () => {
    it('needs a token', async () => {
      const res = await gql(FIND_ONE, { email: BUYER.email });
      expect(errorOf(res).code).toBe('UNAUTHENTICATED');
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it("returns the signed-in customer's own record", async () => {
      const res = await gql(
        FIND_ONE,
        { email: BUYER.email },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.find_one).toMatchObject({
        id: 9,
        email: BUYER.email,
      });
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { email: BUYER.email },
      });
    });

    it('matches the email case-insensitively but looks up the token email', async () => {
      const res = await gql(
        FIND_ONE,
        { email: 'Buyer@Example.com' },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { email: BUYER.email },
      });
    });

    it("refuses another customer's email", async () => {
      const res = await gql(
        FIND_ONE,
        { email: 'someone-else@example.com' },
        { bearer: tokens.customer() },
      );
      expect(errorOf(res).code).toBe('FORBIDDEN');
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('refuses admin tokens, whose id and email are not a customer account', async () => {
      for (const token of [tokens.admin(), tokens.superAdmin()]) {
        const res = await gql(
          FIND_ONE,
          { email: 'admin@example.com' },
          { bearer: token },
        );
        expect(errorOf(res).code).toBe('FORBIDDEN');
      }
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('updateUser', () => {
    it('needs a token', async () => {
      const res = await gql(UPDATE, {
        updateUser: { email: BUYER.email, name: 'New name' },
      });
      expect(errorOf(res).code).toBe('UNAUTHENTICATED');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("updates the signed-in customer's own record (profile page input)", async () => {
      const res = await gql(
        UPDATE,
        {
          updateUser: {
            name: 'New name',
            email: BUYER.email,
            userImageUrl: { imageUrl: 'https://img/x.png' },
          },
        },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.updateUser).toEqual({ id: 9, name: 'New name' });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { email: BUYER.email },
        data: {
          name: 'New name',
          userImageUrl: { imageUrl: 'https://img/x.png' },
        },
      });
    });

    it('updates the own record when the input has no email', async () => {
      const res = await gql(
        UPDATE,
        { updateUser: { name: 'New name' } },
        { bearer: tokens.customer() },
      );
      expect(res.body.errors).toBeUndefined();
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { email: BUYER.email },
        data: { name: 'New name' },
      });
    });

    it("refuses to touch another customer's record", async () => {
      const res = await gql(
        UPDATE,
        { updateUser: { email: 'someone-else@example.com', name: 'Owned' } },
        { bearer: tokens.customer() },
      );
      expect(errorOf(res).code).toBe('FORBIDDEN');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('refuses a password change', async () => {
      const res = await gql(
        UPDATE,
        { updateUser: { email: BUYER.email, password: 'new-pass' } },
        { bearer: tokens.customer() },
      );
      expect(errorOf(res).message).toBe(
        'Password changes are not supported here',
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('refuses admin tokens', async () => {
      const res = await gql(
        UPDATE,
        { updateUser: { name: 'x' } },
        { bearer: tokens.admin() },
      );
      expect(errorOf(res).code).toBe('FORBIDDEN');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  it('keeps sign-up public', async () => {
    const res = await gql(SIGNUP, {
      input: { email: 'new@example.com', password: 'pass1234', name: 'New' },
    });
    expect(res.body.errors).toBeUndefined();
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
  });
});
