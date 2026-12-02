import { z } from 'zod';

/** A timestamp column as rows carry it (a Date, or text from json_build_object), as ISO 8601. */
export const Timestamp = z.coerce.date().transform((date) => date.toISOString());
