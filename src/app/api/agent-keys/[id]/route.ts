import { requireUser } from '@/lib/office/auth';
import { browserFailure, json, OfficeError, uuid } from '@/lib/office/http';
import { revokeAgentKey } from '@/lib/agentKeys.server';

/** Revokes a key at once; anything using it stops on its next call. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, 'admin');
    const { id } = await params;
    if (!uuid(id) || !(await revokeAgentKey(id))) throw new OfficeError('Key not found', 404);
    return json({ ok: true });
  } catch (error) { return browserFailure(error); }
}
