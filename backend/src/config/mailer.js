let gatewayConfigured = false;

function getGatewayConfig() {
  const url = String(process.env.APPS_SCRIPT_EMAIL_URL || '').trim();
  const secret = String(process.env.APPS_SCRIPT_EMAIL_SECRET || '').trim();
  return { url, secret };
}

export function missingEmailGatewayKeys() {
  const { url, secret } = getGatewayConfig();
  const missing = [];
  if (!url) missing.push('APPS_SCRIPT_EMAIL_URL');
  if (!secret) missing.push('APPS_SCRIPT_EMAIL_SECRET');
  return missing;
}

// Kept as verifyMailer so the existing startup import remains compatible.
// This checks configuration only; it does not open an SMTP connection.
export async function verifyMailer() {
  const missing = missingEmailGatewayKeys();
  gatewayConfigured = missing.length === 0;
  return gatewayConfigured
    ? { configured: true, ok: true }
    : { configured: false, missing };
}

async function sendThroughAppsScript(type, to, url) {
  const { url: endpoint, secret } = getGatewayConfig();
  if (!endpoint || !secret) {
    return { sent: false, reason: 'email_gateway_not_configured' };
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, type, to, url }),
      // Apps Script ContentService may redirect its response to googleusercontent.com.
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new Error(`Email gateway request failed: ${error.message}`);
  }

  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(`Email gateway returned an unexpected response (HTTP ${response.status})`);
  }

  if (!response.ok || result?.ok !== true) {
    throw new Error(result?.error || `Email gateway failed (HTTP ${response.status})`);
  }

  return { sent: true };
}

export function sendPasswordResetEmail(to, resetUrl) {
  return sendThroughAppsScript('password-reset', to, resetUrl);
}

export function sendDeleteAccountEmail(to, deleteUrl) {
  return sendThroughAppsScript('account-delete', to, deleteUrl);
}
