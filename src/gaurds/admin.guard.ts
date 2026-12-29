import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { GqlContextType, GqlExecutionContext } from '@nestjs/graphql';

export const ADMIN_ONLY_MESSAGE = 'Admin access required';

/**
 * True when a verified token payload belongs to an admin or the super admin.
 *
 * Customer tokens from userLogin are signed with the same secret as admin
 * tokens, so the signature alone does not tell them apart. The role claim
 * does: every Admins row has a role (default "Admin"), the super admin token
 * carries "super_admin", and the User table has no role column, so a customer
 * token never has one.
 */
export const isAdminToken = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object') return false;
  const role = (payload as { role?: unknown }).role;
  return typeof role === 'string' && role.trim() !== '';
};

/**
 * Lets a request through only when it carries an admin or super admin token.
 *
 * The global AuthGuard already refuses customer tokens on every operation that
 * is neither @Public() nor @AllowCustomer(). This guard states the same rule
 * explicitly on resolvers that return customer data, so it still holds if one
 * of them is later marked @AllowCustomer() by mistake. It runs after AuthGuard,
 * which verifies the JWT and puts its payload on req.user.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req =
      context.getType<GqlContextType>() === 'graphql'
        ? GqlExecutionContext.create(context).getContext().req
        : context.switchToHttp().getRequest();

    const user = req?.user;
    if (!user || typeof user !== 'object') {
      throw new UnauthorizedException('Authentication required');
    }

    if (!isAdminToken(user)) {
      throw new ForbiddenException(ADMIN_ONLY_MESSAGE);
    }

    return true;
  }
}
