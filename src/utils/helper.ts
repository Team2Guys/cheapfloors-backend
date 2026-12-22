import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreateAppointmentInput } from '../appointments/dto/create-appointment.input';
import { CreateRequestCallbackInput } from '../request_callbacks/dto/create-request-callback.input';
import { CreateB2bQuoteInput } from '../b2b_quotes/dto/create-b2b-quote.input';
import { transporter, teamRecipients, invoiceRecipients } from './mailer';
import { InvoiceOrder, invoiceNumber, renderInvoicePdf } from './invoice';
import {
  contactUsEmailInput,
  orderEmailInput,
} from '../sales-products/dto/create-sales-product.input';
import {
  OrderSourceForEmail,
  orderSourceBannerHtml,
} from '../sales-products/order-source';
import { cleanDeliveryLocation } from '../sales-products/delivery-location';

export const customHttpException = (error: any, status?: string) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P2002': // Unique constraint violation
        throw new HttpException(
          'A record with this value already exists.',
          HttpStatus.BAD_REQUEST,
        );
      case 'P2025': // Record not found
        throw new HttpException(
          'The requested record does not exist.',
          HttpStatus.NOT_FOUND,
        );
      default:
        throw new HttpException(
          'A database error occurred.',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
    }
  }
  throw new HttpException(
    error || 'An unexpected error occurred.',
    status ? HttpStatus[status] : HttpStatus.INTERNAL_SERVER_ERROR,
  );
};

export const sendAppointmentEmail = async (
  appointmentData: CreateAppointmentInput,
) => {
  const {
    firstname,
    email,
    phoneNumber,
    whatsappNumber,
    area,
    selectRooms,
    preferredDate,
    preferredTime,
    findUs,
    comment,
    contactMethod,
    AppointsType,
  } = appointmentData;

  const htmlTemplate = ` <!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          body {
            font-family: Arial, sans-serif;
            line-height: 1.6;
            color: #333;
          }
          .container {
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            border: 1px solid #eee;
            border-radius: 5px;
            background-color: #f9f9f9;
          }
          .header {
            background-color: #feb907;
            color: white;
            padding: 15px;
            text-align: center;
            border-radius: 5px 5px 0 0;
          }
          .content {
            padding: 20px;
            background-color: white;
          }
          .field {
            margin: 15px 0;
          }
          .label {
            font-weight: bold;
            
          }
          .footer {
            text-align: center;
            color: #777;
            font-size: 12px;
            padding: 10px;
            border-top: 1px solid #eee;
          }
          .highlight {
            background-color: #f0f8ff;
            padding: 10px;
            border-radius: 4px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h2>Appointment Confirmation</h2>
          </div>
          <div class="content">
            <p>Dear ${firstname},</p>
            <p>Thank you for scheduling an appointment with us! Here are the details:</p>

            <div class="field">
              <span class="label">Appointment Type:</span> 
              ${AppointsType ? AppointsType.toUpperCase() : 'Not specified'}
            </div>

            <div class="field">
              <span class="label">Email:</span> ${email}
            </div>

            <div class="field">
              <span class="label">Phone Number:</span> ${phoneNumber}
            </div>

            ${whatsappNumber
      ? `
              <div class="field">
                <span class="label">WhatsApp Number:</span> ${whatsappNumber}
              </div>
            `
      : ''
    }

            ${area
      ? `
              <div class="field">
                <span class="label">Area:</span> ${area}
              </div>
            `
      : ''
    }

            ${selectRooms
      ? `
              <div class="field">
                <span class="label">Approximate Area :</span> ${selectRooms}
              </div>
            `
      : ''
    }

            <div class="field highlight">
              <span class="label">Preferred Date:</span> 
              ${preferredDate ? new Date(preferredDate).toLocaleDateString() : 'Not specified'}
            </div>

            <div class="field highlight">
              <span class="label">Preferred Time:</span> 
              ${preferredTime || 'Not specified'}
            </div>

            ${findUs
      ? `
              <div class="field">
                <span class="label">How You Found Us:</span> ${findUs}
              </div>
            `
      : ''
    }

            ${comment
      ? `
              <div class="field">
                <span class="label">Comments:</span>
                <p>${comment}</p>
              </div>
            `
      : ''
    }

            ${contactMethod
      ? `
              <div class="field">
                <span class="label">Preferred Contact Method:</span>
                ${[
        contactMethod.whatsapp && 'WhatsApp',
        contactMethod.telephone && 'Call',
        contactMethod.email && 'Email',
      ]
        .filter(Boolean)
        .join(', ')}
              </div>
                `
      : ''
    }

<div class='text-center'>Measurement appointment will be charged at <strong>AED 150</strong> for Dubai and other emirates <strong>AED 250</strong>, which is fully <strong>REFUNDABLE</strong> if you place an order with us.</div>

<p>We will contact you soon to confirm your appointment. If you need to make any changes, please reply to this email or call us at <a href="tel:+971505974385" target="_blank" >+971 50 597 4385</a>.</p>
          
            </div>
          <div class="footer">
            <p>&copy; ${new Date().getFullYear()} Cheapfloors. All rights reserved.</p>
            <p>This is an automated message. Please do not reply directly to this email unless instructed.</p>
          </div>
        </div>
      </body>
    </html>
  `;
  console.log(AppointsType, 'AppointsType');
  try {
    await transporter.sendMail({
      from: `${AppointsType == 'appointments' ? 'Measurement Appointment' : 'Installation Appointments'} ${process.env.EMAIL_USER}`,
      to: `${email}`,
      subject: `Appointment Request Confirmation - ${AppointsType || 'General'}`,
      html: htmlTemplate,
    });
    await transporter.sendMail({
      from: `${AppointsType == 'appointments' ? 'Measurement Appointment' : 'Installation Appointments'} ${process.env.EMAIL_USER}`,
      to: teamRecipients(),
      subject: `Appointment Request Confirmation - ${AppointsType || 'General'}`,
      html: htmlTemplate,
    });
  } catch (error) {
    console.error('Error sending appointment email:', error);
    throw new Error('Failed to send appointment confirmation email');
  }
};

