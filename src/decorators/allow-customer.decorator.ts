import { SetMetadata } from '@nestjs/common';

export const ALLOW_CUSTOMER_KEY = 'allowCustomer';

/**
 * Lets a signed-in customer call this operation.
 *
 * Without it, every operation that is not @Public() needs an admin or super
 * admin token: the global AuthGuard refuses customer tokens. An operation that
 * uses this marker must still limit a customer to their own data, because the
 * guard only proves the caller holds some valid token.
 */
export const AllowCustomer = () => SetMetadata(ALLOW_CUSTOMER_KEY, true);
