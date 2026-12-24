import { withDetailUrl } from './notification.detail-url';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ERROR_MESSAGES } from 'src/data/constants';

/** Caps the fan-out of one notification (a whole class, one row per recipient). */
const MAX_RECIPIENTS_PER_NOTIFICATION = 500;
import type {
  CreateNotificationDto,
  GetNotificationsQueryDto,
} from '@packages/entities/notification';
import { NotificationRepository } from './notification.repository';
import { checkUuidValid } from '@packages/helpers';

export type NotificationActor = { userId: string; role?: string };

/**
 * Role sent by user-service / tutor-service when they create a notification themselves, after they
 * checked the action against their own data (class ownership, enrolment). Same permissions as ADMIN.
 * Only internal services send it: the gateway forwards the JWT role, which is never SYSTEM.
 */
export const SYSTEM_ROLE = 'SYSTEM';

/** Notification types each non-admin role may create. ADMIN may create all; others none. */
const CREATABLE_TYPES_BY_ROLE: Record<string, readonly string[]> = {
  TUTOR: ['TUTOR', 'STUDENT'],
};

/**
 * A STUDENT or TUTOR writes free text only (report S-07): no action button or metadata, so their
 * notification cannot pose as a system request such as a payment. An internal `redirectUrl` stays
 * (the exercise deep links use it); an external one is dropped.
 */
function withoutActionFields(dto: CreateNotificationDto): CreateNotificationDto {
  return {
    ...dto,
    actionType: undefined,
    actionLabel: undefined,
    metadata: undefined,
    redirectUrl: dto.redirectUrl?.startsWith('/') ? dto.redirectUrl : undefined,
  };
}

