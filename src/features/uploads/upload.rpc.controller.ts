import { BadRequestException, Controller, ForbiddenException } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { z } from 'zod';
import { ERROR_MESSAGES } from 'src/data/constants';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES } from './upload.constant';
import { UploadService } from './upload.service';
import type { MulterFile, UploadResponse } from './upload.interface';

interface UploadRpcFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  /** base64 string (gateway contract); legacy `{ type: 'Buffer', data }` is still accepted. */
  buffer: string | { type: 'Buffer'; data: number[] };
}

const TOO_LARGE = `File exceeds ${MAX_UPLOAD_BYTES / 1024 / 1024}MB limit`;
// base64 is ~4/3 of the decoded size.
const MAX_BASE64_LENGTH = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4;

/**
 * Wire shape of one RPC file. `buffer` is base64 (gateway contract); the legacy
 * `{ type: 'Buffer', data }` form is still accepted, but both are size-checked before decoding.
 */
const uploadRpcFileSchema = z.object(
  {
    fieldname: z.string().max(100).optional(),
    originalname: z
      .string({ message: 'File name is required' })
      .min(1, 'File name is required')
      .max(255),
    encoding: z.string().max(50).optional(),
    mimetype: z.string().max(255).optional(),
    size: z.number().optional(),
    buffer: z.union(
      [
        z
          .string()
          .min(1, 'file is required')
          .max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4, TOO_LARGE),
        z.object({
          type: z.literal('Buffer'),
          data: z.array(z.number().int().min(0).max(255)).min(1).max(MAX_UPLOAD_BYTES, TOO_LARGE),
        }),
      ],
      { message: 'file is required' },
    ),
  },
  { message: 'file is required' },
);

/**
 * Message-pattern mirror of `UploadController` — reached only by the gateway's `THIRD_SERVICE`
 * `ClientProxy` over RabbitMQ. Delegates to the same `UploadService` the HTTP controller uses.
 * Every payload carries the caller's `userId` and `role` (forwarded by the gateway from the JWT).
 * Downloads are NOT streamed through the broker any more: `upload.download` replies with a
 * short-lived presigned URL (contract C5).
 */
@Controller()
export class UploadRpcController {
  constructor(private readonly uploadService: UploadService) {}

  @MessagePattern('upload.upload')
  async upload(
    @Payload() payload: { file: UploadRpcFile; userId: string; role: string; purpose?: string },
  ): Promise<UploadResponse> {
    const actor = this.requireActor(payload);
    this.uploadService.assertUploaderRole(actor.role);
    await this.uploadService.consumeUploadQuota(actor.userId, 1);
    return this.uploadService.upload(
      this.reconstruct(payload.file),
      this.uploadService.folderFor(actor.role, payload.purpose),
      actor.userId,
    );
  }

  @MessagePattern('upload.uploadMultiple')
  async uploadMultiple(
    @Payload() payload: { files: UploadRpcFile[]; userId: string; role: string },
  ): Promise<UploadResponse[]> {
    const actor = this.requireActor(payload);
    this.uploadService.assertUploaderRole(actor.role);
    if (!Array.isArray(payload.files) || payload.files.length > MAX_UPLOAD_FILES) {
      throw new BadRequestException(`At most ${MAX_UPLOAD_FILES} files are allowed`);
    }
    await this.uploadService.consumeUploadQuota(actor.userId, payload.files.length);
    return this.uploadService.uploadMultiple(
      payload.files.map((file) => this.reconstruct(file)),
      this.uploadService.folderFor(actor.role),
      actor.userId,
    );
  }

  /**
   * Owner (or ADMIN) only. Replies `{ url, expiresIn, contentType, filename }` with a presigned
   * GET URL valid for `PRESIGNED_DOWNLOAD_TTL_SECONDS`; the bytes never cross the broker.
   */
  @MessagePattern('upload.download')
  async download(
    @Payload() payload: { key: string; userId: string; role: string; authorized?: boolean },
  ) {
    // `authorized` chỉ do gateway đặt sau khi exercise.fileAccess cho phép (không đến từ client).
    const actor = { ...this.requireActor(payload), authorized: payload.authorized === true };
    return this.uploadService.presignDownload(payload.key, actor);
  }

  /**
   * Read-only owner lookup for tutor-service's attach check (S9). Replies `{ owner }`, owner null when
   * the object has no owner metadata. A missing object is a 404 from the head call.
   */
  @MessagePattern('upload.owner')
  async owner(@Payload() payload: { key: string }) {
    return { owner: await this.uploadService.ownerOf(payload?.key) };
  }

  /**
   * ADMIN may delete any object. TUTOR and STUDENT may delete only their own upload
   * (`deleteOwned`, as over HTTP), a student's submitted file only while it is not being
   * graded or already graded. Every other role is rejected (fail closed). Replies `{ ok, key }` so the caller never sees an empty reply.
   */
  @MessagePattern('upload.delete')
  async del(@Payload() payload: { key: string; userId?: string; role?: string }) {
    if (payload?.role === 'ADMIN') {
      await this.uploadService.delete(payload.key);
    } else if (payload?.role === 'TUTOR' || payload?.role === 'STUDENT') {
      await this.uploadService.deleteOwned(payload.key, this.requireActor(payload));
    } else {
      throw new ForbiddenException(ERROR_MESSAGES.ADMIN_ROLE_REQUIRED);
    }
    return { ok: true, key: payload.key };
  }

  private requireActor(payload: { userId?: unknown; role?: unknown }): {
    userId: string;
    role: string;
  } {
    if (typeof payload?.userId !== 'string' || payload.userId.length === 0) {
      throw new ForbiddenException(ERROR_MESSAGES.PERMISSION_DENIED);
    }
    return {
      userId: payload.userId,
      role: typeof payload.role === 'string' ? payload.role : '',
    };
  }

  private reconstruct(file: UploadRpcFile): MulterFile {
    // Size first (cheap), so an oversized payload is refused before Zod walks a huge byte array.
    // Then the shape: a non-string mimetype/name used to throw a TypeError (500), which nacked a
    // large base64 payload into the DLQ instead of replying 400.
    const raw = (file as { buffer?: unknown } | undefined)?.buffer;
    const legacyBytes = (raw as { data?: unknown } | undefined)?.data;
    if (
      (typeof raw === 'string' && raw.length > MAX_BASE64_LENGTH) ||
      (Array.isArray(legacyBytes) && legacyBytes.length > MAX_UPLOAD_BYTES)
    ) {
      throw new BadRequestException(TOO_LARGE);
    }
    const parsed = uploadRpcFileSchema.safeParse(file);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const data = parsed.data;
    const buffer =
      typeof data.buffer === 'string'
        ? Buffer.from(data.buffer, 'base64')
        : Buffer.from(data.buffer.data);
    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException(TOO_LARGE);
    }
    return {
      fieldname: data.fieldname ?? 'file',
      originalname: data.originalname,
      encoding: data.encoding ?? '7bit',
      mimetype: data.mimetype ?? '',
      size: buffer.length,
      buffer,
    };
  }
}
