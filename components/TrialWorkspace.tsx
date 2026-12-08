'use client';

import { ensureWorkspaceSession } from '@/lib/workspace-client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarCheck, CheckCircle2, Clock, MapPin, ShieldAlert, Users } from 'lucide-react';
import { Alert, AlertDescription } from './ui/alert';
import { Button } from './ui/button';

interface TrialSession {
  sessionId: string;
  sessionDate: string;
  dayName: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  utcOffset: string;
  remainingSeats: number;
  totalSeats: number;
  minAge: number;
  maxAge: number;
  feeUsd: number;
  venue: string;
  address: string;
  enrollable: boolean;
}

interface EnrollmentReceipt {
  enrollmentId: string;
  sessionId: string;
  sessionDate: string;
  dayName: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  utcOffset: string;
  playerAge: number;
  playerFirstName: string;
  guardianName: string;
  guardianPhoneOrEmail: string;
  feeUsd: number;
  venue: string;
  address: string;
  preparationChecklist: string[];
  providedEquipment: string;
  parentObservation: string;
  crmFollowUpStatus: 'consented_sandbox' | 'not_requested';
  createdAt: string;
}

interface WorkspaceResponse {
  ok: true;
  participantId: string;
  sandboxLabel: string;
  updatedAt: string;
  eligibility: {
    eligible: boolean | null;
    playerAge: number | null;
    minAge: number;
    maxAge: number;
    reason: string | null;
  };
  course: {
    title: string;
    location: string;
    minAge: number;
    maxAge: number;
    durationMinutes: number;
    trialFeeUsd: number;
    feePolicy: string;
    venue: string;
    address: string;
    timeZone: string;
  };
  lesson: Array<{ minutes: number; activity: string }>;
  preparation: {
    bring: string[];
    provided: string;
    parentObservation: string;
  };
  sessions: TrialSession[];
  enrollableSessions: TrialSession[];
  enrollments: EnrollmentReceipt[];
}

interface ReviewedDraft {
  guardianDraftId: string;
  revision: number;
  sessionId: string;
  playerAge: number;
  playerFirstName: string;
  guardianName: string;
  guardianPhoneOrEmail: string;
  crmFollowUpOptIn: boolean;
  feeUsd: number;
  venue: string;
  address: string;
  session: TrialSession;
  confirmationId: string;
}


