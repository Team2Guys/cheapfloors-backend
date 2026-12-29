import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { Public } from '../decorators/public.decorator';
import { CCAvenueService } from './ccavenue.service';
import { refusedBillingField } from './ccavenue-billing';
import { SalesProductsService } from './sales-products.service';

@Controller('ccavenue')
export class CCAvenueController {
  constructor(
    private readonly ccavenue: CCAvenueService,
    private readonly salesProductsService: SalesProductsService,
  ) {}

  @Public()
  @Post('callback')
  async callback(@Body('encResp') encResp: string, @Res() res: Response) {
    const clientBaseUrl = process.env.CLIENT_URL_3 || 'https://cheapfloors.ae';

    if (!encResp) {
      return res.redirect(302, `${clientBaseUrl}/thank-you?success=false`);
    }

    let params: Record<string, string>;
    try {
      const decrypted = this.ccavenue.decrypt(encResp);
      params = this.ccavenue.parseResponseParams(decrypted);
    } catch (error) {
      console.log(error, 'ccavenue decrypt error');
      return res.redirect(302, `${clientBaseUrl}/thank-you?success=false`);
    }

    const success = params.order_status === 'Success';

    // CCAvenue's own reason, or an "Invalid" order cannot be explained later.
    if (!success) {
      console.warn(
        `[ccavenue] order ${params.order_id} ${params.order_status}: status_message=${params.status_message} failure_message=${params.failure_message} status_code=${params.status_code}`,
      );
    }

    if (params.order_id) {
      try {
        await this.salesProductsService.postpaymentStatus({
          orderId: params.order_id,
          success,
          integrationId: params.bank_ref_no,
          transactionId: params.tracking_id,
          pay_methodType: params.payment_mode,
          paymethod_sub_type: params.card_name,
          amount: params.amount,
          gatewayStatus: params.order_status,
        });
      } catch (error) {
        console.log(error, 'ccavenue postpaymentStatus error');
      }
    }

    const redirectParams = new URLSearchParams({
      success: String(success),
      order: params.order_id || '',
    });
    // Why it did not go through, so the storefront can tell the customer.
    if (!success && params.order_status) {
      redirectParams.set('status', params.order_status);
      const field = refusedBillingField(
        params.status_message,
        params.failure_message,
      );
      if (field) redirectParams.set('field', field);
    }

    return res.redirect(
      302,
      `${clientBaseUrl}/thank-you?${redirectParams.toString()}`,
    );
  }
}
