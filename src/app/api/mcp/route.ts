import { handleMcp, mcpMethodNotAllowed } from '@/lib/agentMcp.server';

// Agent connector, key in "Authorization: Bearer lwk_…". See src/lib/agentMcp.server.ts.
export const maxDuration = 60;
export async function POST(req: Request) {
  const key = req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;
  return handleMcp(req, key);
}
export function GET() { return mcpMethodNotAllowed(); }
export function DELETE() { return mcpMethodNotAllowed(); }
