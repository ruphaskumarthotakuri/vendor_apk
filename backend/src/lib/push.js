import { config } from '../config.js';
import { Notification, User } from '../models/index.js';

export async function enqueueNotification({ userId, orderId = null, title, body, data = {} }) {
  return Notification.create({
    user: userId,
    order: orderId,
    title,
    body,
    data,
    status: 'pending',
  });
}

export async function dispatchNotification(notification) {
  const user = await User.findById(notification.user).select('deviceTokens').lean();
  const tokens = user?.deviceTokens || [];
  if (!tokens.length) {
    await Notification.updateOne(
      { _id: notification._id },
      { $set: { status: 'skipped', lastError: 'No registered push devices.' }, $unset: { sentAt: 1 } },
    );
    return { delivered: 0, skipped: true };
  }

  let delivered = 0;
  const isExpo = t => t.platform === 'expo' || /^(Expo|Exponent)PushToken\[/.test(t.token);
  const expoTokens = tokens.filter(isExpo);
  const fcmTokens = tokens.filter(t => !isExpo(t));
  const errors = [];
  if (expoTokens.length && !config.push.expoAccessToken) errors.push('Expo push is not configured.');
  if (fcmTokens.length && !config.push.fcmServerKey) errors.push('FCM push is not configured.');

  if (expoTokens.length && config.push.expoAccessToken) {
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.push.expoAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(expoTokens.map(t => ({
          to: t.token,
          title: notification.title,
          body: notification.body,
          data: notification.data,
        }))),
      });
      if (!res.ok) throw new Error(`Expo push failed with status ${res.status}`);
      const tickets = (await res.json()).data;
      if (!Array.isArray(tickets)) throw new Error('Invalid Expo push response.');
      const accepted = tickets.filter(ticket => ticket.status === 'ok').length;
      delivered += accepted;
      if (accepted < expoTokens.length) errors.push('Expo rejected one or more push notifications.');
    } catch (error) {
      errors.push(error.message);
    }
  }

  if (fcmTokens.length && config.push.fcmServerKey) {
    try {
      const res = await fetch('https://fcm.googleapis.com/fcm/send', {
        method: 'POST',
        headers: {
          Authorization: `key=${config.push.fcmServerKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          registration_ids: fcmTokens.map(t => t.token),
          notification: { title: notification.title, body: notification.body },
          data: notification.data,
        }),
      });
      if (!res.ok) throw new Error(`FCM push failed with status ${res.status}`);
      const { success } = await res.json();
      if (!Number.isInteger(success) || success < 0 || success > fcmTokens.length) throw new Error('Invalid FCM push response.');
      delivered += success;
      if (success < fcmTokens.length) errors.push('FCM rejected one or more push notifications.');
    } catch (error) {
      errors.push(error.message);
    }
  }

  const lastError = errors.join(' ');
  if (delivered > 0) {
    await Notification.updateOne(
      { _id: notification._id },
      { $set: { status: 'sent', sentAt: new Date(), lastError }, $inc: { attempts: 1 } },
    );
    return { delivered, skipped: false };
  }
  await Notification.updateOne(
    { _id: notification._id },
    { $set: { status: notification.attempts >= 2 ? 'failed' : 'pending', lastError }, $unset: { sentAt: 1 }, $inc: { attempts: 1 } },
  );
  return { delivered: 0, error: lastError };
}

export async function processPendingNotifications(limit = 50) {
  let sent = 0;
  for (let index = 0; index < limit; index += 1) {
    const now = new Date();
    const note = await Notification.findOneAndUpdate({
      status: 'pending', attempts: { $lt: 3 },
      $or: [{ pushLeaseUntil: null }, { pushLeaseUntil: { $lte: now } }],
    }, { $set: { pushLeaseUntil: new Date(now.getTime() + 60000) } }, { sort: { createdAt: 1 }, returnDocument: 'after' });
    if (!note) break;
    const result = await dispatchNotification(note);
    if (result.delivered > 0) sent += 1;
  }
  return sent;
}
