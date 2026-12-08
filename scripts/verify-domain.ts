import { workspaceSessionCookie } from '../lib/workspace-session';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { closeSandboxDb } from '../lib/sandbox-db';
import { SCENARIO_KNOWLEDGE } from '../lib/scenario-knowledge';
import { createSessionToken } from '../lib/session-auth';
import { setSessionRemainingSeats } from '../lib/trial-store';

async function saveWorkspaceDraft(participantId: string, draft: Record<string, unknown>) {
  const { POST } = await import('../app/api/workspace/route');
  const response = await POST(new NextRequest('http://localhost/api/workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: workspaceSessionCookie(participantId) },
    body: JSON.stringify({ action: 'save_draft', ...draft }),
  }));
  const json = await response.json() as Record<string, unknown>;
  return { status: response.status, json };
}

async function invokeTool(
  tool: string,
  body: Record<string, unknown>,
  token?: string,
) {
  const { POST } = await import('../app/api/tools/[tool]/route');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['X-Demo-Session'] = token;
  }
  const request = new NextRequest(`http://localhost/api/tools/${tool}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ tool }) });
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json };
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'basketball-domain-'));
  const tempDbPath = path.join(tempDir, 'domain-test.sqlite');
  const originalDbPath = process.env.SCENARIO_DB_PATH;
  const originalSecret = process.env.NEXT_AGORA_APP_CERTIFICATE;

  process.env.SCENARIO_DB_PATH = tempDbPath;
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'test-certificate-for-domain-verify';

  try {
    const tokenA = createSessionToken({
      channelName: 'domain-verify-ch',
      participantId: 'parent-a',
    });
    const tokenB = createSessionToken({
      channelName: 'domain-verify-ch',
      participantId: 'parent-b',
    });

    // 0. Unauthorized tool calls must fail with 401.
    const unauth = await invokeTool('list_trial_sessions', { playerAge: 10 });
    assert.equal(unauth.status, 401);
    const badToken = await invokeTool(
      'list_trial_sessions',
      { playerAge: 10 },
      'tampered.token',
    );
    assert.equal(badToken.status, 401);

    // 1. Eligible discovery for age 10 returns open weekend sessions.
    const eligibleList = await invokeTool(
      'list_trial_sessions',
      { playerAge: 10 },
      tokenA,
    );
    assert.equal(eligibleList.status, 200);
    assert.equal(eligibleList.json.eligible, true);
    const enrollable = eligibleList.json.enrollableSessions as Array<{
      sessionId: string;
      remainingSeats: number;
      feeUsd: number;
    }>;
    assert.ok(enrollable.length >= 2, 'Expected multiple open weekend sessions');
    assert.equal(enrollable[0].feeUsd, 25);
    const targetSessionId = enrollable[0].sessionId;

    // 2. Ineligible ages (6 and 14) must return eligible: false, empty enrollableSessions,
    //    and direct draft/enrollment calls must reject ineligible ages.
    const { GET: getWorkspace } = await import('../app/api/workspace/route');
    for (const badAge of [6, 14]) {
      const listRes = await invokeTool(
        'list_trial_sessions',
        { playerAge: badAge },
        tokenA,
      );
      assert.equal(listRes.status, 200);
      assert.equal(listRes.json.eligible, false);
      assert.deepEqual(listRes.json.enrollableSessions, []);

      const wsRes = await getWorkspace(
        new NextRequest(
          `http://localhost/api/workspace?participantId=parent-a&playerAge=${badAge}`,
        ),
      );
      const wsJson = (await wsRes.json()) as {
        eligibility: { eligible: boolean };
        enrollableSessions: unknown[];
      };
      assert.equal(wsJson.eligibility.eligible, false);
      assert.deepEqual(wsJson.enrollableSessions, []);

      const badDraft = await saveWorkspaceDraft('parent-a', {
          sessionId: targetSessionId,
          playerAge: badAge,
          playerFirstName: 'Sam',
          guardianName: 'Alex Parent',
          guardianPhoneOrEmail: 'alex@example.test',
        });
      assert.equal(badDraft.status, 400);
      assert.equal(badDraft.json.ok, false);
      assert.equal(badDraft.json.status, 'ineligible_age');
    }

    const rejectedDirectEnroll = await invokeTool(
      'enroll_trial',
      {
        sessionId: targetSessionId,
        guardianDraftId: 'GRD-DOESNOTEXIST',
        draftRevision: 1,
        confirmationId: 'CNF-BAD-AGE',
      },
      tokenA,
    );
    assert.equal(rejectedDirectEnroll.status, 404);
    assert.equal(rejectedDirectEnroll.json.ok, false);

    // 3. Simultaneous last-seat contention: reduce target session to 1 seat,
    //    create drafts for parent-a and parent-b, test cross-owner 403, then race enroll_trial.
    setSessionRemainingSeats(targetSessionId, 1);

    const draftA = await saveWorkspaceDraft('parent-a', {
        sessionId: targetSessionId,
        playerAge: 9,
        playerFirstName: 'Maya',
        guardianName: 'Jordan Lee',
        guardianPhoneOrEmail: 'jordan@example.test',
        crmFollowUpOptIn: false,
      });
    assert.equal(draftA.status, 200);
    assert.equal(draftA.json.ok, true);
    assert.equal(draftA.json.crmFollowUpOptIn, false);
    assert.ok(String(draftA.json.guardianDraftId).startsWith('GRD-'));

    const draftB = await saveWorkspaceDraft('parent-b', {
        sessionId: targetSessionId,
        playerAge: 11,
        playerFirstName: 'Leo',
        guardianName: 'Taylor Kim',
        guardianPhoneOrEmail: 'taylor@example.test',
        crmFollowUpOptIn: true,
      });
    assert.equal(draftB.status, 200);
    assert.equal(draftB.json.ok, true);
    assert.equal(draftB.json.crmFollowUpOptIn, true);

    const review = await invokeTool('get_guardian_draft', { sessionId: targetSessionId }, tokenA);
    assert.equal(review.status, 200);
    assert.equal(review.json.guardianDraftId, draftA.json.guardianDraftId);
    assert.equal(review.json.playerFirstName, undefined);
    assert.equal(review.json.guardianPhoneOrEmail, undefined);

    // Ownership enforcement: parent-b cannot enroll using parent-a's draft.
    const hijackAttempt = await invokeTool(
      'enroll_trial',
      {
        sessionId: targetSessionId,
        guardianDraftId: draftA.json.guardianDraftId,
        draftRevision: draftA.json.revision,
        confirmationId: 'CNF-HIJACK',
      },
      tokenB,
    );
    assert.equal(hijackAttempt.status, 403);
    assert.equal(hijackAttempt.json.status, 'forbidden');

    const [resA, resB] = await Promise.all([
      invokeTool(
        'enroll_trial',
        {
          sessionId: targetSessionId,
          guardianDraftId: draftA.json.guardianDraftId,
          draftRevision: draftA.json.revision,
          confirmationId: 'CNF-RACE-A',
        },
        tokenA,
      ),
      invokeTool(
        'enroll_trial',
        {
          sessionId: targetSessionId,
          guardianDraftId: draftB.json.guardianDraftId,
          draftRevision: draftB.json.revision,
          confirmationId: 'CNF-RACE-B',
        },
        tokenB,
      ),
    ]);

    const outcomes = [
      { pid: 'parent-a', token: tokenA, confId: 'CNF-RACE-A', res: resA },
      { pid: 'parent-b', token: tokenB, confId: 'CNF-RACE-B', res: resB },
    ];
    const winners = outcomes.filter((o) => o.res.status === 200);
    const losers = outcomes.filter((o) => o.res.status !== 200);

    assert.equal(winners.length, 1, 'Exactly one participant must win the last seat');
    assert.equal(losers.length, 1, 'Second participant must receive session_full');

    const winner = winners[0];
    const loser = losers[0];

    const winnerEnrollment = winner.res.json.enrollment as {
      enrollmentId: string;
      venue: string;
      preparationChecklist: string[];
      crmFollowUpStatus: string;
      feeUsd: number;
    };
    const winnerSession = winner.res.json.session as { remainingSeats: number };
    assert.ok(winnerEnrollment.enrollmentId.startsWith('ENR-'));
    assert.equal(winnerSession.remainingSeats, 0);
    assert.equal(winnerEnrollment.feeUsd, 25);
    assert.equal(winnerEnrollment.venue, SCENARIO_KNOWLEDGE.course.venue);
    assert.deepEqual(
      winnerEnrollment.preparationChecklist,
      [...SCENARIO_KNOWLEDGE.preparation.bring],
    );
    assert.equal(
      winnerEnrollment.crmFollowUpStatus,
      winner.pid === 'parent-a' ? 'not_requested' : 'consented_sandbox',
    );

    assert.equal(loser.res.status, 409);
    assert.equal(loser.res.json.ok, false);
    assert.equal(loser.res.json.status, 'session_full');
    assert.ok(
      Array.isArray(loser.res.json.alternativeSessions) &&
        loser.res.json.alternativeSessions.length > 0,
      'session_full must provide alternative open sessions',
    );

    // 4. Idempotent retry & reload consistency.
    const winnerDraft = winner.pid === 'parent-a' ? draftA : draftB;
    const replay = await invokeTool(
      'enroll_trial',
      {
        sessionId: targetSessionId,
        guardianDraftId: winnerDraft.json.guardianDraftId,
        draftRevision: winnerDraft.json.revision,
        confirmationId: winner.confId,
      },
      winner.token,
    );
    assert.equal(replay.status, 200);
    assert.equal(replay.json.idempotentReplay, true);
    assert.equal(
      (replay.json.enrollment as { enrollmentId: string }).enrollmentId,
      winnerEnrollment.enrollmentId,
    );
    assert.equal((replay.json.session as { remainingSeats: number }).remainingSeats, 0);

    const changedReplay = await invokeTool('enroll_trial', {
      sessionId: targetSessionId,
      guardianDraftId: winnerDraft.json.guardianDraftId,
      draftRevision: Number(winnerDraft.json.revision) + 1,
      confirmationId: winner.confId,
    }, winner.token);
    assert.equal(changedReplay.status, 409);
    assert.equal(changedReplay.json.status, 'confirmation_conflict');

    const reloadRes = await getWorkspace(
      new NextRequest(
        `http://localhost/api/workspace?participantId=${loser.pid}&playerAge=10`,
        { headers: { cookie: workspaceSessionCookie(winner.pid) } },
      ),
    );
    assert.equal(reloadRes.status, 200);
    const reloadJson = (await reloadRes.json()) as {
      source: string;
      enrollments: Array<{
        enrollmentId: string;
        preparationChecklist: string[];
        venue: string;
      }>;
      sessions: Array<{
        sessionId: string;
        remainingSeats: number;
        enrollable: boolean;
      }>;
    };
    assert.equal(reloadJson.source, 'sandbox');
    assert.equal(reloadJson.enrollments.length, 1);
    assert.equal(
      reloadJson.enrollments[0].enrollmentId,
      winnerEnrollment.enrollmentId,
    );
    assert.deepEqual(
      reloadJson.enrollments[0].preparationChecklist,
      [...SCENARIO_KNOWLEDGE.preparation.bring],
    );
    const reloadedTarget = reloadJson.sessions.find(
      (s) => s.sessionId === targetSessionId,
    );
    assert.equal(reloadedTarget?.remainingSeats, 0);
    assert.equal(reloadedTarget?.enrollable, false);

    console.log('Domain eligibility, capacity contention, idempotency, and workspace consistency checks passed.');
  } finally {
    closeSandboxDb(tempDbPath);
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (originalDbPath === undefined) delete process.env.SCENARIO_DB_PATH;
    else process.env.SCENARIO_DB_PATH = originalDbPath;
    if (originalSecret === undefined) delete process.env.NEXT_AGORA_APP_CERTIFICATE;
    else process.env.NEXT_AGORA_APP_CERTIFICATE = originalSecret;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