export const sendRequestCallbackEmail = async (
  data: CreateRequestCallbackInput,
) => {
  const { name, email, phone, whatsapp } = data;

  const row = (label: string, value: string) =>
    value
      ? `<tr>
          <td style="padding:12px 6px; border-bottom:1px solid #e6e6e6; font-size:11px; letter-spacing:0.8px; text-transform:uppercase; color:#9a9a9a; font-weight:bold; font-family:Arial, sans-serif;">${label}</td>
          <td style="padding:12px 6px; border-bottom:1px solid #e6e6e6; font-size:16px; color:#2b2b2b; font-family:Arial, sans-serif;">${value}</td>
        </tr>`
      : '';

  const htmlTemplate = `<!DOCTYPE html>
  <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin:0; padding:0; background-color:#ffffff; font-family:Arial, sans-serif;">
      <div style="max-width:520px; margin:24px auto; background:#f4f4f4; border-radius:10px; overflow:hidden; box-shadow:0 1px 6px rgba(0,0,0,0.08);">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#feb907;">
          <tr>
            <td style="padding:15px 22px; font-size:13px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#3d2f00; font-family:Arial, sans-serif;">Callback Request</td>
          </tr>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse; background:#f4f4f4;">
          <tr><td style="padding:10px 18px 18px;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              ${row('Name', name)}
              ${row('Email', email)}
              ${row('Phone', phone)}
              ${row('WhatsApp', whatsapp || '')}
            </table>
          </td></tr>
        </table>
      </div>
    </body>
  </html>`;

  try {
    // Internal notification to the team.
    await transporter.sendMail({
      from: `Callback Request @CF ${process.env.EMAIL_USER}`,
      to: teamRecipients(),
      subject: `New Callback Request from ${name}`,
      html: htmlTemplate,
    });

    // Acknowledgement to the customer.
    await transporter.sendMail({
      from: `Cheapfloors ${process.env.EMAIL_USER}`,
      to: `${email}`,
      subject: 'We received your callback request',
      html: htmlTemplate,
    });
  } catch (error) {
    console.error('Error sending callback request email:', error);
    throw new Error('Failed to send callback request email');
  }
};

