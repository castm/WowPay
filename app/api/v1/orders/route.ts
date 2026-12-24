import { NextResponse, type NextRequest } from 'next/server';
import { loadConfig } from '@/src/lib/config';
import { getDatabase } from '@/src/lib/db';
import { createLogger, extractRequestId } from '@/src/lib/logger';
import { authenticateBusinessRequestFromHeaders } from '@/src/services/business-api-auth-service';
import {
  mapCreateOrderErrorToBusinessApiError,
  toBusinessOrderResponsePayload
} from '@/src/services/business-order-response-service';
import { AccountBusyError, createOrder } from '@/src/services/order-service';

export const dynamic = 'force-dynamic';

interface CreateOrderRequestBody {
  out_trade_no?: unknown;
  amount?: unknown;
}

export async function POST(request: NextRequest) {
  const logger = createLogger('api/v1/orders', extractRequestId(request.headers));
  const rawBody = await request.text();
  const database = getDatabase();
  logger.debug('Create order request received', {
    method: request.method,
    path: new URL(request.url).pathname
  });
  const auth = authenticateBusinessRequestFromHeaders(database, {
    method: request.method,
    path: new URL(request.url).pathname,
    rawBody,
    headers: request.headers
  });
  if (!auth.ok) {
    logger.warn('Create order authentication failed', { code: auth.code, status: auth.status });
    return NextResponse.json({ code: auth.code, message: auth.code }, { status: auth.status });
  }
  let payload: CreateOrderRequestBody;
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    logger.warn('Create order invalid JSON body', { appId: auth.app.appId });
    return NextResponse.json(
      { code: 'INVALID_REQUEST', message: '请求体不是合法 JSON' },
      { status: 400 }
    );
  }
  if (typeof payload.out_trade_no !== 'string' || payload.out_trade_no.trim() === '') {
    logger.warn('Create order missing out_trade_no', { appId: auth.app.appId });
    return NextResponse.json(
      { code: 'INVALID_REQUEST', message: 'out_trade_no 必填' },
      { status: 400 }
    );
  }
  if (typeof payload.amount !== 'string' && typeof payload.amount !== 'number') {
    logger.warn('Create order invalid amount', {
      appId: auth.app.appId,
      outTradeNo: payload.out_trade_no.trim()
    });
    return NextResponse.json(
      { code: 'INVALID_REQUEST', message: 'amount 必须为金额字符串' },
      { status: 400 }
    );
  }
  const outTradeNo = payload.out_trade_no.trim();
  const amount = String(payload.amount);
  try {
    const result = createOrder(
      database,
      {
        appId: auth.app.id,
        outTradeNo,
        amount
      },
      loadConfig().baseUrl
    );
    logger.info(result.created ? 'Order created' : 'Order create idempotent hit', {
      appId: auth.app.appId,
      outTradeNo,
      orderNo: result.order.orderNo,
      amount: result.order.amountCents / 100,
      status: result.order.status,
      alipayAccountId: result.order.alipayAccountId
    });
    return NextResponse.json(toBusinessOrderResponsePayload(result.order), {
      status: result.created ? 201 : 200
    });
  } catch (error) {
    if (error instanceof AccountBusyError) {
      logger.warn('Order create rejected: account busy', {
        appId: auth.app.appId,
        outTradeNo,
        retryAfterSeconds: error.retryAfterSeconds
      });
      return NextResponse.json(
        {
          code: 'ACCOUNT_BUSY',
          message: '该应用绑定的账号均在处理中，请稍后重试',
          retry_after_seconds: error.retryAfterSeconds
        },
        { status: 409 }
      );
    }
    const mapped = mapCreateOrderErrorToBusinessApiError(error);
    const logContext = {
      appId: auth.app.appId,
      outTradeNo,
      code: mapped.code,
      status: mapped.status
    };
    if (mapped.status >= 500) {
      logger.error('Order create failed', {
        ...logContext,
        message: error instanceof Error ? error.message : String(error)
      });
    } else {
      logger.warn('Order create rejected', logContext);
    }
    return NextResponse.json({ code: mapped.code, message: mapped.message }, { status: mapped.status });
  }
}
