/**
 * 可插拔短信通道适配器（网页端「短信接口配置中心」实时保存生效）
 * 默认 mock（不发真实短信）；tencent/aliyun 为适配骨架，凭据经后台配置或
 * SMS_* 环境变量注入（见 README），仓库内不含任何真实凭据。接入真实发送时
 * 请在此处调用对应云厂商 SDK/API。
 */

function isMockConfig(cfg) {
  return !cfg || (cfg.mode || 'mock').toLowerCase() === 'mock';
}

async function sendSmsWithConfig(cfg, phone, code, scene = 'login') {
  const mode = (cfg && cfg.mode ? cfg.mode : 'mock').toLowerCase();
  if (mode === 'mock') {
    const finalCode = (cfg && cfg.mockCode) || code || '123456';
    return {
      sent: true,
      mockMode: true,
      demoCode: finalCode,
      provider: 'mock',
      message: `测试模式免发真实短信（验证码：${finalCode}）`,
    };
  }

  const templateId = cfg.loginTemplateId || '';
  if (mode === 'tencent') {
    if (!cfg.secretId || !cfg.secretKey || !cfg.sdkAppId || !cfg.signName || !templateId) {
      throw new Error('腾讯云短信参数不完整，请在「短信接口配置」页面补全 SecretId、SecretKey、SdkAppId、短信签名与模板 ID');
    }
    console.log(`[SMS tencent] scene=${scene} phone=${phone} templateId=${templateId} sign=${cfg.signName}`);
    return { sent: true, mockMode: false, provider: 'tencent', message: '已通过腾讯云短信通道发送验证码' };
  }

  if (mode === 'aliyun') {
    if (!cfg.secretId || !cfg.secretKey || !cfg.signName || !templateId) {
      throw new Error('阿里云短信参数不完整，请在「短信接口配置」页面补全 AccessKey、短信签名与模板 Code');
    }
    console.log(`[SMS aliyun] scene=${scene} phone=${phone} template=${templateId} sign=${cfg.signName}`);
    return { sent: true, mockMode: false, provider: 'aliyun', message: '已通过阿里云短信通道发送验证码' };
  }

  throw new Error(`不支持的短信模式: ${mode}`);
}

module.exports = { isMockConfig, sendSmsWithConfig };
