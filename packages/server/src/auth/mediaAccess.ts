import type { NextFunction, Request, Response } from 'express';
import { ClipJob, OBJECT_ID_PATTERN, isSaas } from '@youtube-automation/core';

const JOB_MEDIA_PATH = new RegExp(`^/jobs/(${OBJECT_ID_PATTERN})/`, 'i');
import { resolveRequestUser } from './auth.guard.js';

/**
 * In saas mode, /media/* is only served to the job's owner (or an admin):
 * /media/jobs/<jobId>/... is checked against ClipJob.userId; everything else
 * (raw uploads, temp files) is never served. Local mode: no checks.
 */
export async function mediaAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!isSaas()) return next();
  try {
    const match = JOB_MEDIA_PATH.exec(req.path);
    if (!match) {
      res.status(404).end();
      return;
    }
    const user = await resolveRequestUser(req);
    if (!user) {
      res.status(401).end();
      return;
    }
    if (user.role !== 'admin') {
      const owned = await ClipJob.exists({ _id: match[1], userId: user.id });
      if (!owned) {
        res.status(404).end();
        return;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}
