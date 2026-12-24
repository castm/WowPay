import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '@/src/lib/config';
import { createLogger } from '@/src/lib/logger';
import { createId } from '@/src/lib/ids';
import type { AlipayAccountRecord } from '@/src/lib/types';
import {
  deleteAccountQrCodeImage,
  saveAccountQrCodeImage
} from '@/src/services/account-qr-storage-service';
import { getAccountById, createAccount, updateAccount } from '@/src/services/account-service';
import { getAppById } from '@/src/services/app-service';
import { countPendingOrdersForAccount } from '@/src/services/order-service';

export interface AccountCreateInput {
  name: string;
  appId: string;
  billUserId: string | null;
  openId: string | null;
  businessAppId: string | null;
  alipayPublicKey: string;
  appPrivateKey: string;
  enabled: boolean;
  qrCodeImage?: { mimeType: string; bytes: Buffer };
}

export interface AccountEditInput {
  id: string;
  name: string;
  appId: string;
  billUserId: string | null;
  openId: string | null;
  businessAppId: string | null;
  alipayPublicKey: string;
  appPrivateKey?: string;
  enabled: boolean;
  qrCodeImage?: { mimeType: string; bytes: Buffer };
  removeExistingQrCode: boolean;
}

export interface AccountEditOptions {
  uploadRoot?: string;
}

function validateRequiredAccountFields(input: {
  name: string;
  appId: string;
  alipayPublicKey: string;
}): { name: string; appId: string; alipayPublicKey: string } {
  const name = input.name.trim();
  const appId = input.appId.trim();
  const alipayPublicKey = input.alipayPublicKey.trim();
  if (!name || !appId || !alipayPublicKey) {
    throw new Error('ACCOUNT_REQUIRED_FIELDS_MISSING');
  }
  return { name, appId, alipayPublicKey };
}

function assertBusinessAppExists(database: DatabaseSync, businessAppId: string | null): void {
  if (businessAppId && !getAppById(database, businessAppId)) {
    throw new Error('BUSINESS_APP_NOT_FOUND');
  }
}

export function applyAccountCreate(
  database: DatabaseSync,
  config: AppConfig,
  input: AccountCreateInput,
  options: AccountEditOptions = {}
): AlipayAccountRecord {
  const trimmed = validateRequiredAccountFields(input);
  const businessAppId = input.businessAppId || null;
  assertBusinessAppExists(database, businessAppId);
  if (input.enabled) {
    if (!businessAppId) {
      createLogger('AccountService').warn('Account create rejected: business app required when enabled', {
        name: trimmed.name
      });
      throw new Error('ACCOUNT_BUSINESS_APP_REQUIRED_WHEN_ENABLED');
    }
    if (!input.qrCodeImage) {
      createLogger('AccountService').warn('Account create rejected: qr code required when enabled', {
        name: trimmed.name
      });
      throw new Error('ACCOUNT_QR_CODE_REQUIRED_WHEN_ENABLED');
    }
  }
  const accountId = createId('acct');
  let savedRelativePath: string | null = null;
  if (input.qrCodeImage) {
    const saved = saveAccountQrCodeImage({
      accountId,
      mimeType: input.qrCodeImage.mimeType,
      bytes: input.qrCodeImage.bytes,
      uploadRoot: options.uploadRoot
    });
    savedRelativePath = saved.relativePath;
  }
  try {
    return createAccount(
      database,
      {
        id: accountId,
        name: trimmed.name,
        appId: trimmed.appId,
        billUserId: input.billUserId,
        openId: input.openId,
        alipayPublicKey: trimmed.alipayPublicKey,
        appPrivateKey: input.appPrivateKey,
        qrCodePath: savedRelativePath,
        businessAppId,
        enabled: input.enabled
      },
      config
    );
  } catch (error) {
    if (savedRelativePath) {
      deleteAccountQrCodeImage(savedRelativePath, options.uploadRoot);
    }
    throw error;
  }
}

export function applyAccountEdit(
  database: DatabaseSync,
  config: AppConfig,
  input: AccountEditInput,
  options: AccountEditOptions = {}
): AlipayAccountRecord {
  const trimmed = validateRequiredAccountFields(input);
  const existing = getAccountById(database, input.id);
  if (!existing) throw new Error('ACCOUNT_NOT_FOUND');
  const businessAppId = input.businessAppId || null;
  assertBusinessAppExists(database, businessAppId);

  const pendingOrderCount = countPendingOrdersForAccount(database, existing.id);
  if (pendingOrderCount > 0) {
    const changesBinding = businessAppId !== (existing.businessAppId ?? null);
    const changesQrCode = Boolean(input.qrCodeImage) || input.removeExistingQrCode;
    if (!input.enabled || changesBinding || changesQrCode) {
      createLogger('AccountService').warn('Account edit rejected: pending orders exist', {
        accountId: existing.id,
        pendingOrderCount
      });
      throw new Error('ACCOUNT_HAS_PENDING_ORDERS');
    }
  }

  if (input.enabled) {
    if (!businessAppId) {
      createLogger('AccountService').warn('Account edit rejected: business app required when enabled', {
        accountId: existing.id
      });
      throw new Error('ACCOUNT_BUSINESS_APP_REQUIRED_WHEN_ENABLED');
    }
    const willHaveQrCode =
      Boolean(input.qrCodeImage) || (Boolean(existing.qrCodePath) && !input.removeExistingQrCode);
    if (!willHaveQrCode) {
      createLogger('AccountService').warn('Account edit rejected: qr code required when enabled', {
        accountId: existing.id
      });
      throw new Error('ACCOUNT_QR_CODE_REQUIRED_WHEN_ENABLED');
    }
  }

  const baseInput = {
    name: trimmed.name,
    appId: trimmed.appId,
    billUserId: input.billUserId,
    openId: input.openId,
    alipayPublicKey: trimmed.alipayPublicKey,
    appPrivateKey: input.appPrivateKey || undefined,
    businessAppId,
    enabled: input.enabled
  };

  if (input.qrCodeImage) {
    const saved = saveAccountQrCodeImage({
      accountId: existing.id,
      mimeType: input.qrCodeImage.mimeType,
      bytes: input.qrCodeImage.bytes,
      uploadRoot: options.uploadRoot
    });
    try {
      const updated = updateAccount(
        database,
        existing.id,
        { ...baseInput, qrCodePath: saved.relativePath },
        config
      );
      if (existing.qrCodePath && existing.qrCodePath !== saved.relativePath) {
        deleteAccountQrCodeImage(existing.qrCodePath, options.uploadRoot);
      }
      return updated;
    } catch (error) {
      deleteAccountQrCodeImage(saved.relativePath, options.uploadRoot);
      throw error;
    }
  }

  if (input.removeExistingQrCode) {
    const updated = updateAccount(
      database,
      existing.id,
      { ...baseInput, qrCodePath: null, qrCodeContent: null },
      config
    );
    if (existing.qrCodePath) {
      deleteAccountQrCodeImage(existing.qrCodePath, options.uploadRoot);
    }
    return updated;
  }

  return updateAccount(database, existing.id, baseInput, config);
}
