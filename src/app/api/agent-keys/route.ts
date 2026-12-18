import { requireUser } from '@/lib/office/auth';
import { body, browserFailure, json } from '@/lib/office/http';
import { createAgentKey, listAgentKeys } from '@/lib/agentKeys.server';

// Agent access keys: admins only, signed in (an agent key can never manage keys).
export async function GET(req: Request) {
  try { await requireUser(req, 'admin'); return json({ keys: await listAgentKeys() }); } catch (error) { return browserFailure(error); }
}
/** Makes a key. The response is the only time the key itself is shown. */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req, 'admin');
    const data = await body(req);
    const made = await createAgentKey(user, typeof data.name === 'string' ? data.name : '');
    return json(made, 201);
  } catch (error) { return browserFailure(error); }
}
