import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth-user.type.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Role } from '../auth/enums/role.enum.js';
import { ImageFilePipe } from './image-file.pipe.js';
import type { UploadedImage } from './image-file.pipe.js';
import { MAX_UPLOAD_BYTES } from './media.constants.js';
import { MediaService, PosterSize } from './media.service.js';
import { PosterQueryDto } from './poster-query.dto.js';

@ApiTags('media')
@ApiBearerAuth()
@Controller('events/:eventId/poster')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @Roles(Role.ORGANIZER, Role.ADMIN)
  @ApiOperation({ summary: 'Upload an event poster (JPEG/PNG/WebP, max 2 MB)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      // No `storage` option => multer keeps the file in RAM (<= 2 MB). Nothing touches disk before validation.
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 },
    }),
  )
  upload(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @UploadedFile(new ImageFilePipe()) file: UploadedImage,
    @CurrentUser() user: AuthUser,
  ) {
    return this.media.savePoster(eventId, file.buffer, user);
  }

  @Get()
  @ApiOperation({ summary: 'Download the poster (?size=full|thumb)' })
  async download(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query() query: PosterQueryDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const size: PosterSize = query.size;
    const bytes = await this.media.readPoster(eventId, size, user);
    res.set({
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=300',
    });
    return new StreamableFile(bytes);
  }
}
