import { badRequest } from './errors.js';

/** zod schema → express middleware. Replaces req[part] with the parsed value. */
export const validate = (schema, part = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[part]);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return next(badRequest(details[0]?.message || 'Check the details you entered.', details));
  }
  req[part] = result.data;
  next();
};
