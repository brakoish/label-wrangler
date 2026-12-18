import { handleMcp, mcpMethodNotAllowed } from '@/lib/agentMcp.server';

// Agent connector with the key in the address, for apps that can't send a
// header (Claude's custom connectors). Revoke the key to cut it off.
export const maxDuration = 60;
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  return handleMcp(req, (await params).key);
}
export function GET() { return mcpMethodNotAllowed(); }
export function DELETE() { return mcpMethodNotAllowed(); }
