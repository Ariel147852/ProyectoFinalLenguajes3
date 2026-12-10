import {
  getMissingSmtpVariables,
  getSafeSmtpErrorDetails,
  verifySmtpConnection
} from '../services/verificationEmailService';

const run = async (): Promise<void> => {
  const missing = getMissingSmtpVariables();
  if (missing.length) {
    console.error(`SMTP configuration is incomplete. Missing variables: ${missing.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  try {
    await verifySmtpConnection();
    console.log('SMTP connection and authentication verified. No email was sent.');
  } catch (error) {
    const details = getSafeSmtpErrorDetails(error);
    console.error('SMTP connection verification failed.', details);
    process.exitCode = 1;
  }
};

void run();
