import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { User as UserRow } from '@prisma/client';
import { CreateUserInput, UserLogin } from './dto/create-user.input';
import { UpdateUserInput } from './dto/update-user.input';
import { customHttpException } from '../utils/helper';
import { PrismaService } from '../prisma/prisma.service';
import * as jwt from 'jsonwebtoken';

/**
 * Compares a login password with the stored one in constant time.
 *
 * User passwords are stored as the plain text the signup form sends (every
 * row in the table, checked 2026-11-16), so this compares plain text. Hashing
 * both sides first gives timingSafeEqual equal-length inputs.
 */
const passwordMatches = (given: string, stored: string): boolean => {
  if (!given || !stored) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(stored).digest();
  return timingSafeEqual(a, b);
};

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}
  async create(createUserInput: CreateUserInput) {
    try {
      const { email } = createUserInput;
      const existingUser = await this.prisma.user.findUnique({
        where: { email },
      });
      if (existingUser) {
        return customHttpException('User already exists!', 'BAD_REQUEST');
      }

      return await this.prisma.user.create({ data: createUserInput });
    } catch (error) {
      throw customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }
  }

  async userLogin({ email, password }: UserLogin) {
    let user: UserRow | null = null;
    try {
      user = await this.prisma.user.findUnique({ where: { email } });
    } catch (error) {
      customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }

    // One answer for an unknown email and a wrong password, so the login
    // form cannot be used to find out who has an account.
    if (!user || !passwordMatches(password, user.password)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Only what usersOrders, find_one and updateUser read. The token has no
    // role claim, which is what keeps it off admin-only operations (see
    // isAdminToken). No cookie is set: the storefront logs in from the
    // Next.js server, and the backend's admin_access_token cookie belongs to
    // the dashboard.
    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name },
      process.env.TOKEN_SECRET,
      { expiresIn: '24h' },
    );
    const { password: _password, ...profile } = user;
    return { ...profile, token };
  }

  async findAll() {
    try {
      return await this.prisma.user.findMany();
    } catch (error) {
      customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }
  }

  async findOne(email: string) {
    try {
      return await this.prisma.user.findFirst({ where: { email } });
    } catch (error) {
      customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }
  }

  /**
   * Updates the signed-in customer's own row, found by the email in their
   * token. The input's email only names the account (the resolver checks it
   * is the caller's); it is never written. Passwords cannot be changed here:
   * that would let anyone holding a stolen token lock the owner out.
   */
  async update(email: string, updateUserInput: UpdateUserInput) {
    const { email: _email, password, ...data } = updateUserInput;
    if (password !== undefined && password !== null) {
      throw new BadRequestException('Password changes are not supported here');
    }
    try {
      return await this.prisma.user.update({ where: { email }, data });
    } catch (error) {
      customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }
  }

  async remove(id: number) {
    try {
      await this.prisma.user.delete({ where: { id } });
    } catch (error) {
      customHttpException(error, 'INTERNAL_SERVER_ERROR');
    }
  }
}
