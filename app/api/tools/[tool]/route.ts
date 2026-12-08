import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/session-auth';
import {
  enrollTrial,
  listTrialSessions,
  getGuardianDraftReview,
} from '@/lib/trial-store';

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('{{')) return undefined;
  return trimmed;
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('{{')) return undefined;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : undefined;
  }
  return undefined;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tool: string }> },
) {
  const sessionToken = request.headers.get('x-demo-session');
  const session = verifySessionToken(sessionToken);
  if (!session) {
    return NextResponse.json(
      { ok: false, status: 'unauthorized', error: 'Invalid or missing X-Demo-Session.' },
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

  const { tool } = await context.params;

  switch (tool) {
    case 'list_trial_sessions': {
      const result = listTrialSessions({
        playerAge: parseOptionalNumber(body.playerAge),
        dateFrom: cleanOptionalString(body.dateFrom),
        dateTo: cleanOptionalString(body.dateTo),
        dayPreference: cleanOptionalString(body.dayPreference),
      });
      return NextResponse.json(result, { status: 200 });
    }

    case 'get_guardian_draft': {
      const draft = getGuardianDraftReview(
        session.participantId,
        cleanOptionalString(body.sessionId) ?? '',
      );
      return NextResponse.json(
        draft
          ? { ok: true, source: 'sandbox', ...draft }
          : { ok: false, status: 'draft_required', error: 'Complete the browser intake form first.' },
        { status: draft ? 200 : 404 },
      );
    }

    case 'enroll_trial': {
      const result = enrollTrial({
        participantId: session.participantId,
        sessionId: cleanOptionalString(body.sessionId) ?? '',
        guardianDraftId: cleanOptionalString(body.guardianDraftId) ?? '',
        draftRevision: parseOptionalNumber(body.draftRevision) ?? Number.NaN,
        confirmationId: cleanOptionalString(body.confirmationId) ?? '',
      });
      if (result.ok) {
        const { enrollment } = result;
        return NextResponse.json({
          ok: true,
          source: result.source,
          idempotentReplay: result.idempotentReplay,
          session: result.session,
          enrollment: {
            enrollmentId: enrollment.enrollmentId,
            venue: enrollment.venue,
            feeUsd: enrollment.feeUsd,
            crmFollowUpStatus: enrollment.crmFollowUpStatus,
            preparationChecklist: enrollment.preparationChecklist,
          },
        });
      }
      return NextResponse.json(result, {
        status: result.ok ? 200 : result.httpStatus,
      });
    }

    default:
      return NextResponse.json(
        { ok: false, status: 'unknown_tool', error: `Unknown tool: ${tool}` },
        { status: 404 },
      );
  }
}
