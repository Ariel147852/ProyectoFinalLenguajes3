import { notifyDataChanged } from '../config/socket';
import { ILoan, Loan } from '../models/Loan';
import { User } from '../models/User';
import { Notification } from '../models/Notification';

type Kind = 'loan' | 'message' | 'reminder';

export async function recordNotification(accountId: string, loanId: string, eventKey: string, kind: Kind, text: string, direct?: { targetUserId: string; targetName: string }) {
  const filter = { accountId, eventKey };
  try {
    const result = await Notification.updateOne(filter, {
      $setOnInsert: { ...(loanId ? { loanId } : direct), kind, text, createdAt: new Date() }
    }, { upsert: true, timestamps: false });
    if (result.upsertedCount) notifyDataChanged('notifications', { users: [accountId] });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

export async function notifyDirectMessage(
  sender: { id: string; nombre: string; rol: string }, receiver: string, messageId: string
): Promise<void> {
  if (sender.rol === 'admin') {
    await recordNotification(receiver, '', 'direct:' + messageId, 'message', 'Nuevo mensaje del Administrador General',
      { targetUserId: receiver, targetName: 'Administrador General' });
    return;
  }
  const admins = await User.find({ rol: 'admin', activo: true }).select('_id').lean();
  await Promise.all(admins.map(admin =>
    recordNotification(String(admin._id), '', 'direct:' + messageId, 'message', 'Nuevo mensaje de ' + sender.nombre,
      { targetUserId: sender.id, targetName: sender.nombre })));
}

export function notifyLoanParticipants(loan: ILoan, key: string, kind: Kind, text: string, ownerOnly = false) {
  const id = String(loan._id);
  const accounts = ownerOnly ? [loan.propietarioId] : [loan.propietarioId, loan.solicitanteId];
  return Promise.all(accounts.map(account => recordNotification(String(account), id, id + ':' + key, kind, text)));
}

export async function sendLoanReminders(): Promise<void> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayAfterTomorrow = new Date(today);
  dayAfterTomorrow.setDate(today.getDate() + 2);
  const dueLoans = Loan.find({
    $or: [
      { estado: 'aprobado', fechaInicio: { $gte: today, $lt: dayAfterTomorrow } },
      { estado: 'en_curso', fechaFin: { $lt: dayAfterTomorrow } }
    ]
  }).select('estado fechaFin propietarioId solicitanteId').cursor();

  for await (const loan of dueLoans) {
    if (loan.estado === 'aprobado') {
      await notifyLoanParticipants(loan, 'delivery-reminder', 'reminder', 'Se acerca la fecha de entrega de la herramienta');
    } else if (loan.fechaFin < today) {
      await notifyLoanParticipants(loan, 'return-overdue', 'reminder', 'La devolución de la herramienta está atrasada');
    } else {
      await notifyLoanParticipants(loan, 'return-reminder', 'reminder', 'Se acerca la fecha de devolución de la herramienta');
    }
  }
}
