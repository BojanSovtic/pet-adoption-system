import mongoose from 'mongoose';
import type { Request, Response } from 'express';

import { getAuthenticatedUserId } from '../auth/require-auth';
import { BadRequestError } from '../../core/errors/app-error';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './notification.service';

export const listNotificationsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  res.json(await listNotifications(getAuthenticatedUserId(req)));
};

export const markNotificationReadController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw new BadRequestError('INVALID_NOTIFICATION_ID');
  }

  await markNotificationRead(getAuthenticatedUserId(req), id);
  res.status(204).end();
};

export const markAllNotificationsReadController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await markAllNotificationsRead(getAuthenticatedUserId(req));
  res.status(204).end();
};
