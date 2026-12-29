import {
  ForbiddenException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Resolver, Query, Mutation, Args, Context } from '@nestjs/graphql';
import { SalesProductsService } from './sales-products.service';
import {
  ALL_RECORDS,
  contactUsEmail,
  Last7DaysStat,
  monthlyChart,
  paymentStatus,
  SalesProduct,
  UpdateSalesProductStatus,
} from './entities/sales-product.entity';
import {
  contactUsEmailInput,
  CreateOrderInput,
  OrderStatus,
  PaymentQueryDto,
} from './dto/create-sales-product.input';
import { Public } from '../decorators/public.decorator';
import { AllowCustomer } from '../decorators/allow-customer.decorator';
import { AdminGuard } from '../gaurds/admin.guard';
import { AuthenticatedRequest } from '../type/express';
import { hideOrderSource, RequestLike, requestIsAdmin } from './order-source';

// Checkout and the thank-you page call createSalesProduct, freeSample,
// postpaymentStatus, Order and Contact_email without a login, so those stay
// @Public(). Everything else here returns or changes customer orders: the
// dashboard-only operations need an admin token (AdminGuard), and usersOrders
// needs the customer's own token.
@Resolver(() => SalesProduct)
export class SalesProductsResolver {
  constructor(private readonly salesProductsService: SalesProductsService) {}

  @Public()
  @Mutation(() => SalesProduct)
  createSalesProduct(
    @Args('createSalesProductInput') createSalesProductInput: CreateOrderInput,
  ) {
    return this.salesProductsService.create(createSalesProductInput);
  }

  @Public()
  @Mutation(() => SalesProduct, { nullable: true })
  freeSample(@Args('createFreesample') createFreesample: CreateOrderInput) {
    return this.salesProductsService.freeSample(createFreesample);
  }

  // NOTE: this is intentionally read-only. It must never let a client mark an
  // order as paid — that can only happen via the CCAvenue callback controller,
  // which is the only party able to produce a validly-encrypted response.
  // This mutation just re-reads whatever state that callback already wrote,
  // so the thank-you page can render it.
  @Public()
  @Mutation(() => paymentStatus, { nullable: true })
  async postpaymentStatus(
    @Args('postpaymentStatus') updatepaymentstatusInput: PaymentQueryDto,
  ) {
    // The thank-you page: never the order's source fields (admin only).
    return hideOrderSource(
      await this.salesProductsService.findOne(
        updatepaymentstatusInput.orderId ?? '',
      ),
    );
  }

  @UseGuards(AdminGuard)
  @Query(() => [paymentStatus], { name: 'AllOrders' })
  async findAll(@Context('req') req?: RequestLike) {
    const orders = await this.salesProductsService.findAll();
    return requestIsAdmin(req)
      ? orders
      : (orders ?? []).map((order) => hideOrderSource(order));
  }

  @UseGuards(AdminGuard)
  @Mutation(() => UpdateSalesProductStatus, { nullable: true })
  async updateOrderStatus(
    @Args('orderId', { type: () => String }) orderId: string,
    @Args('status', { type: () => OrderStatus }) status: OrderStatus,
  ) {
    return this.salesProductsService.updateOrderStatus(orderId, status);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => UpdateSalesProductStatus, { nullable: true })
  async updateOrderDeliveryDate(
    @Args('orderId', { type: () => String }) orderId: string,
    @Args('deliveryDate', { type: () => Date }) deliveryDate: Date,
  ) {
    return this.salesProductsService.updateOrderdeliveryDate(orderId, deliveryDate);
  }

  @UseGuards(AdminGuard)
  @Query(() => [paymentStatus], { name: 'AllOrdersFree' })
  async findAllFreesample(@Context('req') req?: RequestLike) {
    const orders = await this.salesProductsService.findAllFreesample();
    return requestIsAdmin(req)
      ? orders
      : (orders ?? []).map((order) => hideOrderSource(order));
  }

  // Public for the thank-you and track-order pages, so the source fields
  // (gclid, touch path, landing page...) are only filled in for an admin.
  @Public()
  @Query(() => paymentStatus, { name: 'Order' })
  async findOne(
    @Args('orderId', { type: () => String }) orderId: string,
    @Context('req') req?: RequestLike,
  ) {
    const order = await this.salesProductsService.findOne(orderId);
    return requestIsAdmin(req) ? order : hideOrderSource(order);
  }

  // Not @Public(): the global AuthGuard requires a valid token, and
  // @AllowCustomer() lets a customer's token through. The orders returned are
  // always those of the token's own email. The email argument is kept so
  // existing callers still validate; one that names another address is refused
  // rather than silently answered with the caller's orders.
  @AllowCustomer()
  @Query(() => [paymentStatus], { name: 'usersOrders' })
  async OrdersMyMail(
    @Context('req') req: AuthenticatedRequest,
    @Args('email', { type: () => String, nullable: true }) email?: string,
  ) {
    const ownEmail = req.user?.email?.trim();
    if (!ownEmail) {
      throw new UnauthorizedException('Sign in to see your orders');
    }
    if (email && email.trim().toLowerCase() !== ownEmail.toLowerCase()) {
      throw new ForbiddenException('You can only view your own orders');
    }
    const orders = await this.salesProductsService.findOrderByMail(ownEmail);
    return (orders ?? []).map((order) => hideOrderSource(order));
  }

  @UseGuards(AdminGuard)
  @Query(() => ALL_RECORDS, { name: 'GET_ALL_RECORDS' })
  get_all_records() {
    return this.salesProductsService.get_all_records();
  }

  @Public()
  @Mutation(() => contactUsEmail)
  Contact_email(@Args('contactUsEmail') contactUsEmail: contactUsEmailInput) {
    return this.salesProductsService.contactUs(contactUsEmail);
  }

  @UseGuards(AdminGuard)
  @Query(() => monthlyChart, { name: 'MONTHLYCHARTS' })
  getMonthlyAppointments() {
    return this.salesProductsService.getMonthlyAppointments();
  }

  @UseGuards(AdminGuard)
  @Query(() => [Last7DaysStat], { name: 'WEEKLYCHARTS' })
  getLast7DaysStats() {
    return this.salesProductsService.getLast7DaysStats();
  }
}
