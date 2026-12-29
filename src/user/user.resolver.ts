import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Resolver, Query, Mutation, Args, Int, Context } from '@nestjs/graphql';
import { UserService } from './user.service';
import { User } from './entities/user.entity';
import { CreateUserInput, UserLogin } from './dto/create-user.input';
import { UpdateUserInput } from './dto/update-user.input';
import { Public } from '../decorators/public.decorator';
import { AllowCustomer } from '../decorators/allow-customer.decorator';
import { isAdminToken } from '../gaurds/admin.guard';
import { AuthenticatedRequest } from '../type/express';

/**
 * Email of the customer the request's token belongs to.
 *
 * find_one and updateUser act on the caller's own User row only. An email
 * argument that names someone else is refused, not quietly swapped for the
 * caller's. Admin tokens are refused too: their id and email belong to the
 * Admins table, not to a customer account.
 */
const ownCustomerEmail = (
  req: AuthenticatedRequest,
  claimedEmail?: string | null,
): string => {
  const user = req.user as { email?: unknown } | undefined;
  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  if (!email) {
    throw new UnauthorizedException('Sign in first');
  }
  if (isAdminToken(user)) {
    throw new ForbiddenException('Sign in with a customer account');
  }
  if (
    claimedEmail &&
    claimedEmail.trim().toLowerCase() !== email.toLowerCase()
  ) {
    throw new ForbiddenException('You can only access your own account');
  }
  return email;
};

// createUser and userLogin are @Public(): signing up and logging in need no
// token. find_one and updateUser are @AllowCustomer() and limited to the
// caller's own record. All_user and remove_user have no marker, so the global
// AuthGuard keeps them admin-only.
@Resolver(() => User)
export class UserResolver {
  constructor(private readonly userService: UserService) {}

  @Public()
  @Mutation(() => User)
  createUser(@Args('createUser') createUserInput: CreateUserInput) {
    return this.userService.create(createUserInput);
  }

  @Public()
  @Mutation(() => User)
  userLogin(@Args('userLogin') userLogin: UserLogin) {
    return this.userService.userLogin(userLogin);
  }

  @Query(() => [User], { name: 'All_user' })
  findAll() {
    return this.userService.findAll();
  }

  // The email argument stays required so the frontend's FIND_ONE_USER
  // document still validates; it must be the caller's own.
  @AllowCustomer()
  @Query(() => User, { name: 'find_one' })
  findOne(
    @Context('req') req: AuthenticatedRequest,
    @Args('email', { type: () => String }) email: string,
  ) {
    return this.userService.findOne(ownCustomerEmail(req, email));
  }

  @AllowCustomer()
  @Mutation(() => User)
  updateUser(
    @Context('req') req: AuthenticatedRequest,
    @Args('updateUser') updateUserInput: UpdateUserInput,
  ) {
    const email = ownCustomerEmail(req, updateUserInput.email);
    return this.userService.update(email, updateUserInput);
  }

  @Mutation(() => User, { name: 'remove_user' })
  removeUser(@Args('id', { type: () => Int }) id: number) {
    return this.userService.remove(id);
  }
}
