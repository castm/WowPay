export interface AccountFormValues {
  name: string;
  appId: string;
  billUserId: string | null;
  openId: string | null;
  businessAppId: string | null;
  alipayPublicKey: string;
  appPrivateKey: string;
  enabled: boolean;
}

export interface UploadedQrCodeImage {
  mimeType: string;
  bytes: Buffer;
}

export function readAccountFormValues(formData: FormData): AccountFormValues {
  return {
    name: String(formData.get('name') ?? '').trim(),
    appId: String(formData.get('appId') ?? '').trim(),
    billUserId: String(formData.get('billUserId') ?? '').trim() || null,
    openId: String(formData.get('openId') ?? '').trim() || null,
    businessAppId: String(formData.get('businessAppId') ?? '').trim() || null,
    alipayPublicKey: String(formData.get('alipayPublicKey') ?? '').trim(),
    appPrivateKey: String(formData.get('appPrivateKey') ?? ''),
    enabled: formData.get('enabled') === 'on'
  };
}

export async function readUploadedQrCodeImage(formData: FormData): Promise<UploadedQrCodeImage | null> {
  const qrCodeImage = formData.get('qrCodeImage');
  if (!(qrCodeImage instanceof File) || qrCodeImage.size === 0) return null;
  return {
    mimeType: qrCodeImage.type,
    bytes: Buffer.from(await qrCodeImage.arrayBuffer())
  };
}