export const sendB2BQuoteEmail = async (quoteData: CreateB2bQuoteInput) => {
  const {
    fullName,
    phone,
    email,
    companyName,
    role,
    quantity,
    productRequired,
    projectStatus,
    budgetRange,
    additionalInfo,
    tradeLicense,
    trnNumber,
  } = quoteData;

  // Normalise the multi-select product field into a readable string.
  const productPreference =
    Array.isArray(productRequired) && productRequired.length
      ? productRequired
        .map((p: any) =>
          typeof p === 'string' ? p : p?.label || p?.name || p?.value || '',
        )
        .filter(Boolean)
        .join(', ')
      : '';

  // Trade license is an uploaded asset (Cloudinary-style Json). Link to it when available.
  const licenseUrl =
    tradeLicense &&
    (tradeLicense.secure_url ||
      tradeLicense.url ||
      (Array.isArray(tradeLicense) && tradeLicense[0]?.secure_url) ||
      (Array.isArray(tradeLicense) && tradeLicense[0]?.url));

  // Icons are hosted as PNGs on Cloudinary so they render in every mail client
  // (Gmail, Outlook, etc. strip inline SVG, which is why they didn't show before).
  const ICON_BASE =
    'https://res.cloudinary.com/dmmeqgdhv/image/upload/w_88,h_88,c_fit/b2b-quote-icons';
  const icon = (name: string, alt: string) =>
    `<img src="${ICON_BASE}/${name}.png" width="22" height="22" alt="${alt}" style="display:block; border:0; outline:none;" />`;
  const icons = {
    user: icon('user', 'Full name'),
    email: icon('email', 'Email'),
    phone: icon('phone', 'Phone'),
    role: icon('role', 'Role'),
    company: icon('company', 'Company'),
    product: icon('product', 'Product'),
    quantity: icon('quantity', 'Quantity'),
    budget: icon('budget', 'Budget'),
    requirements: icon('requirements', 'Requirements'),
    doc: icon('doc', 'Document'),
  };

  // A single icon + label + value block (used full-width and inside 2-column rows).
  const block = (
    icon: string,
    label: string,
    value: string,
    valueStyle = '',
  ) => `
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;">
      <tr>
        <td width="34" valign="top" style="padding-top:1px;">${icon}</td>
        <td valign="top" style="padding-left:4px;">
          <div style="font-size:11px; letter-spacing:0.8px; text-transform:uppercase; color:#9a9a9a; font-weight:bold; margin-bottom:6px; font-family:Arial, sans-serif;">${label}</div>
          <div style="font-size:16px; color:#2b2b2b; font-family:Arial, sans-serif; line-height:1.4; ${valueStyle}">${value}</div>
        </td>
      </tr>
    </table>`;

  const fullRow = (
    icon: string,
    label: string,
    value: string,
    valueStyle = '',
  ) =>
    value
      ? `<tr><td colspan="2" style="padding:16px 6px; border-bottom:1px solid #e6e6e6;">${block(icon, label, value, valueStyle)}</td></tr>`
      : '';

  const twoColRow = (left: string, right: string) => `
    <tr>
      <td width="50%" valign="top" style="padding:16px 14px 16px 6px; border-bottom:1px solid #e6e6e6;">${left}</td>
      <td width="50%" valign="top" style="padding:16px 6px 16px 14px; border-bottom:1px solid #e6e6e6;">${right}</td>
    </tr>`;

  const licenseValue = licenseUrl
    ? `<a href="${licenseUrl}" target="_blank" style="color:#2b2b2b; text-decoration:underline;">Uploaded</a>`
    : 'Uploaded';

  const htmlTemplate = `<!DOCTYPE html>
  <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin:0; padding:0; background-color:#ffffff; font-family:Arial, sans-serif;">
      <div style="max-width:520px; margin:24px auto; background:#f4f4f4; border-radius:10px; overflow:hidden; box-shadow:0 1px 6px rgba(0,0,0,0.08);">

        <!-- Header bar -->
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#feb907;">
          <tr>
            <td style="padding:15px 22px; font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#3d2f00; font-family:Arial, sans-serif;">Inquiry Summary</td>
            <td align="right" style="padding:15px 22px; font-size:12px; font-weight:bold; letter-spacing:0.5px; color:#3d2f00; font-family:Arial, sans-serif;">REF: #EF-${new Date().getFullYear()}-B2B</td>
          </tr>
        </table>

        <!-- Details -->
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse; padding:0; background:#f4f4f4;">
          <tr><td style="padding:6px 16px 0;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              ${fullRow(icons.user, 'Full Name', fullName)}
              ${fullRow(icons.email, 'Email Address', email)}
              ${fullRow(icons.phone, 'Phone / WhatsApp', phone)}
              ${fullRow(icons.role, 'Your Role', role || '')}
              ${fullRow(icons.company, 'Company Name', companyName)}
              ${fullRow(icons.product, 'Product Preference', productPreference)}
              ${twoColRow(
    block(icons.quantity, 'Quantity', quantity),
    block(icons.budget, 'Budget', budgetRange || '—'),
  )}
              ${fullRow(
    icons.requirements,
    'Requirements',
    additionalInfo ? `"${additionalInfo}"` : '',
    'font-style:italic; color:#555555;',
  )}
              ${twoColRow(
    block(icons.doc, 'Trade License', licenseValue),
    block(icons.doc, 'TRN Number', trnNumber),
  )}
            </table>
          </td></tr>
        </table>

        <div style="height:14px; background:#f4f4f4;"></div>
      </div>
    </body>
  </html>`;

  try {
    // Internal notification to the B2B / sales team.
    await transporter.sendMail({
      from: `B2B Quote Request @CF ${process.env.EMAIL_USER}`,
      to: teamRecipients(),
      subject: `New B2B Flooring Quote Request from ${companyName}`,
      html: htmlTemplate,
    });

    // Acknowledgement to the customer.
    await transporter.sendMail({
      from: `Cheapfloors B2B ${process.env.EMAIL_USER}`,
      to: `${email}`,
      subject: 'We received your flooring quote request',
      html: htmlTemplate,
    });
  } catch (error) {
    console.error('Error sending B2B quote email:', error);
    throw new Error('Failed to send B2B quote request email');
  }
};

