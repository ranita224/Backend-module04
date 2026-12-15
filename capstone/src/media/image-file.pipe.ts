import {
  BadRequestException,
  Injectable,
  PipeTransform,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { detectImage } from './image-signature.js';

export interface UploadedImage {
  buffer: Buffer;
  size: number;
  originalname: string;
}

/**
 * PIPE job: validate/transform one input before the handler sees it.
 * Size is enforced earlier by multer's `limits.fileSize`; this pipe enforces "is it REALLY an image".
 */
@Injectable()
export class ImageFilePipe implements PipeTransform<
  UploadedImage | undefined,
  UploadedImage
> {
  transform(file: UploadedImage | undefined): UploadedImage {
    if (!file?.buffer?.length) {
      throw new BadRequestException(
        'A non-empty file is required in the "file" field',
      );
    }
    if (!detectImage(file.buffer)) {
      throw new UnsupportedMediaTypeException(
        'Only real JPEG, PNG or WebP images are accepted',
      );
    }
    return file;
  }
}
