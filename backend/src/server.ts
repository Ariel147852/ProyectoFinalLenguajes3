import http from 'http';
import app from './app';
import { ENV } from './config/env';
import { connectDB } from './config/database';
import { sendLoanReminders } from './services/notificationService';
import { LoanService } from './services/loanService';
import { initSocket } from './config/socket';

const startServer = async () => {
  // Conectar a la base de datos MongoDB
  await connectDB();

  // Crear servidor HTTP y acoplar WebSockets con Socket.IO
  const server = http.createServer(app);
  initSocket(server);

  let checkingExpirations = false;
  const timer = setInterval(async () => {
    if (checkingExpirations) return;
    checkingExpirations = true;
    try {
      await LoanService.cancelarPrestamosExpirados();
    } catch (error) {
      console.error('Error al cancelar préstamos expirados', error);
    } finally {
      checkingExpirations = false;
    }
  }, 5000);
  let checkingReminders = false;
  const checkReminders = async () => {
    if (checkingReminders) return;
    checkingReminders = true;
    try {
      await sendLoanReminders();
    } catch (error) {
      console.error('Error al generar recordatorios', error);
    } finally {
      checkingReminders = false;
    }
  };
  void checkReminders();
  const reminderTimer = setInterval(checkReminders, 60_000);
  server.once('close', () => {
    clearInterval(timer);
    clearInterval(reminderTimer);
  });

  server.listen(Number(ENV.PORT), '0.0.0.0', () => {
    console.log(`===============================================`);
    console.log(`🚀 Tool Library API - Servidor HTTP & WebSocket activo`);
    console.log(`🌐 API corriendo en: http://localhost:${ENV.PORT}`);
    console.log(`💬 WebSockets listos en: ws://localhost:${ENV.PORT}`);
    console.log(`🩺 Endpoint de salud: http://localhost:${ENV.PORT}/api/v1/health`);
    console.log(`===============================================`);
  });
};

startServer();
