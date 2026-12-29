import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { GqlContextType, GqlExecutionContext } from '@nestjs/graphql';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator'; // Import the Public metadata key
import { ALLOW_CUSTOMER_KEY } from '../decorators/allow-customer.decorator';
import { ADMIN_ONLY_MESSAGE, isAdminToken } from './admin.guard';

/**
 * Installed globally in main.ts. Every operation is admin-only unless it says
 * otherwise:
 * - @Public(): no token needed.
 * - @AllowCustomer(): any valid token, including a customer's. The resolver
 *   must keep the customer to their own data.
 * - neither: a valid admin or super admin token. Customer tokens are signed
 *   with the same secret, so they pass the signature check and are refused on
 *   their missing role (see isAdminToken).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_KEY,
      targets,
    );
    if (isPublic) {
      return true;
    }

    let req;

    const contextType = context.getType<GqlContextType>();

    if (contextType === 'http') {
      req = context.switchToHttp().getRequest();
    } else if (contextType === 'graphql') {
      req = GqlExecutionContext.create(context).getContext().req;
    } else {
      throw new UnauthorizedException('Unsupported request type');
    }

    if (!req) {
      console.error('[AuthGuard] Request object is undefined.');
      throw new UnauthorizedException('Request is undefined');
    }

    let token =
      req.cookies?.admin_access_token || req.cookies?.super_admin_access_token;
    if (!token) {
      const authHeader = req.headers?.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
      }
    }
    if (!token) {
      console.warn('[AuthGuard] No authentication token found.');
      throw new UnauthorizedException('Authentication required');
    }

    let decoded: string | jwt.JwtPayload;
    try {
      decoded = jwt.verify(token, process.env.TOKEN_SECRET);
    } catch (err) {
      console.error('[AuthGuard] Token verification failed:', err.message);
      throw new UnauthorizedException('Invalid or expired token');
    }
    req['user'] = decoded;

    const allowsCustomer = this.reflector.getAllAndOverride<boolean>(
      ALLOW_CUSTOMER_KEY,
      targets,
    );
    if (!allowsCustomer && !isAdminToken(decoded)) {
      throw new ForbiddenException(ADMIN_ONLY_MESSAGE);
    }
    return true;
  }
}
