import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { z } from 'zod';
import {
  createNotificationSchema,
  getNotificationsQuerySchema,
} from '@packages/entities/notification';
import { NotificationService } from './notification.service';

// user_id is a uuid column: a non-uuid userId would make Postgres throw (500, message dead-lettered)
// instead of a 400 the caller can fix. z.guid() accepts any 8-4-4-4-12 hex id, as Postgres does.
const recipientIdSchema = z.guid({ message: 'userId must be a UUID' });
const actorSchema = z.object({
  id: z.string().min(1),
  userId: recipientIdSchema,
  role: z.string().optional(),
});
const getAllSchema = z.object({
  userId: recipientIdSchema,
  query: getNotificationsQuerySchema
    .optional()
    .default(() => getNotificationsQuerySchema.parse({})),
});
const createPayloadSchema = z.object({ role: z.string().optional() });
const markAllSchema = z.object({ userId: recipientIdSchema });

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map((i) => i.message).join('; '));
  }
  return result.data;
}

/**
 * Message-pattern mirror of `NotificationController` — reached only by the gateway's
 * `THIRD_SERVICE` `ClientProxy` over RabbitMQ. Payloads are re-validated here (RMQ bypasses the
 * gateway's pipes); business rules (ownership, role permissions) live in `NotificationService`.
 */
@Controller()
export class NotificationRpcController {
  constructor(private readonly notificationService: NotificationService) {}

  @MessagePattern('notification.create')
  create(@Payload() payload: unknown) {
    const dto = parse(createNotificationSchema, payload);
    const { role } = parse(createPayloadSchema, payload);
    return this.notificationService.createNotificationService(dto, role);
  }

  @MessagePattern('notification.getAll')
  getAll(@Payload() payload: unknown) {
    const { userId, query } = parse(getAllSchema, payload);
    return this.notificationService.findAll(userId, query);
  }

  @MessagePattern('notification.markAllAsRead')
  markAllAsRead(@Payload() payload: unknown) {
    const { userId } = parse(markAllSchema, payload);
    return this.notificationService.markAllAsRead(userId);
  }

  @MessagePattern('notification.getById')
  getById(@Payload() payload: unknown) {
    const { id, userId, role } = parse(actorSchema, payload);
    return this.notificationService.findById(id, { userId, role });
  }

  @MessagePattern('notification.markAsRead')
  markAsRead(@Payload() payload: unknown) {
    const { id, userId, role } = parse(actorSchema, payload);
    return this.notificationService.markAsRead(id, { userId, role });
  }

  @MessagePattern('notification.delete')
  del(@Payload() payload: unknown) {
    const { id, userId, role } = parse(actorSchema, payload);
    return this.notificationService.delete(id, { userId, role });
  }
}
