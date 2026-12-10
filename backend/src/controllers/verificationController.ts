import { Request, Response, NextFunction } from 'express';
import { User } from '../models/User';
import { VerificationCode } from '../models/VerificationCode';
import { ApiResponse } from '../views/apiResponse';
import {
  classifySmtpDeliveryError,
  getMissingSmtpVariables,
  getSafeSmtpErrorDetails,
  sendVerificationEmail
} from '../services/verificationEmailService';
import {
  generateOpaqueVerificationToken,
  generateVerificationCode,
  hashVerificationValue,
  matchesVerificationHash
} from '../utils/verification';

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const DELIVERY_STALE_MS = 20 * 1000;
const activeEmailSends = new Set<string>();
let legacyCodeCleanupScheduled = false;

const dispatchEmail = (id: string, email: string, code: string, requestTokenHash: string): void => {
  setImmediate(() => {
    void (async () => {
      try {
        await sendVerificationEmail(email, code);
        await VerificationCode.updateOne(
          { _id: id, requestTokenHash },
          { $set: { deliveryStatus: 'sent' }, $unset: { deliveryError: 1 } }
        );
      } catch (error) {
        const deliveryError = classifySmtpDeliveryError(error);
        const technical = deliveryError === 'SMTP_NOT_CONFIGURED'
          ? { missing: getMissingSmtpVariables() }
          : getSafeSmtpErrorDetails(error);
        console.error('[Verification email] Delivery failed', { reason: deliveryError, ...technical });
        await VerificationCode.updateOne(
          { _id: id, requestTokenHash },
          { $set: { deliveryStatus: 'failed', deliveryError } }
        );
      }
    })().catch(() => console.error('[Verification email] Could not persist delivery result'));
  });
};

