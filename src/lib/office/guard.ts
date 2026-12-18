import type { NextRequest } from 'next/server';
import { requireUser, type OfficeUser } from './auth';
import { browserFailure, OfficeError } from './http';

/**
 * Permission a library route needs. Without an explicit value, GET/HEAD need
 * `read` and every other method needs `edit` (unchanged default).
 * `print-or-edit` is for recording printing work (run progress, print
 * history): an account that may print or edit may record it.
 */
export type RoutePermission = 'read' | 'print' | 'edit' | 'print-or-edit';
const users = new WeakMap<Request, OfficeUser>();
/** The authenticated user for a request that passed withOfficeAuth. */
export function officeUserFor(req: Request): OfficeUser | undefined { return users.get(req); }
/**
 * Requests the agent connector (src/lib/agentMcp.server.ts) builds in-process
 * to reuse a read route as the key's account. Only an object made inside the
 * server can be in this map, so nothing sent over HTTP can claim it.
 */
const agents = new WeakMap<Request, OfficeUser>();
export function asAgentRequest<R extends Request>(req: R, user: OfficeUser): R { agents.set(req, user); return req; }

// Authorization is performed in each data handler, not just in page routing.
export function withOfficeAuth<A extends unknown[]>(handler: (req: NextRequest, ...args: A) => Promise<Response>, permission?: RoutePermission) {
  return async (req: NextRequest, ...args: A) => {
    try {
      const needed = permission ?? (['GET','HEAD'].includes(req.method) ? 'read' : 'edit');
      const agent = agents.get(req);
      // An agent key only ever reads through these routes.
      if (agent && needed !== 'read') throw new OfficeError('Agent keys can’t do that', 403);
      const user = agent ?? await requireUser(req, needed === 'print-or-edit' ? 'read' : needed);
      if (needed === 'print-or-edit' && !user.can_print && !user.can_edit) throw new OfficeError('Your account does not have permission', 403);
      users.set(req, user);
      const response = await handler(req, ...args);
      response.headers.set('Cache-Control','no-store');
      return response;
    } catch (error) { return browserFailure(error); }
  };
}