export const contactusEmail = async (data: contactUsEmailInput) => {
  const { firstName, LastName, email, phoneNumber, message } = data;

  const htmlTemplate = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          .container {
            font-family: Arial, sans-serif;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            border: 1px solid #eee;
            border-radius: 5px;
          }
          .header {
            background-color: #feb907;
            padding: 10px;
            text-align: center;
            border-radius: 5px 5px 0 0;
          }
          .content {
            padding: 20px;
          }
          .field {
            margin: 10px 0;
          }
          .label {
            font-weight: bold;
            color: #333;
          }
          .footer {
            text-align: center;
            color: #777;
            font-size: 12px;
            padding: 10px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h2>New Contact Us Submission</h2>
          </div>
          <div class="content">
            <div class="field">
              <span class="label">First Name:</span> ${firstName}
            </div>
            <div class="field">
              <span class="label">Last Name:</span> ${LastName}
            </div>
            <div class="field">
              <span class="label">Email:</span> ${email}
            </div>
            <div class="field">
              <span class="label">Phone Number:</span> ${phoneNumber}
            </div>
            <div class="field">
              <span class="label">Message:</span>
              <p>${message}</p>
            </div>
          </div>
          <div class="footer">
            This message was sent from your website's contact form
          </div>
        </div>
      </body>
    </html>
  `;

  // Internal notification to the team.
  await transporter.sendMail({
    from: process.env.EMAIL_USER,
    to: [process.env.CONTACT_US_EMAIL, process.env.ORDER_MAIL3]
      .filter(Boolean)
      .join(','),
    subject: `New Contact Form Submission from ${firstName} ${LastName}`,
    html: htmlTemplate,
  });

  // Acknowledgement to the person who submitted the form. Non-fatal: the
  // submission already reached the team, so a bad customer address must not
  // turn the whole request into an error.
  const ackTemplate = `
    <!DOCTYPE html>
    <html>
      <body style="font-family: Arial, sans-serif; margin:0; padding:0;">
        <div style="max-width:600px; margin:0 auto; padding:20px; border:1px solid #eee; border-radius:5px;">
          <div style="background-color:#feb907; padding:10px; text-align:center; border-radius:5px 5px 0 0;">
            <h2 style="margin:0;">We received your message</h2>
          </div>
          <div style="padding:20px;">
            <p>Dear ${firstName} ${LastName},</p>
            <p>Thank you for contacting Cheap Floors. Our team has received your
            message and will get back to you as soon as possible.</p>
            <p style="margin-bottom:4px;"><b>Your message:</b></p>
            <p style="background:#f7f7f7; padding:12px; border-radius:4px;">${message}</p>
            <p>If anything is urgent, you can also reach us at
            <a href="tel:+971505974385">+971 50 597 4385</a> or
            <a href="mailto:cs@cheapfloors.ae">cs@cheapfloors.ae</a>.</p>
            <p>Best regards,<br/>Cheap Floors Team</p>
          </div>
          <div style="text-align:center; color:#777; font-size:12px; padding:10px;">
            cheapfloors.ae
          </div>
        </div>
      </body>
    </html>
  `;

  try {
    await transporter.sendMail({
      from: `Cheap Floors ${process.env.EMAIL_USER}`,
      to: `${email}`,
      subject: 'We received your message - Cheap Floors',
      html: ackTemplate,
    });
  } catch (error) {
    console.error('Contact form acknowledgement email failed:', error);
  }
};

function formatedDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export const sendEmailHandler = async (
  orderDetails: orderEmailInput,
  CustomerEmail?: string,
  orderStatus?: string,
) => {
  const {
    products,
    firstName,
    lastName,
    orderId,
    email,
    phone,
    address,
    emirate,
    totalPrice,
    shipmentFee,
  } = orderDetails;

  // Delivery pin shared at checkout: checked again here, so only a Google
  // Maps link can ever be put into the email.
  const locationPin = cleanDeliveryLocation(orderDetails.deliveryLocation);
  const locationPinRows = locationPin
    ? `
                         <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Location pin:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font"><a href="${locationPin.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a></td>
                         </tr>`
    : '';

  // The team's copy also shows the pin in its own block above Purchase
  // Details, with the address beside it, so whoever arranges the delivery
  // does not have to scroll to the address table to find it.
  const pinHref = locationPin
    ? locationPin
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    : '';
  const teamLocationPinHtml = locationPin
    ? `<div style="margin: 18px 0 14px; padding: 12px 14px; background: #fdf8f3; border-left: 4px solid #feb907; text-align: left; font-family: Arial, sans-serif;">
<p style="margin: 0 0 4px; font-size: 11px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; color: #777;">Delivery location pin</p>
<p style="margin: 2px 0 0; font-size: 13px; line-height: 1.5; font-weight: normal; color: #111; word-break: break-word;"><a href="${pinHref}" target="_blank" rel="noopener noreferrer" style="color: #1a56db; font-weight: bold;">Open in Google Maps</a></p>
<p style="margin: 2px 0 0; font-size: 12px; line-height: 1.5; font-weight: normal; color: #555; word-break: break-all;">${pinHref}</p>
</div>`
    : '';

  const formattedDate = new Date()
    .toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    })
    .toUpperCase();

  function formatedDate(date: Date): string {
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }
  const orderDate = new Date(
    orderDetails?.transactionDate ||
    (orderDetails as any)?.checkoutDate ||
    Date.now(),
  );

  const subTotal = totalPrice && shipmentFee ? totalPrice - shipmentFee : totalPrice || 0;

  function trackingOrder(
    shippingMethod: 'Standard Shipping' | 'Express Shipping' | 'Self Collect',
    orderTime: Date,
  ): string {
    const orderHour = orderTime.getHours();
    const currentDate = new Date(orderTime);

    if (shippingMethod === 'Express Shipping') {
      // Deliver next day if before 1 PM, otherwise 2 days later
      currentDate.setDate(currentDate.getDate() + (orderHour < 13 ? 1 : 2));
      return formatedDate(currentDate);
    } else if (shippingMethod === 'Standard Shipping') {
      // Add about 3 business days, skipping weekends
      let addedDays = 0;
      while (addedDays < 3) {
        currentDate.setDate(currentDate.getDate() + 1);
        const day = currentDate.getDay();
        if (day !== 0 && day !== 6) addedDays++;
      }
      return formatedDate(currentDate);
    } else {
      // Self Collect → ready in 2 days
      currentDate.setDate(currentDate.getDate() + 2);
      return formatedDate(currentDate);
    }
  }

  const emailTemplate = `<!DOCTYPE html>
<html lang="en">

<head>
 <meta charset="UTF-8">
 <meta name="viewport" content="width=device-width, initial-scale=1.0">
 <title>${orderStatus === 'delivered' || orderStatus === 'shipped' ? (orderStatus === 'shipped' ? 'Your Cheapfloors Order Is On Its Way!' : 'Your Cheapfloors Order Has Arrived!') : orderDetails.isfreesample ? 'Free Sample Order Confirmation' : 'Order Confirmation'}</title>
 <style>
    body {
       font-family: Arial, sans-serif;
       margin: 0;
       padding: 0;
       background-color: #f4f4f4;
    }

    .container {
       max-width: 600px;
       margin: 20px auto;
       background-color: #fff;
       box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
       border-top: 5px solid #feb907;
       border-bottom: 5px solid #feb907;
    }

    .main-container {
       padding: 20px;
       background-color:rgb(255, 255, 255) !important;
    }

    .header {
       text-align: center;
       padding: 20px 0;
    }

    .header img {
       max-width: 250px;
    }

    .status {
       display: flex;
       justify-content: center;
       align-items: center;
       margin: 20px 0;
    }

    .status div {
       padding: 10px 20px;
       border-radius: 20px;
       margin: 0 5px;
       display: flex;
       align-items: center;
       justify-content: center;
       width: 120px;
       font-weight: bold;
    }

    .confirmed {
       background-color: #feb907;
       color: #fff;
    }

    .shipping,
    .received {
       background-color: #ddd;
       color: #333;
    }

    .order-button {
       display: block;
       width: 200px;
       text-align: center;
       background-color: #feb907;
       color: white !important;
       padding: 10px;
       margin: 20px auto;
       text-decoration: none;
       border-radius: 1px;
    }

    .table-font{
       font-size: 13px;
       color: black;
    }
      
    .order-para{
      color: black;
    }
    
    .purchase-details {
       background-color: #FFF9F5;
       padding: 15px;
       margin-top: 20px;
    }

    .purchase-table {
       width: 100%;
       border-collapse: collapse;
       text-align: center;
    }

    .purchase-table th,
    .purchase-table td {
       padding: 10px;
       text-align: left;
       border-bottom: 1px solid #ddd;
    }

    .footer {
       background-color: #feb907;
       color: white;
       text-align: center;
       padding: 15px 0;
       margin-top: 20px;
    }

    .social-icons {
       text-align: center;
       margin-top: 10px;
    }

    .social-icons a {
       margin: 0 10px;
       text-decoration: none;
       font-size: 18px;
       color: #333;
    }

    .features {
       background-color: #feb907;
       color: white;
       padding: 20px;
       display: flex;
       justify-content: space-around;
    }

    .feature {
       text-align: center;
    }

    .feature img {
       width: 40px;
       height: 40px;
    }

    .social-icons {
       padding: 15px;
    }

    .social-icons a {
       margin: 0 10px;
       text-decoration: none;
       font-size: 20px;
       color: black;
    }

    .features {
       background-color: #feb907;
       color: white;
       width: 100%;
       align-items: center;
       padding: 30px;
    }

    .feature {
       text-align: center;
    }

    .feature img {
       width: 30px;
       height: auto;
    }

    .categories {
       margin-top: 5px;
       padding: 15px 0px;
       border-top: 2px solid #ccc;
       border-bottom: 2px solid #ccc;
       text-align: center;
    }

    .categories a {
       font-size: 14px;
       font-weight: 100;
       text-decoration: none;
       color: #000000;
       padding: 10px 15px;
       display: inline-block;
    }

    .social-icons {
       padding: 15px;
    }

    .social-icons a {
       margin: 0 10px;
       text-decoration: none;
       font-size: 20px;
       color: black;
    }

    .progress-container {
       margin-top: 50px;
       margin-bottom: 50px;
       width: 100%;
       max-width: 450px;
       margin: 0 auto;
    }

    .step {
       display: flex;
       flex-direction: column;
       align-items: center;
       position: relative;
    }

    .step:not(:last-child)::after {
       content: "";
       position: absolute;
       width: 80px;
       height: 2px;
       background-color: black;
       top: 25px;
       left: 100%;
       transform: translateX(-40%);
    }

    .icon {
       width: 50px;
       height: 50px;
       border-radius: 50%;
       display: flex;
       align-items: center;
       justify-content: center;
       background-color: white;
       border: 2px solid black;
       font-size: 24px;
    }

    .completed .icon {
       background-color: #feb907;
       color: white;
       border: none;
    }

    .step p {
       margin-top: 8px;
       font-size: 14px;
       font-weight: bold;
    }

@media (max-width: 450px) {
       .main-container{
          padding: 20px 5px;
       }
       .purchase-details{
          padding: 15px 5px;
       }
       .table-font.user-info{
          padding: 0px !important;
       }
       .user-info-wrapper{
          padding-right: 5px !important;
       }
       .total-wrapper{
          padding-right: 5px !important;
          padding-left: 5px !important;
       }
    }
    @media (max-width: 400px) {
       .table-font{
          font-size: 11px;
       }
       .purchase-details{
          padding: 15px 5px;
       }
    }
    @media (max-width: 350px) {
       .main-container{
          padding: 20px 5px;
       }
       .purchase-details{
          padding: 15px 5px;
       }
       .table-font{
          font-size: 10px;
       }
       .product-title-wrapper{
          width: 170px !important;
       }
       .product-title-wrapper .table-font {
          margin-left: 0px !important;
       }
       .purchase-details h3 {
          font-size: 16px !important;
       }
       .order-para {
          font-size: 14px !important;
       }
        .product-title-wrapper .product-img {
          width: 60px !important;
          height: 60px !important;
       }
      .categories a {
       padding: 10px;
      }
    }
 </style>
</head>

<body>
 <div class="container">
    <div class="main-container">
       <div class="header" style="text-align:center;">
          <img
             src="https://cheapfloors.ae/assets/images/logo.png"
             alt="Cheap Floors" width="160" style="max-width:160px; height:auto;">
       </div>
       <h3 style="text-align:center; margin:0; padding:0; color: black;">ORDER#${orderId}</h3>
       <p style="text-align:center;margin:0;padding:0; color: black;">${formattedDate}</p>

       ${orderStatus === 'delivered'
      ? `
     <h1 style="text-align:center; color: black;">${orderDetails.isfreesample ? 'Free Sample Goods Received' : 'Goods Received'}</h1>
       <div class="progress-container" style="text-align:center;">
          <img src="https://res.cloudinary.com/dvniplydn/image/upload/v1772187242/delivered.jpg_ygnz9p.jpg"
             alt="Progress Status" style="width: 100%;">
       </div>
       <p class="order-para" style="text-align:center;">Dear <b>${firstName} ${lastName},</b></p>
       <p class="order-para" style="text-align:center;">I’m delighted that you have received your order and would love to hear your thoughts. If everything went great, it would be so helpful if you could leave a nice review for us at <a href="https://g.page/r/CYR9R3Rk3eRjEBM/review"><b>Google</b></a></p>
       <p class="order-para" style="text-align:center;">In case there was any areas of the process that fell short of your expectations, I can only apologise for this and I would be very grateful if you could contact me directly on <a href="mailto:cs@cheapfloors.ae"><b>cs@cheapfloors.ae</b></a></p>
       <p class="order-para" style="text-align:center;">We at <a href="https://cheapfloors.ae/"><b>cheapfloors.ae</b></a>, appreciate that we’re not the only supplier in Dubai and giving a 5-star experience to our customers is our minimum goal, so all feedback would be taken seriously and any improvements would be implemented right away.</p>
       <p class="order-para" style="text-align:center;">Once again, a personal thank you for your faith in our company and I look forward to serving you again in the future.</p>
       <p class="order-para" style="text-align:center;">Best regards</p>
       <p class="order-para" style="text-align:center;">Shiraz</p>
       <p class="order-para" style="text-align:center;">Owner, <a href="https://cheapfloors.ae/"><b>https://cheapfloors.ae/</b></a></p>

       
       `
      : orderStatus === 'shipped'
        ? `
       <h1 style="text-align:center; color: black;">${orderDetails.isfreesample ? 'Free Sample Goods Are Ready to Ship' : 'Goods Are Ready to Ship'}</h1>

       <div class="progress-container" style="text-align:center;">
          <img src="https://res.cloudinary.com/dvniplydn/image/upload/v1772187242/shipped.jpg_pymtqc.jpg"
             alt="Progress Status" style="width: 100%;">
       </div>
        <p class="order-para" style="text-align:center;">Dear <b>${firstName} ${lastName},</b></p>
        <p class="order-para" style="text-align:center;">You’re only steps away from receiving your new order!</p>
        <p class="order-para" style="text-align:center;">As discussed with our dispatch team, your order is scheduled to arrive by the morning of <b>${orderDetails.deliveryDate ? formatedDate(orderDetails.deliveryDate) : trackingOrder(orderDetails.shippingMethod.name, orderDate)}</b></p>
        <p class="order-para" style="text-align:center;">We know how exciting it can be to receive new packages, and we hope your item/s live up to or even exceed your expectations.</p>
        <p class="order-para" style="text-align:center;">If there is any change required for the delivery, please get in touch with us as soon as possible.</p>
        <p class="order-para" style="text-align:center;">In the meantime, sit back and relax and we’ll see you soon!</p>
       <p class="order-para" style="text-align:center;">All The Best</p>
       `
        : `
       <h1 style="text-align:center; color: black;">${orderDetails.isfreesample ? 'Free Sample Order Confirmation' : 'Order Confirmation'}</h1>

       <div class="progress-container" style="text-align:center;">
          <img src="https://res.cloudinary.com/dvniplydn/image/upload/v1772187242/confirm.jpg_b1vme7.jpg"
             alt="Progress Status" style="width: 100%;">
       </div>
       <p style="text-align:center;" class="order-para">Dear <b>Customer,</b></p>
       <p style="text-align:center;" class="order-para">Thank you very much for the order <br> you placed with <a
             href="https://cheapfloors.ae/"><b>https://cheapfloors.ae/</b></a></p>
       <a href="https://cheapfloors.ae/track-order/${orderDetails.orderId}" class="order-button"> ${orderDetails.isfreesample ? ' View Your Free Sample Order' : 'View Your Order'}</a>
       <p style="text-align:center;" class="order-para">Your ${orderDetails.isfreesample ? 'Free Sample order' : 'order'} has now been sent to the warehouse to prepare for packing and
          dispatch.</p>
       <p style="text-align:center;" class="order-para">Our team will be in touch soon to arrange the delivery with you.</p>
       <p style="text-align:center;" class="order-para">All The Best,</p>
       <p style="text-align:center;" class="order-para">The Team at<strong> @"cheapfloors"</strong></p>
       <!--CF_SOURCE_BANNER-->
       <div class="purchase-details">
          <h3>Purchase Details</h3>
          <table class="purchase-table">
             <thead>
                <tr>
                   <th style="padding: 10px 2px; width: 70%" class="table-font">Product</th>
                   <th style="padding: 10px 2px;  width: 30%; text-align: center;" class="table-font">Price</th>
                </tr>
             </thead>


             <tbody>
                ${products
          ?.map(
            (product, index) => `
                <tr key="${index}">
                   <td style="padding: 10px 2px;" class="product-title-wrapper">
                      <div style="display:flex; gap:5px; align-items:center; justify-content:center;">
                         <img
                            src="${product.image}"
                            alt="${product.name}" style="height:60px; width:60px;" class="product-img">
                         <div>
                            <p class="table-font" style="margin-left: 5px; margin-bottom: 0px; margin-top: 0px; color: black; font-weight: 600;">${product.name}</p>
                          ${orderDetails.isfreesample
                ? `<p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;">Sample Piece</p>`
                : product.isClearance
                  ? `<p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;">Bundle: ${Number(product.squareMeter).toFixed(2)} SQM</p>`
                  : `<p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;"><b>${product?.category?.trim()?.toLowerCase() == 'accessories' ? 'No .of Pieces' : 'Area:'}:</b> ${product?.category?.trim()?.toLowerCase() == 'accessories' ? product.requiredBoxes : `${product.squareMeter} SQM`}</p>`
              }
                               ${product?.category?.trim()?.toLowerCase() ==
                'accessories' || orderDetails.isfreesample
                ? ''
                : product?.addInstallation
                  ? `
               <p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;">
                  <b>Installation Cost:</b> ${product?.installationCost.toFixed(2)}
               </p>
               `
                  : `
               <p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;">
                  <b>Installation:</b> Not included
               </p>
               `
              }

                     ${product?.selectedColor?.color
                ? `
               <p class="table-font" style="margin-left: 5px; margin-top: 5px; color: black;">
                  <b>Color:</b> ${product?.selectedColor?.colorName} (${product?.selectedColor?.color})
               </p>
               `
                : ''
              }
                         </div>
                      </div>
                   </td>
                   <td class="table-font" style="text-align:center; padding: 10px 2px;">${Number(product.totalPrice) ? Number(product.totalPrice).toFixed(2) : 'Free'}</td>
                </tr>
                `,
          )
          .join('')}
             </tbody>


          </table>

          <body style="font-family: Arial, sans-serif; text-align: center; margin: 0; padding: 0;">
             <table style="width: 100%; border-collapse: collapse; text-align: left; margin: auto;">
                <tr>
                   <td style="width: 50%; vertical-align: top; padding: 10px  10px 10px 0px ; border-right: 2px solid #ccc;" class="user-info-wrapper">
                      <table>
                         <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Name:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font">${(firstName || '') + '' + lastName}</td>
                         </tr>
                         <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Email:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font">${email}</td>
                         </tr>
                         <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Phone:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font">${phone}</td>
                         </tr>
                         <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Address:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font">${address}, ${emirate}</td>
                         </tr>${locationPinRows}

                          <tr>
                            <th style="padding: 5px 5px 0px 5px;" class="table-font">Shipping Type:</th>
                         </tr>
                         <tr>
                            <td style="padding: 0px 5px 5px 5px; width: 100%;" class="table-font">${orderDetails?.shippingMethod?.name}</td>
                         </tr>



                      </table>
                   </td>

                   <td style="width: 30%;  padding: 10px 5px;" class="total-wrapper">
                      <table style="border-collapse: collapse;">
                         <tr>
                            <td colspan="5" style="padding: 8px;" class="table-font">Subtotal</td>
                            <td style="padding: 8px;" class="table-font">${Number(subTotal || 0).toFixed(2)}</td>
                         </tr>
                         <tr style="border-bottom: 2px solid #ccc;">
                            <td colspan="5" style="padding: 8px;" class="table-font">Shipment</td>
                            <td style="padding: 8px;" class="table-font">${shipmentFee === 0 ? 'Free' : shipmentFee}</td>
                         </tr>
                         <tr>
                            <td colspan="5" style="padding: 8px; font-weight: bold; " class="table-font">Total</td>
                            <td style="padding: 8px; font-weight: bold;" class="table-font">${totalPrice || 0}</td>
                         </tr>
                      </table>
                   </td>
                </tr>
             </table>
             </td>
             </tr>
             </table>
       </div> `
    }
</body>
<div style="text-align: center; margin-top: 20px; margin-bottom: 20px; background-color: #feb907; padding: 14px;">
          <img src="https://res.cloudinary.com/dgwsc8f0g/image/upload/v1739185483/features_lbnmr6.png" alt="features"
             style="display: block; margin: auto; max-width: 100%; height: auto;">
</div>
<div class="categories">
 <a target="_blank" href=https://cheapfloors.ae/spc-flooring>SPC Flooring</a>
 <a target="_blank" href=https://cheapfloors.ae/lvt-flooring>LVT Flooring</a>
 <a target="_blank" href=https://cheapfloors.ae/richmond-flooring> Richmond Flooring</a>
 <a target="_blank" href=https://cheapfloors.ae/polar-flooring>Polar Flooring</a>

</div>
<div class="social-icons">
 <a href="https://www.facebook.com/cheapfloorsuae" target="_blank"> <img
       src="https://res.cloudinary.com/dgwsc8f0g/image/upload/v1739185482/facebook-icon_tdqcrw.png"></a>

</div>
</div>
</body>

</html>`;

  // The team's copy of a new order (paid order or free sample) shows where the
  // customer came from in one block, just above Purchase Details. The
  // customer's copy never does. The delivery pin block sits right under it.
  const isNewOrderEmail =
    orderStatus !== 'delivered' && orderStatus !== 'shipped';
  const source = orderDetails as unknown as OrderSourceForEmail;
  const teamTemplate = isNewOrderEmail
    ? emailTemplate.replace(
        '<!--CF_SOURCE_BANNER-->',
        () => `${orderSourceBannerHtml(source)}${teamLocationPinHtml}`,
      )
    : emailTemplate;

  const fromLine = `${orderStatus === 'delivered' || orderStatus === 'shipped' ? (orderStatus === 'shipped' ? 'Order Shipped @CF' : 'Order Received @CF') : 'Order Confirmation @CF'} ${process.env.EMAIL_USER}`;
  const subjectLine =
    orderStatus === 'delivered' || orderStatus === 'shipped'
      ? orderStatus === 'shipped'
        ? 'Your Cheapfloors Order Is On Its Way!'
        : 'Your Cheapfloors Order Has Arrived!'
      : `Order has been confirmed @ CF against Order # ${orderId}`;

  // The order is already recorded (and, for a paid order, the payment taken)
  // by the time this runs: one dead mailbox must not block the other copy,
  // and a mail failure must never bubble up and fail the payment callback.
  const sends = await Promise.allSettled([
    transporter.sendMail({
      from: fromLine,
      to: teamRecipients(),
      subject: subjectLine,
      html: teamTemplate,
    }),
    ...(CustomerEmail
      ? [
          transporter.sendMail({
            from: fromLine,
            to: CustomerEmail,
            subject: subjectLine,
            html: emailTemplate,
          }),
        ]
      : []),
  ]);
  sends.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(
        `Order email (${index === 0 ? 'team' : 'customer'}) failed for ${orderId}:`,
        result.reason?.message ?? result.reason,
      );
    }
  });

  // Finance and purchasing get the customer's copy of a new order with the
  // invoice the dashboard prints attached as a PDF, as on Cheap Blinds. Only
  // for the confirmation: the shipped/delivered letters carry no purchase
  // details. A new-order email only goes out once the order is paid (or is a
  // free sample), but the record handed in can predate the paid flag, so the
  // invoice is built as paid. If the PDF fails the copies still go out without
  // it, and no failure here can reach the payment callback.
  if (isNewOrderEmail) {
    const invoiceOrder: InvoiceOrder = {
      ...(orderDetails as unknown as InvoiceOrder),
      paymentStatus: true,
      transactionDate: orderDetails?.transactionDate || new Date(),
    };

    let attachments: { filename: string; content: Buffer; contentType: string }[] | undefined;
    try {
      attachments = [
        {
          filename: `${invoiceNumber(invoiceOrder)}.pdf`,
          content: await renderInvoicePdf(invoiceOrder),
          contentType: 'application/pdf',
        },
      ];
    } catch (pdfError) {
      console.error(`Invoice PDF failed for ${orderId}:`, (pdfError as Error)?.message ?? pdfError);
    }

    const copies = await Promise.allSettled(
      invoiceRecipients().map((copy) =>
        transporter.sendMail({
          from: fromLine,
          to: copy.to,
          subject: `${copy.tag} ${subjectLine}`,
          html: emailTemplate,
          attachments,
        }),
      ),
    );
    copies.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(
          `Order email (${invoiceRecipients()[index]?.team}) failed for ${orderId}:`,
          result.reason?.message ?? result.reason,
        );
      }
    });
  }
};
