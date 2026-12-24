const ACCOUNT_ERROR_MESSAGE_BY_CODE: Record<string, string> = {
  ACCOUNT_REQUIRED_FIELDS_MISSING: '保存失败：名称、支付宝 AppID 与支付宝公钥均不能为空。',
  ACCOUNT_IDENTIFIER_REQUIRED: '保存失败：bill_user_id 与 open_id 至少填写一项。',
  APP_PRIVATE_KEY_REQUIRED: '保存失败：必须填写应用私钥。',
  ACCOUNT_NOT_FOUND: '保存失败：账号不存在或已被删除。',
  INVALID_QR_IMAGE_TYPE: '保存失败：收款码图片仅支持 PNG、JPEG、WebP 格式。',
  INVALID_QR_IMAGE_SIZE: '保存失败：收款码图片不能为空且不能超过 2MB。',
  BUSINESS_APP_NOT_FOUND: '保存失败：所选业务应用不存在。',
  ACCOUNT_BUSINESS_APP_REQUIRED_WHEN_ENABLED: '保存失败：启用账号前必须先绑定所属业务应用。',
  ACCOUNT_QR_CODE_REQUIRED_WHEN_ENABLED: '保存失败：启用账号前必须先上传收款码。',
  ACCOUNT_HAS_PENDING_ORDERS: '操作失败：该账号存在待支付订单，请先等待订单支付/过期或取消订单。'
};

export function resolveAccountErrorMessage(errorCode: string): string {
  if (ACCOUNT_ERROR_MESSAGE_BY_CODE[errorCode]) {
    return ACCOUNT_ERROR_MESSAGE_BY_CODE[errorCode];
  }
  return '保存失败：请检查必填项（支付宝 AppID、账号标识、应用私钥、支付宝公钥）。';
}
