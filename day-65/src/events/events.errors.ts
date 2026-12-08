import { NotFoundException } from '@nestjs/common';

export const eventNotFound = (id: string) =>
  new NotFoundException(`Event with id "${id}" was not found`);
