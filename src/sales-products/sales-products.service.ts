import { Injectable, Logger } from '@nestjs/common';
import {
  contactUsEmailInput,
  CreateOrderInput,
  orderEmailInput,
  OrderStatus,
  PaymentQueryDto,
  ProductInput,
} from './dto/create-sales-product.input';
import {
  contactusEmail,
  customHttpException,
  sendEmailHandler,
} from '../utils/helper';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { CCAvenueService } from './ccavenue.service';
import { cleanOrderSource, clip, normalisePhone } from './order-source';
import { cleanDeliveryLocation } from './delivery-location';

@Injectable()
export class SalesProductsService {
  private readonly logger = new Logger(SalesProductsService.name);

  constructor(
    private prisma: PrismaService,
    private ccavenue: CCAvenueService,
  ) { }

  async create(input: CreateOrderInput) {
    try {
      // `source` is not a column: it becomes the order's source columns.
      const { source, ...createSalesProductInput } = input;
      const { totalPrice, products, ...billing_data } =
        createSalesProductInput;

      // Human-friendly sequential order number (CF10001, CF10002, ...): the
      // row is created first with a unique placeholder, then stamped from its
      // autoincrement id, so two simultaneous checkouts can never collide.
      const created = await this.prisma.salesProducts.create({
        data: {
          ...createSalesProductInput,
          orderId: `CF-PENDING-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
          checkout: true,
          currency: 'AED',
          isfreesample: createSalesProductInput.products.some(
            (item) => item.isfreeSample,
          ),
          products: createSalesProductInput.products,
          ...cleanOrderSource(source),
          phoneE164: normalisePhone(createSalesProductInput.phone),
          deliveryLocation: cleanDeliveryLocation(
            createSalesProductInput.deliveryLocation,
          ),
        },
      });
      const orderId = `CF${10000 + created.id}`;
      await this.prisma.salesProducts.update({
        where: { id: created.id },
        data: { orderId },
      });

      const billingCity =
        billing_data.city?.toLowerCase() === 'other'
          ? billing_data.otherCity
          : billing_data.city;

      const requestParams = this.ccavenue.buildRequestParams({
        merchant_id: process.env.CCAVENUE_MERCHANT_ID,
        order_id: orderId,
        currency: 'AED',
        amount: totalPrice.toFixed(2),
        redirect_url: process.env.CCAVENUE_CALLBACK_URL,
        cancel_url: process.env.CCAVENUE_CALLBACK_URL,
        language: 'EN',
        billing_name: `${billing_data.firstName} ${billing_data.lastName}`,
        billing_address: billing_data.address,
        billing_city: billingCity,
        billing_state: billing_data.emirate,
        billing_zip: '00000',
        billing_country: billing_data.country,
        billing_tel: billing_data.phone,
        billing_email: billing_data.email,
        merchant_param1: orderId,
      });

      const encRequest = this.ccavenue.encrypt(requestParams);

      // TEMP DIAGNOSTIC (remove once the CCAvenue "junk merchant_id" issue is
      // resolved): CCAvenue support reported decrypting our request and
      // getting garbage for the first ~16 bytes (merchant_id) while every
      // field after that decrypts perfectly. That pattern means the AES key
      // is correct but something is corrupting exactly the first block
      // between here and CCAvenue's server. Logging the raw values lets us
      // byte-compare against whatever CCAvenue says they actually received.
      this.logger.log(`[ccavenue] order ${orderId} plaintext: ${requestParams}`);
      this.logger.log(
        `[ccavenue] order ${orderId} encRequest: ${encRequest} length: ${encRequest.length}`,
      );

      return {
        paymentKey: {
          encRequest,
          accessCode: process.env.CCAVENUE_ACCESS_CODE,
          actionUrl: process.env.CCAVENUE_BASE_URL,
        },
      };
    } catch (error) {
      console.log(error, 'error');
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async findAll() {
    try {
      let orders = await this.prisma.salesProducts.findMany();
      return orders;
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async updateOrderStatus(orderId: string, orderStatus: OrderStatus) {
    try {
      const order = await this.prisma.salesProducts.findUnique({
        where: { orderId },
      });

      if (!order) {
        customHttpException(`Order with ID ${orderId} not found`);
        return;
      }

      const updatedOrder = await this.prisma.salesProducts.update({
        where: { orderId },
        data: { orderStatus },
      });
      if (
        orderStatus.toLowerCase() === 'shipped' ||
        orderStatus.toLowerCase() === 'delivered'
      ) {
        await sendEmailHandler(
          updatedOrder as orderEmailInput,
          order.email,
          orderStatus,
        );
      }
      return updatedOrder;
    } catch (error) {
      return customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async updateOrderdeliveryDate(orderId: string, deliveryDate: Date) {
    try {
      const order = await this.prisma.salesProducts.findUnique({
        where: { orderId },
      });

      if (!order) {
        customHttpException(`Order with ID ${orderId} not found`);
        return;
      }

      const updatedOrder = await this.prisma.salesProducts.update({
        where: { orderId },
        data: { deliveryDate },
      });

      return updatedOrder;
    } catch (error) {
      return customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async findOne(id: string) {
    try {
      return await this.prisma.salesProducts.findFirst({
        where: { orderId: id },
      });
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async findOrderByMail(email: string) {
    try {
      let users = await this.prisma.salesProducts.findMany({
        where: { email },
      });

      return users;
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async get_all_records() {
    try {
      const [
        totalProducts,
        totalCategories,
        totalSubCategories,
        totalUsers,
        totalAdmins,
        totalAccessories,
        appointments,
        salesProdu,
      ] = await Promise.all([
        this.prisma.products.count(),
        this.prisma.category.count(),
        this.prisma.subCategories.count(),
        this.prisma.user.count(),
        this.prisma.admins.count(),
        this.prisma.acessories.count(),
        this.prisma.appointment.findMany(),
        this.prisma.salesProducts.findMany(),
      ]);

      const reducer_handler = (arr: any[], Boxes?: boolean) => {
        return arr.reduce((totalQuantity: number, currentValue: any) => {
          const productQuantitySum = currentValue.products.reduce(
            (productTotal: number, value: any) => {
              let boxesFlag = Boxes ? 'squareMeter' : 'requiredBoxes';

              return productTotal + value[boxesFlag];
            },
            0,
          );
          return totalQuantity + productQuantitySum;
        }, 0);
      };

      let sucessfulpayment = salesProdu.filter(
        (prod: any) => prod.paymentStatus,
      );
      let totalSales = reducer_handler(sucessfulpayment);

      let abdundant = salesProdu.filter(
        (prod: any) => prod.checkout && !prod.paymentStatus,
      );
      let freeSampleOrders = salesProdu.filter(
        (prod: any) =>
          prod.checkout && !prod.paymentStatus && prod.isfreesample,
      );

      let Total_abandant_order = reducer_handler(abdundant);

      let totalRevenue = sucessfulpayment.reduce(
        (accumulator: any, currentValue: any) => {
          let totalsales = currentValue.products.reduce(
            (accum: number, value: any) => {
              return (accum += value.totalPrice);
            },
            0,
          );

          return Math.ceil(accumulator + totalsales);
        },
        0,
      );

      let InstallationAppointments = appointments.filter(
        (value) => value.AppointsType == 'installations',
      )?.length;
      let MeasureAppointments = appointments.filter(
        (value) => value.AppointsType == 'appointments',
      )?.length;
      return {
        totalSubCategories,
        totalProducts,
        totalCategories,
        totalAdmins,
        totalRevenue,
        totalSoldProducts: totalSales,
        totalUsers,
        totalabundantOrderProd: Total_abandant_order,
        totalAccessories,
        Orders: sucessfulpayment.length,
        abdundantOrders: abdundant.length,
        freeSamples: freeSampleOrders.length,
        InstallationAppointments,
        MeasureAppointments,
      };
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async postpaymentStatus(postpayment: PaymentQueryDto) {
    try {
      const { orderId, amount, gatewayStatus, ...paymentFields } = postpayment;

      let existingOrder = await this.prisma.salesProducts.findFirst({
        where: { orderId },
      });
      if (!existingOrder) {
        customHttpException('Order not found', 'NOT_FOUND');
        return;
      }

      if (existingOrder.paymentStatus) {
        return existingOrder;
      }

      // CCAvenue reported a failed, cancelled or invalid payment. Record it
      // and leave the order unpaid: no paid flag, no stock taken off, no
      // confirmation email. It stays an open checkout (Abandoned orders page),
      // and gatewayStatus tells a failed payment from a customer who never
      // came back. (Callers that send no `success` at all keep the old path.)
      if (postpayment.success === false) {
        return await this.prisma.salesProducts.update({
          where: { orderId },
          data: {
            success: false,
            gatewayStatus: clip(gatewayStatus, 40) || 'Failure',
            transactionId: paymentFields.transactionId,
            integrationId: paymentFields.integrationId,
            pay_methodType: paymentFields.pay_methodType,
            paymethod_sub_type: paymentFields.paymethod_sub_type,
          },
        });
      }

      if (amount !== undefined) {
        const paidAmount = parseFloat(amount);
        if (
          !Number.isNaN(paidAmount) &&
          Math.round(paidAmount) !== Math.round(existingOrder.totalPrice)
        ) {
          console.warn(
            `Payment amount mismatch for order ${orderId}: expected ${existingOrder.totalPrice}, gateway reported ${paidAmount}`,
          );
        }
      }

      const paymentStatus = await this.prisma.salesProducts.update({
        where: { orderId },
        data: {
          ...paymentFields,
          checkout: false,
          paymentStatus: true,
          transactionDate: new Date(),
          ...(gatewayStatus ? { gatewayStatus: clip(gatewayStatus, 40) } : {}),
        },
      });

      const products = JSON.parse(JSON.stringify(existingOrder.products));
      if (
        Array.isArray(products) &&
        products.length > 0 &&
        !products.some((item) => item.isfreeSample)
      ) {
        for (const prod of products) {
          const category = prod.category?.trim()?.toLowerCase();
          const isAccessory =
            category == 'accessories' || category == 'accessory';

          if (isAccessory) {
            // Accessories are stocked in whole pieces
            const pieces = Math.max(
              0,
              Math.round(Number(prod.requiredBoxes) || 0),
            );
            await this.prisma.acessories.update({
              where: { id: prod.id },
              data: { stock: { decrement: pieces } },
            });
            // Stock never goes below zero, even if an order exceeds what's left
            await this.prisma.acessories.updateMany({
              where: { id: prod.id, stock: { lt: 0 } },
              data: { stock: 0 },
            });
            continue;
          }

          // Flooring products are stocked in SQM, so deduct the ordered area
          const sqm = Math.max(0, Number(prod.squareMeter) || 0);
          await this.prisma.products.update({
            where: { id: prod.id },
            data: { stock: { decrement: sqm } },
          });
          // Stock never goes below zero, even if an order exceeds what's left,
          // and is kept at two decimals so float residue can't leave a product
          // showing "in stock" with 0.00 SQM.
          await this.prisma.$executeRaw`UPDATE "Products" SET "stock" = ROUND(GREATEST("stock", 0)::numeric, 2) WHERE "id" = ${Number(prod.id)}`;
        }
      }

      await sendEmailHandler(
        existingOrder as orderEmailInput,
        existingOrder.email,
      );

      return paymentStatus;
    } catch (error) {
      console.log(error, 'error');
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async contactUs(userDetails: contactUsEmailInput) {
    try {
      let message = await contactusEmail(userDetails);

      return {
        message: 'Email sent successfully',
      };
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async freeSample(input: CreateOrderInput) {
    try {
      const { source, ...createSalesProductInput } = input;
      const { totalPrice, shipmentFee, products, ...billing_data } =
        createSalesProductInput;

      // Same CF-sequential order number as the paid checkout flow.
      // A self-collect free sample has nothing to pay, so it is complete the
      // moment it is placed: recorded in the paid-order end state
      // (paymentStatus true, checkout closed), or the dashboards would file
      // it as an abandoned checkout.
      const created = await this.prisma.salesProducts.create({
        data: {
          ...createSalesProductInput,
          orderId: `CF-PENDING-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
          checkout: false,
          paymentStatus: true,
          transactionDate: new Date(),
          currency: 'AED',
          isfreesample: true,
          products: createSalesProductInput.products,
          shipmentFee: shipmentFee,
          ...cleanOrderSource(source),
          phoneE164: normalisePhone(createSalesProductInput.phone),
          deliveryLocation: cleanDeliveryLocation(
            createSalesProductInput.deliveryLocation,
          ),
        },
      });
      const orderId = `CF${10000 + created.id}`;
      const existingOrder = await this.prisma.salesProducts.update({
        where: { id: created.id },
        data: { orderId },
      });

      await sendEmailHandler(
        existingOrder as orderEmailInput,
        existingOrder.email,
      );
      return { paymentKey: orderId };
    } catch (error) {
      console.log(error, 'error');
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  async findAllFreesample() {
    try {
      return await this.prisma.salesProducts.findMany({
        where: { isfreesample: true },
      });
    } catch (error) {
      customHttpException(error.message, 'INTERNAL_SERVER_ERROR');
    }
  }

  // Monthly Orders

  async getMonthlyAppointments() {
    const today = new Date();
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth(); // 0-based

    // Fetch appointments from Jan 1st to end of current month
    const orders = await this.prisma.salesProducts.findMany({
      where: {
        checkoutDate: {
          gte: new Date(currentYear, 0, 1),
          lt: new Date(currentYear, currentMonth + 1, 1),
        },
      },
    });

    // Group appointments by year and month
    const monthlyData = orders.reduce(
      (acc, appointment) => {
        const date = new Date(appointment?.checkoutDate ?? '');
        const year = date.getFullYear();
        const month = date.getMonth();
        const key = `${year}-${month}`;

        if (!acc[key]) {
          acc[key] = {
            year,
            month,
            count: 0,
          };
        }

        acc[key].count += 1;

        return acc;
      },
      {} as Record<string, { year: number; month: number; count: number }>,
    );

    const result = Object.values(monthlyData).map((data: any) => ({
      year: data.year,
      month: data.month + 1,
      count: data.count,
    }));

    // Sort by year/month
    result.sort((a, b) => a.year - b.year || a.month - b.month);

    // Generate a complete array with all months till current one
    const monthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];

    const completeMonthlyData = Array.from(
      { length: currentMonth + 1 },
      (_, i) => ({
        month: `${monthNames[i]} ${currentYear}`,
        Orders: 0,
      }),
    );

    // Fill in the counts
    result.forEach((item) => {
      const index = item.month - 1;
      completeMonthlyData[index] = {
        month: `${monthNames[index]} ${item.year}`,
        Orders: item.count,
      };
    });

    return { completeMonthlyData };
  }

  async getLast7DaysStats() {
    const today = new Date();
    const startDate = new Date();
    startDate.setDate(today.getDate() - 6); // last 7 days including today

    const dateKeys = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(startDate);
      d.setDate(d.getDate() + i);
      return d.toISOString().split('T')[0]; // e.g., "2025-06-23"
    });

    // Fetch appointments
    const appointments = await this.prisma.salesProducts.findMany({
      where: {
        checkoutDate: {
          gte: startDate,
          lte: today,
        },
      },
    });

    const dailyAppointmentsMap = appointments.reduce(
      (acc, appointment) => {
        const key = new Date(appointment?.checkoutDate ?? '')
          .toISOString()
          .split('T')[0];
        if (!acc[key]) acc[key] = 0;
        acc[key] += 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Merge data with day name
    const finalStats = dateKeys.map((dateStr) => {
      const dateObj = new Date(dateStr);
      const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });

      return {
        date: dateStr,
        day: dayName,
        orders: dailyAppointmentsMap[dateStr] || 0,
      };
    });

    return finalStats;
  }
}