export const sendVerificationCode = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { email, requestToken } = req.body ?? {};
  try {
    if (typeof email !== 'string' || typeof requestToken !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(requestToken)) {
      ApiResponse.error({ res, statusCode: 400, message: 'Correo y solicitud de verificación válidos son requeridos' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      ApiResponse.error({ res, statusCode: 400, message: 'Ingrese un correo electrónico válido' });
      return;
    }
    if (activeEmailSends.has(cleanEmail)) {
      res.setHeader('Retry-After', '5');
      ApiResponse.error({ res, statusCode: 429, message: 'Ya se está procesando un envío para este correo. Inténtalo en unos segundos.' });
      return;
    }
    activeEmailSends.add(cleanEmail);

    try {
      // Retira los códigos en texto plano generados por versiones anteriores; no afecta cuentas de usuario.
      if (!legacyCodeCleanupScheduled) {
        legacyCodeCleanupScheduled = true;
        setImmediate(() => {
          void VerificationCode.collection.updateMany({ code: { $exists: true } }, { $unset: { code: '' } })
            .catch(() => console.error('[Verification] Could not clean legacy plaintext codes'));
        });
      }
      if (await User.exists({ email: cleanEmail })) {
        ApiResponse.error({ res, statusCode: 409, message: 'Este correo electrónico ya se encuentra registrado' });
        return;
      }

      const now = new Date();
      const existing = await VerificationCode.findOne({ email: cleanEmail }).sort({ createdAt: -1 });
      if (existing?.lastSentAt) {
        const elapsed = now.getTime() - existing.lastSentAt.getTime();
        if (elapsed < RESEND_COOLDOWN_MS) {
          const retryAfter = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
          res.setHeader('Retry-After', String(retryAfter));
          ApiResponse.error({ res, statusCode: 429, message: `Espera ${retryAfter} segundos antes de solicitar otro código.` });
          return;
        }
      }

      const windowStartedAt = existing?.sendWindowStartedAt;
      const withinWindow = Boolean(windowStartedAt && now.getTime() - windowStartedAt.getTime() < 60 * 60 * 1000);
      const sendCount = withinWindow ? (existing?.sendCount ?? 0) : 0;
      if (sendCount >= SENDS_PER_HOUR) {
        const retryAfter = Math.max(1, Math.ceil((windowStartedAt!.getTime() + 60 * 60 * 1000 - now.getTime()) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        ApiResponse.error({ res, statusCode: 429, message: 'Se alcanzó el límite de reenvíos. Inténtalo más tarde.' });
        return;
      }

      const code = generateVerificationCode();
      const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
      const requestTokenHash = hashVerificationValue(cleanEmail + ':request:' + requestToken);
      const values = {
        email: cleanEmail,
        codeHash: hashVerificationValue(cleanEmail + ':code:' + code),
        requestTokenHash,
        verified: false,
        failedAttempts: 0,
        deliveryStatus: 'pending' as const,
        sendCount: sendCount + 1,
        sendWindowStartedAt: withinWindow ? windowStartedAt! : now,
        lastSentAt: now,
        expiresAt
      };

      const record = existing
        ? await VerificationCode.findByIdAndUpdate(existing._id, {
            $set: values,
            $unset: { registrationTokenHash: 1, deliveryError: 1 }
          }, { new: true, runValidators: true })
        : await VerificationCode.create(values);
      if (!record) throw new Error('Could not persist verification request');

      ApiResponse.success({
        res,
        statusCode: 202,
        message: 'Solicitud recibida. Estamos enviando el código y confirmaremos cuando el correo haya sido aceptado.',
        data: { email: cleanEmail, expiresInMinutes: 10, resendAfterSeconds: 60 }
      });
      dispatchEmail(record._id.toString(), cleanEmail, code, requestTokenHash);
    } finally {
      activeEmailSends.delete(cleanEmail);
    }
  } catch (error) {
    next(error);
  }
};

export const getVerificationDeliveryStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, requestToken } = req.body ?? {};
    if (typeof email !== 'string' || typeof requestToken !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(requestToken)) {
      ApiResponse.error({ res, statusCode: 400, message: 'Solicitud de verificación no válida' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const record = await VerificationCode.findOne({
      email: cleanEmail,
      requestTokenHash: hashVerificationValue(cleanEmail + ':request:' + requestToken)
    }).select('+deliveryError');

    if (!record || record.expiresAt <= new Date()) {
      ApiResponse.error({ res, statusCode: 410, message: 'La solicitud de verificación expiró. Solicita un código nuevo.' });
      return;
    }

    if (record.deliveryStatus === 'pending' && Date.now() - record.lastSentAt.getTime() > DELIVERY_STALE_MS) {
      await VerificationCode.updateOne(
        { _id: record._id, deliveryStatus: 'pending' },
        { $set: { deliveryStatus: 'failed', deliveryError: 'DELIVERY_TIMEOUT' } }
      );
    }

    const currentRecord = record.deliveryStatus === 'pending' && Date.now() - record.lastSentAt.getTime() > DELIVERY_STALE_MS
      ? await VerificationCode.findOne({ _id: record._id }).select('+deliveryError')
      : record;
    if (!currentRecord) {
      ApiResponse.error({ res, statusCode: 410, message: 'La solicitud de verificaciÃ³n expirÃ³. Solicita un cÃ³digo nuevo.' });
      return;
    }

    const message = currentRecord.deliveryStatus === 'failed'
      ? currentRecord.deliveryError === 'SMTP_NOT_CONFIGURED'
        ? 'El servicio de correo no está configurado. Inténtalo más tarde o contacta al administrador.'
        : 'No se pudo enviar el código. Revisa tu correo e inténtalo de nuevo.'
      : undefined;
    const missingSmtpVariables = currentRecord.deliveryError === 'SMTP_NOT_CONFIGURED'
      ? getMissingSmtpVariables()
      : [];
    const statusMessage = currentRecord.deliveryError === 'SMTP_AUTH_FAILED'
      ? 'El proveedor rechazo la autenticacion SMTP. El administrador debe revisar SMTP_USER y SMTP_PASS (puede requerirse una contrasena de aplicacion).'
      : currentRecord.deliveryError === 'SMTP_NOT_CONFIGURED'
      ? `SMTP sin configurar en el servidor. Variables faltantes: ${missingSmtpVariables.join(', ')}.`
      : currentRecord.deliveryError === 'SMTP_PROVIDER_REJECTED'
        ? 'El proveedor de correo rechazÃ³ el mensaje. El administrador debe revisar la cuenta SMTP y el remitente verificado.'
        : currentRecord.deliveryError === 'SMTP_RECIPIENT_REJECTED'
          ? 'El proveedor rechazÃ³ la direcciÃ³n de correo ingresada. VerifÃ­cala e intenta de nuevo.'
          : currentRecord.deliveryError === 'SMTP_CONNECTION_FAILED'
            ? 'No se pudo establecer una conexiÃ³n segura con el proveedor de correo. IntÃ©ntalo mÃ¡s tarde.'
            : message;
    ApiResponse.success({
      res,
      data: {
        email: cleanEmail,
        status: currentRecord.deliveryStatus,
        expiresAt: currentRecord.expiresAt,
        resendAfterSeconds: Math.max(0, Math.ceil((currentRecord.lastSentAt.getTime() + RESEND_COOLDOWN_MS - Date.now()) / 1000)),
        message: statusMessage
      }
    });
  } catch (error) {
    next(error);
  }
};

export const verifyCode = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, code } = req.body ?? {};
    if (typeof email !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      ApiResponse.error({ res, statusCode: 400, message: 'Ingresa el código de 6 dígitos enviado a tu correo' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      ApiResponse.error({ res, statusCode: 400, message: 'Ingrese un correo electrónico válido' });
      return;
    }

    const now = new Date();
    const record = await VerificationCode.findOne({
      email: cleanEmail,
      verified: false,
      deliveryStatus: 'sent',
      expiresAt: { $gt: now }
    }).sort({ createdAt: -1 }).select('+codeHash');

    if (!record) {
      ApiResponse.error({ res, statusCode: 400, message: 'No hay un código enviado y vigente para este correo. Solicita uno nuevo.' });
      return;
    }
    if (record.failedAttempts >= MAX_ATTEMPTS) {
      ApiResponse.error({ res, statusCode: 429, message: 'Se alcanzó el límite de intentos. Solicita un código nuevo.' });
      return;
    }

    const submittedHash = hashVerificationValue(cleanEmail + ':code:' + code.trim());
    if (!matchesVerificationHash(record.codeHash, submittedHash)) {
      const updated = await VerificationCode.findOneAndUpdate(
        { _id: record._id, verified: false, failedAttempts: { $lt: MAX_ATTEMPTS } },
        { $inc: { failedAttempts: 1 } },
        { new: true }
      );
      const exhausted = !updated || updated.failedAttempts >= MAX_ATTEMPTS;
      ApiResponse.error({
        res,
        statusCode: exhausted ? 429 : 400,
        message: exhausted
          ? 'Se alcanzó el límite de intentos. Solicita un código nuevo.'
          : 'El código no es correcto. Te quedan ' + (MAX_ATTEMPTS - updated.failedAttempts) + ' intentos.'
      });
      return;
    }

    const verificationToken = generateOpaqueVerificationToken();
    const verified = await VerificationCode.findOneAndUpdate(
      { _id: record._id, verified: false, deliveryStatus: 'sent', expiresAt: { $gt: now }, failedAttempts: { $lt: MAX_ATTEMPTS } },
      {
        $set: {
          verified: true,
          registrationTokenHash: hashVerificationValue(cleanEmail + ':registration:' + verificationToken)
        },
        $unset: { codeHash: 1, requestTokenHash: 1, deliveryError: 1 }
      },
      { new: true }
    );
    if (!verified) {
      ApiResponse.error({ res, statusCode: 400, message: 'El código expiró o ya fue utilizado. Solicita uno nuevo.' });
      return;
    }

    ApiResponse.success({
      res,
      message: 'Correo electrónico verificado correctamente.',
      data: { email: cleanEmail, verified: true, verificationToken }
    });
  } catch (error) {
    next(error);
  }
};
