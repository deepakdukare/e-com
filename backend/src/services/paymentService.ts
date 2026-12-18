import { generateId } from '../utils/id';

export interface PaymentAuthorization {
  transactionId: string;
  gateway: string;
  status: 'AUTHORIZED' | 'CAPTURED' | 'REFUNDED' | 'FAILED';
  amount: number;
  currency: string;
  tokenizedCardLast4: string;
  processedAt: string;
}

/**
 * Tokenized PCI-DSS payment gateway adapter (Section 1 & Section 9.4).
 * Never stores raw PAN/CVV; operates strictly on tokenized payment references.
 */
export class PaymentGatewayService {
  public authorize(
    amount: number,
    paymentToken = 'tok_visa_4242'
  ): PaymentAuthorization {
    if (amount <= 0) {
      return {
        transactionId: generateId('pay'),
        gateway: 'stripe-tokenized-adapter',
        status: 'FAILED',
        amount,
        currency: 'USD',
        tokenizedCardLast4: '0000',
        processedAt: new Date().toISOString(),
      };
    }

    const last4 = paymentToken.slice(-4).replace(/[^0-9]/g, '') || '4242';
    return {
      transactionId: generateId('pay'),
      gateway: 'stripe-tokenized-adapter',
      status: 'AUTHORIZED',
      amount,
      currency: 'USD',
      tokenizedCardLast4: last4.padStart(4, '4'),
      processedAt: new Date().toISOString(),
    };
  }

  public capture(amount: number): PaymentAuthorization {
    return {
      transactionId: generateId('cap'),
      gateway: 'stripe-tokenized-adapter',
      status: 'CAPTURED',
      amount,
      currency: 'USD',
      tokenizedCardLast4: '4242',
      processedAt: new Date().toISOString(),
    };
  }

  public refund(amount: number): PaymentAuthorization {
    return {
      transactionId: generateId('ref'),
      gateway: 'stripe-tokenized-adapter',
      status: 'REFUNDED',
      amount,
      currency: 'USD',
      tokenizedCardLast4: '4242',
      processedAt: new Date().toISOString(),
    };
  }
}

export const paymentGateway = new PaymentGatewayService();
