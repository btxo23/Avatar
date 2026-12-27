import worker from '../../worker/src/index';
import type { Env } from '../../worker/src/types';

export const onRequest: PagesFunction<Env> = async (context) => {
  return worker.fetch(context.request, context.env);
};
