import { NextRequest, NextResponse } from 'next/server';
import { getWorkspaceSession, readWorkspaceParticipant } from '@/lib/workspace-session';
import {
  enrollTrial,
  getWorkspaceState,
  listTrialSessions,
  saveGuardianDraft,
} from '@/lib/trial-store';

function parseAgeQuery(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function HEAD(request: NextRequest) {
  return getWorkspaceSession(request).respond(new NextResponse(null, { status: 204 }));
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const session = getWorkspaceSession(request);
  const { participantId } = session;
  const playerAge = parseAgeQuery(searchParams.get('playerAge'));
  const dayPreference = searchParams.get('dayPreference')?.trim() || undefined;

  const state = getWorkspaceState({
    participantId,
    playerAge,
    dayPreference,
  });

  return session.respond(NextResponse.json(state, { status: 200 }));
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ ok: false, error: 'Invalid workspace origin.' }, { status: 403 });
  }
  const participantId = readWorkspaceParticipant(request);
  if (!participantId) {
    return NextResponse.json(
      { ok: false, error: 'Load the sandbox workspace before submitting.' },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, status: 'invalid_input', error: 'JSON object body required.' },
        { status: 400 },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, status: 'invalid_input', error: 'Invalid JSON request body.' },
      { status: 400 },
    );
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';

  if (action === 'list_sessions') {
    const playerAge =
      typeof body.playerAge === 'number'
        ? body.playerAge
        : typeof body.playerAge === 'string' && body.playerAge.trim()
          ? Number(body.playerAge)
          : null;
    const result = listTrialSessions({
      playerAge,
      dateFrom: typeof body.dateFrom === 'string' ? body.dateFrom : undefined,
      dateTo: typeof body.dateTo === 'string' ? body.dateTo : undefined,
      dayPreference:
        typeof body.dayPreference === 'string' ? body.dayPreference : undefined,
    });
    return NextResponse.json(result, { status: 200 });
  }

  if (action === 'save_draft') {
    const result = saveGuardianDraft({
      participantId,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
      guardianDraftId:
        typeof body.guardianDraftId === 'string'
          ? body.guardianDraftId
          : undefined,
      playerAge: Number(body.playerAge),
      playerFirstName:
        typeof body.playerFirstName === 'string' ? body.playerFirstName : '',
      guardianName:
        typeof body.guardianName === 'string' ? body.guardianName : '',
      guardianPhoneOrEmail:
        typeof body.guardianPhoneOrEmail === 'string'
          ? body.guardianPhoneOrEmail
          : '',
      crmFollowUpOptIn: Boolean(body.crmFollowUpOptIn),
    });
    return NextResponse.json(result, {
      status: result.ok ? 200 : result.httpStatus,
    });
  }

  if (action === 'enroll') {
    const result = enrollTrial({
      participantId,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
      guardianDraftId:
        typeof body.guardianDraftId === 'string' ? body.guardianDraftId : '',
      draftRevision: Number(body.draftRevision),
      confirmationId:
        typeof body.confirmationId === 'string' ? body.confirmationId : '',
    });
    return NextResponse.json(result, {
      status: result.ok ? 200 : result.httpStatus,
    });
  }

  return NextResponse.json(
    { ok: false, status: 'invalid_action', error: `Unsupported action: ${action}` },
    { status: 400 },
  );
}