export function TrialWorkspace({ active }: { active: boolean }) {
  const [playerAgeInput, setPlayerAgeInput] = useState<string>('10');
  const [dayPreference, setDayPreference] = useState<'either' | 'Saturday' | 'Sunday'>('either');
  const [workspace, setWorkspace] = useState<WorkspaceResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const [playerFirstName, setPlayerFirstName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhoneOrEmail, setGuardianPhoneOrEmail] = useState('');
  const [crmFollowUpOptIn, setCrmFollowUpOptIn] = useState(false);

  const [reviewedDraft, setReviewedDraft] = useState<ReviewedDraft | null>(null);
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [confirmingEnrollment, setConfirmingEnrollment] = useState(false);
  const [alternativeSessions, setAlternativeSessions] = useState<TrialSession[]>([]);

  const workspaceReadVersion = useRef(0);

  const loadWorkspace = useCallback(
    async (ageValue: string, dayPref: 'either' | 'Saturday' | 'Sunday', quiet = false) => {
      const requestVersion = ++workspaceReadVersion.current;
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (ageValue.trim() !== '') {
          params.set('playerAge', ageValue.trim());
        }
        if (dayPref !== 'either') {
          params.set('dayPreference', dayPref);
        }
        await ensureWorkspaceSession();
        const res = await fetch(`/api/workspace?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error('Could not load trial schedule.');
        }
        const data = (await res.json()) as WorkspaceResponse;
        if (requestVersion !== workspaceReadVersion.current) return;
        setWorkspace(data);
        if (!quiet) setActionError(null);
      } catch (error) {
        if (requestVersion !== workspaceReadVersion.current) return;
        if (quiet) return;
        setActionError(
          error instanceof Error ? error.message : 'Failed to load sandbox schedule.',
        );
      } finally {
        if (requestVersion === workspaceReadVersion.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadWorkspace(playerAgeInput, dayPreference);
  }, [playerAgeInput, dayPreference, loadWorkspace]);

  useEffect(() => {
    if (!active || submittingDraft || confirmingEnrollment) return;
    const timer = window.setInterval(() => {
      void loadWorkspace(playerAgeInput, dayPreference, true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active, confirmingEnrollment, dayPreference, loadWorkspace, playerAgeInput, submittingDraft]);

  const isEligible = workspace?.eligibility.eligible === true;

  // Clear selection/draft immediately if player age leaves the eligible band.
  useEffect(() => {
    if (!isEligible) {
      setSelectedSessionId(null);
      setReviewedDraft(null);
    }
  }, [isEligible]);

  const selectedSession =
    isEligible && selectedSessionId
      ? workspace?.enrollableSessions.find((s) => s.sessionId === selectedSessionId) ?? null
      : null;

  const handleSelectSession = (session: TrialSession) => {
    if (!isEligible || !session.enrollable) return;
    setSelectedSessionId(session.sessionId);
    setReviewedDraft(null);
    setAlternativeSessions([]);
    setActionError(null);
  };

  const handleSaveDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedSession || !isEligible) return;
    setSubmittingDraft(true);
    setActionError(null);
    setAlternativeSessions([]);

    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_draft',
          sessionId: selectedSession.sessionId,
          guardianDraftId: reviewedDraft?.guardianDraftId,
          playerAge: Number(playerAgeInput),
          playerFirstName,
          guardianName,
          guardianPhoneOrEmail,
          crmFollowUpOptIn,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        if (Array.isArray(result.alternativeSessions)) {
          setAlternativeSessions(result.alternativeSessions);
        }
        throw new Error(result.error || 'Could not save guardian intake draft.');
      }

      setReviewedDraft({
        guardianDraftId: result.guardianDraftId,
        revision: result.revision,
        sessionId: result.sessionId,
        playerAge: result.playerAge,
        playerFirstName: result.playerFirstName,
        guardianName: result.guardianName,
        guardianPhoneOrEmail: result.guardianPhoneOrEmail,
        crmFollowUpOptIn: Boolean(result.crmFollowUpOptIn),
        feeUsd: result.feeUsd,
        venue: result.venue,
        address: result.address,
        session: result.session,
        confirmationId:
          typeof window.crypto?.randomUUID === 'function'
            ? `CNF-${window.crypto.randomUUID().slice(0, 8).toUpperCase()}`
            : `CNF-${Date.now()}`,
      });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Unable to review guardian intake.',
      );
    } finally {
      setSubmittingDraft(false);
    }
  };

  const handleConfirmEnrollment = async () => {
    if (!reviewedDraft || confirmingEnrollment) return;
    setConfirmingEnrollment(true);
    setActionError(null);

    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'enroll',
          sessionId: reviewedDraft.sessionId,
          guardianDraftId: reviewedDraft.guardianDraftId,
          draftRevision: reviewedDraft.revision,
          confirmationId: reviewedDraft.confirmationId,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        if (result.status === 'session_full' && Array.isArray(result.alternativeSessions)) {
          setAlternativeSessions(result.alternativeSessions);
          setReviewedDraft(null);
        }
        throw new Error(result.error || 'Enrollment could not be completed.');
      }

      setReviewedDraft(null);
      setSelectedSessionId(null);
      setPlayerFirstName('');
      setGuardianName('');
      setGuardianPhoneOrEmail('');
      setCrmFollowUpOptIn(false);
      await loadWorkspace(playerAgeInput, dayPreference);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Enrollment failed.',
      );
      await loadWorkspace(playerAgeInput, dayPreference);
    } finally {
      setConfirmingEnrollment(false);
    }
  };

  const seatCountsById = new Map(
    (workspace?.sessions ?? []).map((s) => [s.sessionId, s.remainingSeats]),
  );

  return (
    <div className="trial-workspace" data-testid="trial-workspace">
      <div className="trial-header">
        <div>
          <span className="trial-sandbox-pill">
            {workspace?.sandboxLabel ?? 'Sandbox — simulated record'}
          </span>
          <h2>Weekend trial schedule &amp; enrollment</h2>
          <p className="trial-subtitle">
            {workspace
              ? `${workspace.course.title} · Ages ${workspace.course.minAge}–${workspace.course.maxAge} · $${workspace.course.trialFeeUsd} trial fee · ${workspace.course.venue}`
              : 'Loading weekend trial schedule…'}
          </p>
        </div>
      </div>

      <div className="trial-controls" role="region" aria-label="Eligibility and day filter">
        <label className="trial-age-field">
          <span>Player age (years)</span>
          <input
            type="number"
            min={4}
            max={17}
            step={1}
            inputMode="numeric"
            value={playerAgeInput}
            onChange={(event) => setPlayerAgeInput(event.target.value)}
            aria-label="Player age"
          />
        </label>

        <div className="trial-day-filters" role="group" aria-label="Weekend day filter">
          {(['either', 'Saturday', 'Sunday'] as const).map((day) => (
            <Button
              key={day}
              type="button"
              size="sm"
              variant={dayPreference === day ? 'default' : 'outline'}
              onClick={() => setDayPreference(day)}
            >
              {day === 'either' ? 'All weekends' : day}
            </Button>
          ))}
        </div>
      </div>

      {workspace && workspace.eligibility.eligible === false && (
        <Alert className="trial-alert" role="status">
          <ShieldAlert className="h-4 w-4" />
          <AlertDescription>
            <strong>Not eligible for this beginner trial:</strong>{' '}
            {workspace.eligibility.reason} Enrollment actions are hidden for ages outside{' '}
            {workspace.course.minAge}–{workspace.course.maxAge}.
          </AlertDescription>
        </Alert>
      )}

      {workspace && workspace.eligibility.eligible === null && (
        <Alert className="trial-alert" role="status">
          <AlertDescription>{workspace.eligibility.reason}</AlertDescription>
        </Alert>
      )}

      {actionError && (
        <Alert variant="destructive" className="trial-alert" role="alert">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {alternativeSessions.length > 0 && isEligible && (
        <div className="trial-alternatives" role="status">
          <p>That session is full. Open alternative weekend sessions:</p>
          <div className="trial-alternative-buttons">
            {alternativeSessions.map((alt) => (
              <Button
                key={alt.sessionId}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSession(alt)}
              >
                {alt.dayName} {alt.sessionDate} ({alt.remainingSeats} left)
              </Button>
            ))}
          </div>
        </div>
      )}

      {isEligible && (
        <div className="trial-grid" aria-busy={loading}>
          {workspace?.sessions.map((session) => {
            const isSelected = selectedSessionId === session.sessionId;
            const isFull = session.remainingSeats < 1;
            return (
              <article
                key={session.sessionId}
                className={`trial-card ${isSelected ? 'trial-card-selected' : ''} ${isFull ? 'trial-card-full' : ''}`}
              >
                <div className="trial-card-top">
                  <div>
                    <span className="trial-day">{session.dayName}</span>
                    <h3>{session.sessionDate}</h3>
                  </div>
                  <span className={`trial-seat-badge ${isFull ? 'trial-seat-full' : ''}`}>
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {isFull
                      ? 'Full'
                      : `${session.remainingSeats} of ${session.totalSeats} seats left`}
                  </span>
                </div>

                <dl className="trial-card-meta">
                  <div>
                    <dt>
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Time
                    </dt>
                    <dd>
                      {session.startTime} – {session.endTime} ({session.timeZone},{' '}
                      {session.utcOffset})
                    </dd>
                  </div>
                  <div>
                    <dt>Age band &amp; fee</dt>
                    <dd>
                      Ages {session.minAge}–{session.maxAge} · ${session.feeUsd} trial fee
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Venue
                    </dt>
                    <dd>{session.venue}</dd>
                  </div>
                </dl>

                <div className="trial-card-actions">
                  {isFull ? (
                    <span className="trial-full-note">Session full</span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant={isSelected ? 'default' : 'outline'}
                      onClick={() => handleSelectSession(session)}
                    >
                      {isSelected ? 'Selected for intake' : 'Select session'}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {isEligible && selectedSession && !reviewedDraft && (
        <form className="trial-intake-card" onSubmit={handleSaveDraft}>
          <div className="trial-intake-header">
            <h3>
              Guardian intake — {selectedSession.dayName}, {selectedSession.sessionDate}
            </h3>
            <p>
              {selectedSession.startTime} – {selectedSession.endTime} ({selectedSession.timeZone},{' '}
              {selectedSession.utcOffset}) · Player age {playerAgeInput} · ${selectedSession.feeUsd}
            </p>
          </div>

          <div className="trial-form-grid">
            <label>
              <span>Player first name</span>
              <input
                type="text"
                required
                value={playerFirstName}
                onChange={(event) => setPlayerFirstName(event.target.value)}
                placeholder="e.g., Maya"
              />
            </label>
            <label>
              <span>Guardian name</span>
              <input
                type="text"
                required
                value={guardianName}
                onChange={(event) => setGuardianName(event.target.value)}
                placeholder="e.g., Jordan Lee"
              />
            </label>
            <label>
              <span>Guardian phone or email</span>
              <input
                type="text"
                required
                value={guardianPhoneOrEmail}
                onChange={(event) => setGuardianPhoneOrEmail(event.target.value)}
                placeholder="e.g., jordan@example.test"
              />
            </label>
          </div>

          <label className="trial-checkbox">
            <input
              type="checkbox"
              checked={crmFollowUpOptIn}
              onChange={(event) => setCrmFollowUpOptIn(event.target.checked)}
            />
            <span>
              Send follow-up class info (optional sandbox preference, separate from enrollment)
            </span>
          </label>

          <div className="trial-form-actions">
            <Button type="submit" disabled={submittingDraft}>
              {submittingDraft ? 'Saving draft…' : 'Review guardian intake'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSelectedSessionId(null)}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {isEligible && reviewedDraft && (
        <section className="trial-review-card" aria-label="Review trial enrollment">
          <div className="trial-intake-header">
            <span className="trial-sandbox-pill">
              Draft {reviewedDraft.guardianDraftId} (rev {reviewedDraft.revision})
            </span>
            <h3>Review &amp; confirm sandbox trial enrollment</h3>
          </div>

          <dl className="trial-review-list">
            <div>
              <dt>Player</dt>
              <dd>
                {reviewedDraft.playerFirstName} (Age {reviewedDraft.playerAge})
              </dd>
            </div>
            <div>
              <dt>Guardian &amp; contact</dt>
              <dd>
                {reviewedDraft.guardianName} · {reviewedDraft.guardianPhoneOrEmail}
              </dd>
            </div>
            <div>
              <dt>Session</dt>
              <dd>
                {reviewedDraft.session.dayName}, {reviewedDraft.session.sessionDate} ·{' '}
                {reviewedDraft.session.startTime} – {reviewedDraft.session.endTime} (
                {reviewedDraft.session.timeZone}, {reviewedDraft.session.utcOffset})
              </dd>
            </div>
            <div>
              <dt>Venue &amp; sandbox fee</dt>
              <dd>
                {reviewedDraft.venue} · ${reviewedDraft.feeUsd} (simulated only, no real charge)
              </dd>
            </div>
            <div>
              <dt>Follow-up class info</dt>
              <dd>
                {reviewedDraft.crmFollowUpOptIn
                  ? 'Opted in (sandbox only)'
                  : 'Not requested'}
              </dd>
            </div>
          </dl>

          <div className="trial-form-actions">
            <Button
              type="button"
              disabled={confirmingEnrollment}
              onClick={handleConfirmEnrollment}
            >
              <CalendarCheck className="h-4 w-4" data-icon="inline-start" />
              {confirmingEnrollment
                ? 'Confirming…'
                : 'Confirm $25 trial enrollment (Sandbox)'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={confirmingEnrollment}
              onClick={() => setReviewedDraft(null)}
            >
              Edit intake
            </Button>
          </div>
        </section>
      )}

      {workspace && workspace.enrollments.length > 0 && (
        <section className="trial-receipts" aria-label="Confirmed sandbox enrollments">
          <h3>Confirmed sandbox receipts</h3>
          <div className="trial-receipt-grid">
            {workspace.enrollments.map((receipt) => {
              const liveSeats = seatCountsById.get(receipt.sessionId);
              return (
                <article key={receipt.enrollmentId} className="trial-receipt-card">
                  <div className="trial-receipt-top">
                    <span className="trial-receipt-badge">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Sandbox · {receipt.enrollmentId}
                    </span>
                    <span className="trial-receipt-fee">${receipt.feeUsd} trial</span>
                  </div>

                  <h4>
                    {receipt.playerFirstName} (Age {receipt.playerAge}) — {receipt.dayName},{' '}
                    {receipt.sessionDate}
                  </h4>
                  <p className="trial-receipt-time">
                    {receipt.startTime} – {receipt.endTime} ({receipt.timeZone},{' '}
                    {receipt.utcOffset})
                    {typeof liveSeats === 'number'
                      ? ` · ${liveSeats} seat${liveSeats === 1 ? '' : 's'} remaining`
                      : ''}
                  </p>
                  <p className="trial-receipt-venue">
                    <strong>{receipt.venue}</strong> — {receipt.address}
                  </p>

                  <div className="trial-checklist">
                    <strong>Arrival &amp; preparation checklist</strong>
                    <ul>
                      {receipt.preparationChecklist.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <p className="trial-receipt-note">
                      {receipt.providedEquipment} {receipt.parentObservation}
                    </p>
                  </div>

                  <p className="trial-receipt-followup">
                    Guardian: {receipt.guardianName} ({receipt.guardianPhoneOrEmail}) ·
                    Follow-up preference:{' '}
                    {receipt.crmFollowUpStatus === 'consented_sandbox'
                      ? 'Follow-up info opted in (sandbox)'
                      : 'No follow-up requested'}
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