/** ADMIN is not restricted to the caller's own rows. */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  constructor(private readonly repo: NotificationRepository) {}

  /** Internal fire-and-forget — skips validation, called from other services. */
  async createInternal(dto: CreateNotificationDto): Promise<void> {
    try {
      await this.repo.create(dto);
    } catch (err) {
      this.logger.warn(
        `Failed to create notification: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private assertUuid(id: string): void {
    if (!id || !checkUuidValid({ data: id })) {
      throw new NotFoundException(ERROR_MESSAGES.NOTIFICATION_NOT_FOUND);
    }
  }

  async createNotificationService(dto: CreateNotificationDto, role?: string) {
    const trusted = role === 'ADMIN' || role === SYSTEM_ROLE;
    if (!trusted) dto = withoutActionFields(dto);
    if (role === 'STUDENT') return this.createStudentToTutorNotification(dto);

    if (!trusted && !CREATABLE_TYPES_BY_ROLE[role ?? '']?.includes(dto.type)) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }

    if (!dto.senderId || (dto.senderId && !checkUuidValid({ data: dto.senderId }))) {
      throw new BadRequestException(ERROR_MESSAGES.USER_ID_NOT_VALID);
    }

    if (dto.classId && !checkUuidValid({ data: dto.classId })) {
      throw new BadRequestException(ERROR_MESSAGES.CLASS_ID_NOT_VALID);
    }

    if (dto.studentId && !checkUuidValid({ data: dto.studentId })) {
      throw new BadRequestException(ERROR_MESSAGES.STUDENT_ID_NOT_VALID);
    }

    if (!trusted) {
      await this.assertTutorCanNotify(dto);
    }

    // After the permission checks, so an unauthorised caller cannot probe which ids exist.
    await this.assertReferencesExist(dto);

    const recipientIds = await this.resolveRecipientIds(dto);
    if (recipientIds.length === 0) {
      // A row without a recipient could never be read, marked or deleted by anyone.
      throw new BadRequestException(ERROR_MESSAGES.NOTIFICATION_NO_RECIPIENT);
    }
    const [first] = await this.repo.createMany(recipientIds.map((userId) => ({ ...dto, userId })));
    return first;
  }

  /**
   * STUDENT may create exactly one kind: a `TUTOR` notification addressed (userId) to a tutor who
   * teaches them (e.g. "student submitted an exercise"). No classId/studentId fan-out allowed.
   */
  private async createStudentToTutorNotification(dto: CreateNotificationDto) {
    if (dto.type !== 'TUTOR' || dto.classId || dto.studentId) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    if (!dto.senderId || !checkUuidValid({ data: dto.senderId })) {
      throw new BadRequestException(ERROR_MESSAGES.USER_ID_NOT_VALID);
    }
    if (!dto.userId || !checkUuidValid({ data: dto.userId })) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    if (!(await this.repo.tutorTeachesStudent(dto.senderId, dto.userId))) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    const [first] = await this.repo.createMany([dto]);
    return first;
  }

  /**
   * A TUTOR may only notify students of classes they teach: `classId` must be their class, and
   * every `studentId` / `userId` must be enrolled in one of their classes. ADMIN is not checked here.
   */
  private async assertTutorCanNotify(dto: CreateNotificationDto): Promise<void> {
    const tutorId = dto.senderId as string;
    if (!dto.classId && !dto.studentId && !dto.userId) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    if (dto.classId && !(await this.repo.tutorOwnsClass(dto.classId, tutorId))) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    for (const studentId of [dto.studentId, dto.userId]) {
      if (studentId && !(await this.repo.tutorTeachesStudent(studentId, tutorId))) {
        throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
      }
    }
  }

  /**
   * Missing references are the caller's mistake: answer 400 before the insert. Over RPC a foreign
   * key violation would otherwise become a 500 and dead-letter the message.
   */
  private async assertReferencesExist(dto: CreateNotificationDto): Promise<void> {
    if (dto.classId && !(await this.repo.classExists(dto.classId))) {
      throw new BadRequestException(ERROR_MESSAGES.CLASS_NOT_FOUND);
    }
    const userIds = [
      ...new Set([dto.senderId, dto.userId, dto.studentId].filter((id): id is string => !!id)),
    ];
    const found = await this.repo.existingUserIds(userIds);
    if (found.length < userIds.length) {
      throw new BadRequestException(ERROR_MESSAGES.USER_NOT_FOUND);
    }
  }

  /** Every user that should receive the notification, de-duplicated. */
  private async resolveRecipientIds(dto: CreateNotificationDto): Promise<string[]> {
    const ids = new Set<string>();
    if (dto.userId) ids.add(dto.userId);
    if (dto.studentId) ids.add(dto.studentId);
    if (dto.classId) {
      for (const studentId of await this.repo.studentIdsOfClass(dto.classId)) ids.add(studentId);
    }
    if (ids.size > MAX_RECIPIENTS_PER_NOTIFICATION) {
      throw new BadRequestException(
        'too many recipients for one notification (max ' + MAX_RECIPIENTS_PER_NOTIFICATION + ')',
      );
    }
    return [...ids];
  }

  async findAll(userId: string, query: GetNotificationsQueryDto) {
    const result = await this.repo.findAll(userId, query);
    return { ...result, data: result.data.map(withDetailUrl) };
  }

  async findById(id: string, actor: NotificationActor) {
    this.assertUuid(id);
    // Detail is recipient-only (even for ADMIN): other users' notifications are 404.
    const note = await this.repo.findById(id, actor.userId);
    if (!note) throw new NotFoundException(ERROR_MESSAGES.NOTIFICATION_NOT_FOUND);
    return withDetailUrl(note);
  }

  async markAsRead(id: string, actor: NotificationActor) {
    this.assertUuid(id);
    // Recipient-only (even for ADMIN): only the recipient manages read/delete state.
    const note = await this.repo.markAsRead(id, actor.userId);
    if (!note) throw new NotFoundException(ERROR_MESSAGES.NOTIFICATION_NOT_FOUND);
    return withDetailUrl(note);
  }

  async markAllAsRead(userId: string) {
    return this.repo.markAllAsRead(userId);
  }

  async delete(id: string, actor: NotificationActor) {
    this.assertUuid(id);
    // Recipient-only (even for ADMIN): only the recipient deletes their notification.
    const deleted = await this.repo.delete(id, actor.userId);
    if (!deleted) throw new NotFoundException(ERROR_MESSAGES.NOTIFICATION_NOT_FOUND);
    return { id };
  }
}
