// Node-only Apple JWS verifier for GolfCut (com.swin.ai / 6808229443).
// Deploy to https://golfcut.goswie.com/api/commerce-verify (never import into Deno).
import { createHash, timingSafeEqual } from 'node:crypto';
import { Environment, SignedDataVerifier, VerificationException, VerificationStatus } from '@apple/app-store-server-library';

const ROOT_BASE64 = 'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==';
const verifiers = new Map();
const equal = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'method_not_allowed' });

  let b = req.body;
  try {
    if (typeof b === 'string') b = JSON.parse(b);
    if (!b || Array.isArray(b) || Buffer.byteLength(JSON.stringify(b)) > 100000) throw Error();
  } catch {
    return send(400, { error: 'invalid_request' });
  }
  if (!['Sandbox', 'Production'].includes(b.environment)) return send(400, { error: 'invalid_environment' });
  const secret = process.env['GC_COMMERCE_VERIFIER_' + b.environment.toUpperCase()] || '';
  const presented = req.headers['x-gc-commerce-verifier'];
  if (secret.length < 32 || typeof presented !== 'string' || !equal(secret, presented)) {
    return send(401, { error: 'unauthorized' });
  }
  if (!['transaction', 'notification', 'renewal'].includes(b.kind) || typeof b.jws !== 'string') {
    return send(400, { error: 'invalid_request' });
  }
  try {
    let v = verifiers.get(b.environment);
    if (!v) {
      v = new SignedDataVerifier(
        [Buffer.from(ROOT_BASE64, 'base64')],
        true,
        b.environment === 'Production' ? Environment.PRODUCTION : Environment.SANDBOX,
        'com.swin.ai',
        6808229443,
      );
      verifiers.set(b.environment, v);
    }
    const decoded = await (
      b.kind === 'transaction' ? v.verifyAndDecodeTransaction(b.jws)
        : b.kind === 'notification' ? v.verifyAndDecodeNotification(b.jws)
        : v.verifyAndDecodeRenewalInfo(b.jws)
    );
    return send(200, { decoded });
  } catch (e) {
    const retry = !(e instanceof VerificationException) || e.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE;
    console.error(JSON.stringify({
      event: 'gc_commerce_node_verification',
      kind: b.kind,
      environment: b.environment,
      status: e instanceof VerificationException ? e.status : 'runtime_failure',
    }));
    return send(retry ? 503 : 400, { error: retry ? 'verification_unavailable' : 'invalid_apple_signature' });
  }
}
