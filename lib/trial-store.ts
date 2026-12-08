import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSandboxDb, runInTransaction } from './sandbox-db';
import { SCENARIO_KNOWLEDGE, getScenarioKnowledge } from './scenario-knowledge';

export const SANDBOX_LABEL = 'Sandbox — simulated record';

export interface SandboxEnvelope {
  source: 'sandbox';
  sandboxLabel: string;
  updatedAt: string;
}

export interface TrialSessionRecord {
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

export interface GuardianDraftRecord {
  guardianDraftId: string;
  participantId: string;
  sessionId: string;
  playerAge: number;
  playerFirstName: string;
  guardianName: string;
  guardianPhoneOrEmail: string;
  crmFollowUpOptIn: boolean;
  revision: number;
  updatedAt: string;
}

export interface EnrollmentReceipt {
  enrollmentId: string;
  participantId: string;
  confirmationId: string;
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

export interface ListTrialSessionsInput {
  playerAge?: number | null;
  dateFrom?: string;
  dateTo?: string;
  dayPreference?: string;
}

export interface ListTrialSessionsResult extends SandboxEnvelope {
  ok: true;
  eligible: boolean | null;
  playerAge: number | null;
  minAge: number;
  maxAge: number;
  eligibilityReason: string | null;
  enrollableSessions: TrialSessionRecord[];
  sessions: TrialSessionRecord[];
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
}

export interface SaveGuardianDraftInput {
  participantId: string;
  sessionId: string;
  guardianDraftId?: string;
  playerAge: number;
  playerFirstName: string;
  guardianName: string;
  guardianPhoneOrEmail: string;
  crmFollowUpOptIn?: boolean;
}

export type SaveGuardianDraftResult =
  | (SandboxEnvelope & {
      ok: true;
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
      session: TrialSessionRecord;
    })
  | (SandboxEnvelope & {
      ok: false;
      status:
        | 'invalid_input'
        | 'ineligible_age'
        | 'session_not_found'
        | 'session_full'
        | 'draft_not_found'
        | 'forbidden';
      httpStatus: 400 | 403 | 404 | 409;
      error: string;
      alternativeSessions?: TrialSessionRecord[];
    });

export interface EnrollTrialInput {
  participantId: string;
  sessionId: string;
  guardianDraftId: string;
  draftRevision: number;
  confirmationId: string;
}

export type EnrollTrialResult =
  | (SandboxEnvelope & {
      ok: true;
      idempotentReplay: boolean;
      enrollment: EnrollmentReceipt;
      session: TrialSessionRecord;
    })
  | (SandboxEnvelope & {
      ok: false;
      status:
        | 'invalid_input'
        | 'ineligible_age'
        | 'draft_not_found'
        | 'forbidden'
        | 'session_mismatch'
        | 'stale_draft'
        | 'confirmation_conflict'
        | 'duplicate_enrollment'
        | 'session_not_found'
        | 'session_full';
      httpStatus: 400 | 403 | 404 | 409;
      error: string;
      currentRevision?: number;
      alternativeSessions?: TrialSessionRecord[];
      existingEnrollment?: EnrollmentReceipt;
    });

export interface WorkspaceState extends SandboxEnvelope {
  ok: true;
  participantId: string;
  eligibility: {
    eligible: boolean | null;
    playerAge: number | null;
    minAge: number;
    maxAge: number;
    reason: string | null;
  };
  course: ListTrialSessionsResult['course'];
  lesson: Array<{ minutes: number; activity: string }>;
  preparation: {
    bring: string[];
    provided: string;
    parentObservation: string;
  };
  commonConcerns: typeof SCENARIO_KNOWLEDGE.commonConcerns;
  sessions: TrialSessionRecord[];
  enrollableSessions: TrialSessionRecord[];
  drafts: GuardianDraftRecord[];
  enrollments: EnrollmentReceipt[];
}

interface RawSessionRow {
  session_id: string;
  session_date: string;
  day_name: string;
  start_time: string;
  end_time: string;
  time_zone: string;
  utc_offset: string;
  remaining_seats: number;
  total_seats: number;
  min_age: number;
  max_age: number;
  fee_usd: number;
}

interface RawDraftRow {
  guardian_draft_id: string;
  participant_id: string;
  session_id: string;
  player_age: number;
  player_first_name: string;
  guardian_name: string;
  guardian_phone_or_email: string;
  crm_follow_up_opt_in: number;
  revision: number;
  updated_at: string;
}

interface RawEnrollmentRow {
  enrollment_id: string;
  participant_id: string;
  confirmation_id: string;
  session_id: string;
  guardian_draft_id: string;
  draft_revision: number;
  player_age: number;
  player_first_name: string;
  guardian_name: string;
  guardian_phone_or_email: string;
  fee_usd: number;
  venue: string;
  address: string;
  crm_follow_up_status: string;
  created_at: string;
  session_date: string;
  day_name: string;
  start_time: string;
  end_time: string;
  time_zone: string;
  utc_offset: string;
}

function envelope(): SandboxEnvelope {
  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: new Date().toISOString(),
  };
}

function getCurrentLocalDate(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function makeSessionId(date: string, day: string): string {
  return `TRIAL-${date}-${day.slice(0, 3).toUpperCase()}`;
}

function getCourseSummary(): ListTrialSessionsResult['course'] {
  const { course, timeZone } = SCENARIO_KNOWLEDGE;
  return {
    title: course.title,
    location: course.location,
    minAge: course.minAge,
    maxAge: course.maxAge,
    durationMinutes: course.durationMinutes,
    trialFeeUsd: course.trialFeeUsd,
    feePolicy: course.feePolicy,
    venue: course.venue,
    address: course.address,
    timeZone,
  };
}

function mapSessionRow(
  row: RawSessionRow,
  eligibleForAge: boolean,
): TrialSessionRecord {
  const remainingSeats = Number(row.remaining_seats);
  return {
    sessionId: row.session_id,
    sessionDate: row.session_date,
    dayName: row.day_name,
    startTime: row.start_time,
    endTime: row.end_time,
    timeZone: row.time_zone,
    utcOffset: row.utc_offset,
    remainingSeats,
    totalSeats: Number(row.total_seats),
    minAge: Number(row.min_age),
    maxAge: Number(row.max_age),
    feeUsd: Number(row.fee_usd),
    venue: SCENARIO_KNOWLEDGE.course.venue,
    address: SCENARIO_KNOWLEDGE.course.address,
    enrollable: eligibleForAge && remainingSeats > 0,
  };
}

function mapDraftRow(row: RawDraftRow): GuardianDraftRecord {
  return {
    guardianDraftId: row.guardian_draft_id,
    participantId: row.participant_id,
    sessionId: row.session_id,
    playerAge: Number(row.player_age),
    playerFirstName: row.player_first_name,
    guardianName: row.guardian_name,
    guardianPhoneOrEmail: row.guardian_phone_or_email,
    crmFollowUpOptIn: Boolean(row.crm_follow_up_opt_in),
    revision: Number(row.revision),
    updatedAt: row.updated_at,
  };
}

function mapEnrollmentRow(row: RawEnrollmentRow): EnrollmentReceipt {
  return {
    enrollmentId: row.enrollment_id,
    participantId: row.participant_id,
    confirmationId: row.confirmation_id,
    sessionId: row.session_id,
    sessionDate: row.session_date,
    dayName: row.day_name,
    startTime: row.start_time,
    endTime: row.end_time,
    timeZone: row.time_zone,
    utcOffset: row.utc_offset,
    playerAge: Number(row.player_age),
    playerFirstName: row.player_first_name,
    guardianName: row.guardian_name,
    guardianPhoneOrEmail: row.guardian_phone_or_email,
    feeUsd: Number(row.fee_usd),
    venue: row.venue,
    address: row.address,
    preparationChecklist: [...SCENARIO_KNOWLEDGE.preparation.bring],
    providedEquipment: SCENARIO_KNOWLEDGE.preparation.provided,
    parentObservation: SCENARIO_KNOWLEDGE.preparation.parentObservation,
    crmFollowUpStatus:
      row.crm_follow_up_status === 'consented_sandbox'
        ? 'consented_sandbox'
        : 'not_requested',
    createdAt: row.created_at,
  };
}

function ensureInitialized(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trial_sessions (
      session_id TEXT PRIMARY KEY,
      session_date TEXT NOT NULL,
      day_name TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      utc_offset TEXT NOT NULL,
      remaining_seats INTEGER NOT NULL CHECK (remaining_seats >= 0),
      total_seats INTEGER NOT NULL CHECK (total_seats >= 0),
      min_age INTEGER NOT NULL,
      max_age INTEGER NOT NULL,
      fee_usd INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guardian_drafts (
      guardian_draft_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      session_id TEXT NOT NULL REFERENCES trial_sessions(session_id),
      player_age INTEGER NOT NULL,
      player_first_name TEXT NOT NULL,
      guardian_name TEXT NOT NULL,
      guardian_phone_or_email TEXT NOT NULL,
      crm_follow_up_opt_in INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_guardian_drafts_participant
      ON guardian_drafts(participant_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS trial_enrollments (
      enrollment_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      confirmation_id TEXT NOT NULL,
      session_id TEXT NOT NULL REFERENCES trial_sessions(session_id),
      guardian_draft_id TEXT NOT NULL REFERENCES guardian_drafts(guardian_draft_id),
      draft_revision INTEGER NOT NULL,
      player_age INTEGER NOT NULL,
      player_first_name TEXT NOT NULL,
      player_first_name_norm TEXT NOT NULL,
      guardian_name TEXT NOT NULL,
      guardian_phone_or_email TEXT NOT NULL,
      fee_usd INTEGER NOT NULL,
      venue TEXT NOT NULL,
      address TEXT NOT NULL,
      crm_follow_up_status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(participant_id, confirmation_id),
      UNIQUE(participant_id, session_id, player_first_name_norm)
    );

    CREATE INDEX IF NOT EXISTS idx_trial_enrollments_participant
      ON trial_enrollments(participant_id, created_at DESC);
  `);

  const knowledge = getScenarioKnowledge();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO trial_sessions (
      session_id, session_date, day_name, start_time, end_time,
      time_zone, utc_offset, remaining_seats, total_seats,
      min_age, max_age, fee_usd
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  runInTransaction(db, () => {
    for (const slot of knowledge.demoSessions) {
      insert.run(
        makeSessionId(slot.date, slot.day),
        slot.date,
        slot.day,
        slot.start,
        slot.end,
        slot.timeZone,
        slot.offset,
        slot.initialDemoSeats,
        slot.initialDemoSeats,
        knowledge.course.minAge,
        knowledge.course.maxAge,
        knowledge.course.trialFeeUsd,
      );
    }
  });
}

function queryUpcomingSessionRows(
  db: DatabaseSync,
  filters: { dateFrom?: string; dateTo?: string; dayPreference?: string } = {},
): RawSessionRow[] {
  const todayLocal = getCurrentLocalDate(SCENARIO_KNOWLEDGE.timeZone);
  const clauses: string[] = ['session_date > ?'];
  const params: Array<string | number> = [todayLocal];

  if (filters.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(filters.dateFrom)) {
    clauses.push('session_date >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(filters.dateTo)) {
    clauses.push('session_date <= ?');
    params.push(filters.dateTo);
  }

  const normalizedDay = filters.dayPreference?.trim().toLowerCase();
  if (normalizedDay === 'saturday' || normalizedDay === 'sunday') {
    clauses.push('LOWER(day_name) = ?');
    params.push(normalizedDay);
  }

  return db
    .prepare(
      `SELECT session_id, session_date, day_name, start_time, end_time,
              time_zone, utc_offset, remaining_seats, total_seats,
              min_age, max_age, fee_usd
         FROM trial_sessions
        WHERE ${clauses.join(' AND ')}
        ORDER BY session_date ASC, start_time ASC`,
    )
    .all(...params) as unknown as RawSessionRow[];
}

function queryAlternativeSessions(
  db: DatabaseSync,
  excludeSessionId: string,
): TrialSessionRecord[] {
  const todayLocal = getCurrentLocalDate(SCENARIO_KNOWLEDGE.timeZone);
  const rows = db
    .prepare(
      `SELECT session_id, session_date, day_name, start_time, end_time,
              time_zone, utc_offset, remaining_seats, total_seats,
              min_age, max_age, fee_usd
         FROM trial_sessions
        WHERE session_date > ?
          AND session_id != ?
          AND remaining_seats > 0
        ORDER BY session_date ASC, start_time ASC`,
    )
    .all(todayLocal, excludeSessionId) as unknown as RawSessionRow[];
  return rows.map((row) => mapSessionRow(row, true));
}

function checkPlayerEligibility(playerAge: unknown): {
  checked: boolean;
  eligible: boolean | null;
  ageNumber: number | null;
  reason: string | null;
} {
  const { minAge, maxAge } = SCENARIO_KNOWLEDGE.course;
  if (playerAge === undefined || playerAge === null || playerAge === '') {
    return {
      checked: false,
      eligible: null,
      ageNumber: null,
      reason: `Enter a player age between ${minAge} and ${maxAge} to check enrollment eligibility.`,
    };
  }
  const parsed = Number(playerAge);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    return {
      checked: true,
      eligible: false,
      ageNumber: Number.isFinite(parsed) ? parsed : null,
      reason: `Player age must be a whole number. Only ages ${minAge} through ${maxAge} are eligible for the ${SCENARIO_KNOWLEDGE.course.title}.`,
    };
  }
  if (parsed < minAge || parsed > maxAge) {
    return {
      checked: true,
      eligible: false,
      ageNumber: parsed,
      reason: `Age ${parsed} is outside the ${minAge}–${maxAge} age band. ${SCENARIO_KNOWLEDGE.commonConcerns.outsideAgeRange}`,
    };
  }
  return {
    checked: true,
    eligible: true,
    ageNumber: parsed,
    reason: null,
  };
}

/** List upcoming weekend trial sessions and enforce ages 8-12 eligibility. */
export function listTrialSessions(
  input: ListTrialSessionsInput = {},
): ListTrialSessionsResult {
  const db = getSandboxDb();
  ensureInitialized(db);

  const { minAge, maxAge } = SCENARIO_KNOWLEDGE.course;
  const eligibility = checkPlayerEligibility(input.playerAge);
  const course = getCourseSummary();

  if (eligibility.eligible === false) {
    return {
      ok: true,
      eligible: false,
      playerAge: eligibility.ageNumber,
      minAge,
      maxAge,
      eligibilityReason: eligibility.reason,
      enrollableSessions: [],
      sessions: [],
      course,
      ...envelope(),
    };
  }

  const rows = queryUpcomingSessionRows(db, {
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    dayPreference: input.dayPreference,
  });

  const isEligible = eligibility.eligible === true;
  const sessions = rows.map((row) => mapSessionRow(row, isEligible));
  const enrollableSessions = isEligible
    ? sessions.filter((session) => session.enrollable)
    : [];

  return {
    ok: true,
    eligible: eligibility.eligible,
    playerAge: eligibility.ageNumber,
    minAge,
    maxAge,
    eligibilityReason: eligibility.reason,
    enrollableSessions,
    sessions,
    course,
    ...envelope(),
  };
}

/** Create or update a reviewable guardian intake draft after verifying age 8-12 and session existence. */
export function saveGuardianDraft(
  input: SaveGuardianDraftInput,
): SaveGuardianDraftResult {
  const db = getSandboxDb();
  ensureInitialized(db);

  const participantId = input.participantId?.trim();
  const sessionId = input.sessionId?.trim();
  const playerFirstName = input.playerFirstName?.trim();
  const guardianName = input.guardianName?.trim();
  const guardianPhoneOrEmail = input.guardianPhoneOrEmail?.trim();
  const guardianDraftId = input.guardianDraftId?.trim();

  if (
    !participantId ||
    !sessionId ||
    !playerFirstName ||
    !guardianName ||
    !guardianPhoneOrEmail
  ) {
    return {
      ok: false,
      status: 'invalid_input',
      httpStatus: 400,
      error:
        'participantId, sessionId, playerFirstName, guardianName, and guardianPhoneOrEmail are required.',
      ...envelope(),
    };
  }

  const eligibility = checkPlayerEligibility(input.playerAge);
  if (eligibility.eligible !== true || eligibility.ageNumber === null) {
    return {
      ok: false,
      status: 'ineligible_age',
      httpStatus: 400,
      error:
        eligibility.reason ??
        `Only ages ${SCENARIO_KNOWLEDGE.course.minAge} through ${SCENARIO_KNOWLEDGE.course.maxAge} are eligible.`,
      ...envelope(),
    };
  }
  const verifiedAge = eligibility.ageNumber;

  return runInTransaction(db, (): SaveGuardianDraftResult => {
    const sessionRow = db
      .prepare(
        `SELECT session_id, session_date, day_name, start_time, end_time,
                time_zone, utc_offset, remaining_seats, total_seats,
                min_age, max_age, fee_usd
           FROM trial_sessions
          WHERE session_id = ?`,
      )
      .get(sessionId) as unknown as RawSessionRow | undefined;

    if (!sessionRow) {
      return {
        ok: false,
        status: 'session_not_found',
        httpStatus: 404,
        error: `Trial session "${sessionId}" was not found.`,
        ...envelope(),
      };
    }

    if (Number(sessionRow.remaining_seats) < 1) {
      return {
        ok: false,
        status: 'session_full',
        httpStatus: 409,
        error: 'This trial session has no remaining seats.',
        alternativeSessions: queryAlternativeSessions(db, sessionId),
        ...envelope(),
      };
    }

    const nowIso = new Date().toISOString();
    const optInFlag = input.crmFollowUpOptIn ? 1 : 0;
    let draftId: string;
    let revision: number;

    if (guardianDraftId) {
      const existing = db
        .prepare(
          `SELECT guardian_draft_id, participant_id, revision
             FROM guardian_drafts
            WHERE guardian_draft_id = ?`,
        )
        .get(guardianDraftId) as
        | { guardian_draft_id: string; participant_id: string; revision: number }
        | undefined;

      if (!existing) {
        return {
          ok: false,
          status: 'draft_not_found',
          httpStatus: 404,
          error: `Guardian draft "${guardianDraftId}" was not found.`,
          ...envelope(),
        };
      }

      if (existing.participant_id !== participantId) {
        return {
          ok: false,
          status: 'forbidden',
          httpStatus: 403,
          error: 'Guardian draft belongs to a different participant.',
          ...envelope(),
        };
      }

      revision = Number(existing.revision) + 1;
      draftId = existing.guardian_draft_id;
      db.prepare(
        `UPDATE guardian_drafts
            SET session_id = ?,
                player_age = ?,
                player_first_name = ?,
                guardian_name = ?,
                guardian_phone_or_email = ?,
                crm_follow_up_opt_in = ?,
                revision = ?,
                updated_at = ?
          WHERE guardian_draft_id = ?`,
      ).run(
        sessionId,
        verifiedAge,
        playerFirstName,
        guardianName,
        guardianPhoneOrEmail,
        optInFlag,
        revision,
        nowIso,
        draftId,
      );
    } else {
      draftId = `GRD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      revision = 1;
      db.prepare(
        `INSERT INTO guardian_drafts (
          guardian_draft_id, participant_id, session_id, player_age,
          player_first_name, guardian_name, guardian_phone_or_email,
          crm_follow_up_opt_in, revision, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        draftId,
        participantId,
        sessionId,
        verifiedAge,
        playerFirstName,
        guardianName,
        guardianPhoneOrEmail,
        optInFlag,
        revision,
        nowIso,
      );
    }

    return {
      ok: true,
      guardianDraftId: draftId,
      revision,
      sessionId,
      playerAge: verifiedAge,
      playerFirstName,
      guardianName,
      guardianPhoneOrEmail,
      crmFollowUpOptIn: Boolean(optInFlag),
      feeUsd: Number(sessionRow.fee_usd),
      venue: SCENARIO_KNOWLEDGE.course.venue,
      address: SCENARIO_KNOWLEDGE.course.address,
      session: mapSessionRow(sessionRow, true),
      ...envelope(),
    };
  });
}

/** Atomically confirm a sandbox trial enrollment with idempotency and capacity control. */
export function enrollTrial(input: EnrollTrialInput): EnrollTrialResult {
  const db = getSandboxDb();
  ensureInitialized(db);

  const participantId = input.participantId?.trim();
  const sessionId = input.sessionId?.trim();
  const guardianDraftId = input.guardianDraftId?.trim();
  const confirmationId = input.confirmationId?.trim();
  const draftRevision = Number(input.draftRevision);

  if (
    !participantId ||
    !sessionId ||
    !guardianDraftId ||
    !confirmationId ||
    !Number.isInteger(draftRevision) ||
    draftRevision < 1
  ) {
    return {
      ok: false,
      status: 'invalid_input',
      httpStatus: 400,
      error:
        'participantId, sessionId, guardianDraftId, positive integer draftRevision, and confirmationId are required.',
      ...envelope(),
    };
  }

  return runInTransaction(db, (): EnrollTrialResult => {
    // 1. Idempotent replay check before touching seats or requiring fresh capacity.
    const existingByConfirmation = db
      .prepare(
        `SELECT e.*, s.session_date, s.day_name, s.start_time, s.end_time,
                s.time_zone, s.utc_offset
           FROM trial_enrollments e
           JOIN trial_sessions s ON s.session_id = e.session_id
          WHERE e.participant_id = ? AND e.confirmation_id = ?`,
      )
      .get(participantId, confirmationId) as unknown as RawEnrollmentRow | undefined;

    if (existingByConfirmation) {
      if (existingByConfirmation.session_id !== sessionId ||
          existingByConfirmation.guardian_draft_id !== guardianDraftId ||
          existingByConfirmation.draft_revision !== draftRevision) {
        return {
          ok: false,
          status: 'confirmation_conflict',
          httpStatus: 409,
          error: 'This confirmation belongs to a different enrollment request.',
          ...envelope(),
        };
      }
      const currentSession = db
        .prepare(
          `SELECT session_id, session_date, day_name, start_time, end_time,
                  time_zone, utc_offset, remaining_seats, total_seats,
                  min_age, max_age, fee_usd
             FROM trial_sessions
            WHERE session_id = ?`,
        )
        .get(existingByConfirmation.session_id) as unknown as RawSessionRow;

      return {
        ok: true,
        idempotentReplay: true,
        enrollment: mapEnrollmentRow(existingByConfirmation),
        session: mapSessionRow(currentSession, true),
        ...envelope(),
      };
    }

    // 2. Validate draft ownership, revision, session match, and age eligibility.
    const draft = db
      .prepare(
        `SELECT guardian_draft_id, participant_id, session_id, player_age,
                player_first_name, guardian_name, guardian_phone_or_email,
                crm_follow_up_opt_in, revision, updated_at
           FROM guardian_drafts
          WHERE guardian_draft_id = ?`,
      )
      .get(guardianDraftId) as unknown as RawDraftRow | undefined;

    if (!draft) {
      return {
        ok: false,
        status: 'draft_not_found',
        httpStatus: 404,
        error: `Guardian draft "${guardianDraftId}" was not found.`,
        ...envelope(),
      };
    }

    if (draft.participant_id !== participantId) {
      return {
        ok: false,
        status: 'forbidden',
        httpStatus: 403,
        error: 'Guardian draft does not belong to this participant.',
        ...envelope(),
      };
    }

    if (draft.session_id !== sessionId) {
      return {
        ok: false,
        status: 'session_mismatch',
        httpStatus: 400,
        error: 'Guardian draft is attached to a different trial session.',
        ...envelope(),
      };
    }

    if (Number(draft.revision) !== draftRevision) {
      return {
        ok: false,
        status: 'stale_draft',
        httpStatus: 409,
        error: `Guardian draft revision ${draftRevision} is stale; current revision is ${draft.revision}.`,
        currentRevision: Number(draft.revision),
        ...envelope(),
      };
    }

    const eligibility = checkPlayerEligibility(draft.player_age);
    if (eligibility.eligible !== true) {
      return {
        ok: false,
        status: 'ineligible_age',
        httpStatus: 400,
        error:
          eligibility.reason ??
          `Only ages ${SCENARIO_KNOWLEDGE.course.minAge} through ${SCENARIO_KNOWLEDGE.course.maxAge} are eligible.`,
        ...envelope(),
      };
    }

    // 3. Guard against duplicate enrollment for the same player and session.
    const playerFirstNameNorm = draft.player_first_name.trim().toLowerCase();
    const duplicate = db
      .prepare(
        `SELECT e.*, s.session_date, s.day_name, s.start_time, s.end_time,
                s.time_zone, s.utc_offset
           FROM trial_enrollments e
           JOIN trial_sessions s ON s.session_id = e.session_id
          WHERE e.participant_id = ?
            AND e.session_id = ?
            AND e.player_first_name_norm = ?`,
      )
      .get(participantId, sessionId, playerFirstNameNorm) as unknown as
      | RawEnrollmentRow
      | undefined;

    if (duplicate) {
      return {
        ok: false,
        status: 'duplicate_enrollment',
        httpStatus: 409,
        error: `${draft.player_first_name} is already enrolled in this trial session.`,
        existingEnrollment: mapEnrollmentRow(duplicate),
        ...envelope(),
      };
    }

    // 4. Verify session capacity >= 1 inside BEGIN IMMEDIATE.
    const sessionRow = db
      .prepare(
        `SELECT session_id, session_date, day_name, start_time, end_time,
                time_zone, utc_offset, remaining_seats, total_seats,
                min_age, max_age, fee_usd
           FROM trial_sessions
          WHERE session_id = ?`,
      )
      .get(sessionId) as unknown as RawSessionRow | undefined;

    if (!sessionRow) {
      return {
        ok: false,
        status: 'session_not_found',
        httpStatus: 404,
        error: `Trial session "${sessionId}" was not found.`,
        ...envelope(),
      };
    }

    if (Number(sessionRow.remaining_seats) < 1) {
      return {
        ok: false,
        status: 'session_full',
        httpStatus: 409,
        error: 'This trial session is full.',
        alternativeSessions: queryAlternativeSessions(db, sessionId),
        ...envelope(),
      };
    }

    // 5. Decrement seat atomically and insert the enrollment receipt.
    const updateResult = db
      .prepare(
        `UPDATE trial_sessions
            SET remaining_seats = remaining_seats - 1
          WHERE session_id = ? AND remaining_seats >= 1`,
      )
      .run(sessionId);

    if (Number(updateResult.changes) !== 1) {
      return {
        ok: false,
        status: 'session_full',
        httpStatus: 409,
        error: 'This trial session is full.',
        alternativeSessions: queryAlternativeSessions(db, sessionId),
        ...envelope(),
      };
    }

    const enrollmentId = `ENR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const crmFollowUpStatus = draft.crm_follow_up_opt_in
      ? 'consented_sandbox'
      : 'not_requested';
    const { venue, address } = SCENARIO_KNOWLEDGE.course;

    db.prepare(
      `INSERT INTO trial_enrollments (
        enrollment_id, participant_id, confirmation_id, session_id,
        guardian_draft_id, draft_revision, player_age, player_first_name,
        player_first_name_norm, guardian_name, guardian_phone_or_email,
        fee_usd, venue, address, crm_follow_up_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      enrollmentId,
      participantId,
      confirmationId,
      sessionId,
      draft.guardian_draft_id,
      draftRevision,
      Number(draft.player_age),
      draft.player_first_name,
      playerFirstNameNorm,
      draft.guardian_name,
      draft.guardian_phone_or_email,
      Number(sessionRow.fee_usd),
      venue,
      address,
      crmFollowUpStatus,
      createdAt,
    );

    const updatedSessionRow = db
      .prepare(
        `SELECT session_id, session_date, day_name, start_time, end_time,
                time_zone, utc_offset, remaining_seats, total_seats,
                min_age, max_age, fee_usd
           FROM trial_sessions
          WHERE session_id = ?`,
      )
      .get(sessionId) as unknown as RawSessionRow;

    const insertedRow = db
      .prepare(
        `SELECT e.*, s.session_date, s.day_name, s.start_time, s.end_time,
                s.time_zone, s.utc_offset
           FROM trial_enrollments e
           JOIN trial_sessions s ON s.session_id = e.session_id
          WHERE e.enrollment_id = ?`,
      )
      .get(enrollmentId) as unknown as RawEnrollmentRow;

    return {
      ok: true,
      idempotentReplay: false,
      enrollment: mapEnrollmentRow(insertedRow),
      session: mapSessionRow(updatedSessionRow, true),
      ...envelope(),
    };
  });
}

/** Read the latest browser intake revision without the player or guardian contact fields. */
export function getGuardianDraftReview(participantId: string, sessionId: string) {
  const db = getSandboxDb();
  ensureInitialized(db);

  const row = db.prepare(
    `SELECT guardian_draft_id, player_age, crm_follow_up_opt_in, revision
       FROM guardian_drafts
      WHERE participant_id = ? AND session_id = ?
      ORDER BY updated_at DESC, rowid DESC
      LIMIT 1`,
  ).get(participantId, sessionId) as Pick<RawDraftRow,
    'guardian_draft_id' | 'player_age' | 'crm_follow_up_opt_in' | 'revision'
  > | undefined;

  return row ? {
    guardianDraftId: row.guardian_draft_id,
    playerAge: row.player_age,
    crmFollowUpOptIn: Boolean(row.crm_follow_up_opt_in),
    revision: row.revision,
  } : null;
}

/** Read full workspace state (schedule, eligibility, drafts, and confirmed receipts) for a participant. */
export function getWorkspaceState(options: {
  participantId: string;
  playerAge?: number | null;
  dayPreference?: string;
}): WorkspaceState {
  const db = getSandboxDb();
  ensureInitialized(db);

  const participantId = options.participantId.trim() || 'browser-sandbox';
  const sessionList = listTrialSessions({
    playerAge: options.playerAge,
    dayPreference: options.dayPreference,
  });

  const draftRows = db
    .prepare(
      `SELECT guardian_draft_id, participant_id, session_id, player_age,
              player_first_name, guardian_name, guardian_phone_or_email,
              crm_follow_up_opt_in, revision, updated_at
         FROM guardian_drafts
        WHERE participant_id = ?
        ORDER BY updated_at DESC`,
    )
    .all(participantId) as unknown as RawDraftRow[];

  const enrollmentRows = db
    .prepare(
      `SELECT e.*, s.session_date, s.day_name, s.start_time, s.end_time,
              s.time_zone, s.utc_offset
         FROM trial_enrollments e
         JOIN trial_sessions s ON s.session_id = e.session_id
        WHERE e.participant_id = ?
        ORDER BY e.created_at DESC`,
    )
    .all(participantId) as unknown as RawEnrollmentRow[];

  return {
    ok: true,
    participantId,
    eligibility: {
      eligible: sessionList.eligible,
      playerAge: sessionList.playerAge,
      minAge: sessionList.minAge,
      maxAge: sessionList.maxAge,
      reason: sessionList.eligibilityReason,
    },
    course: sessionList.course,
    lesson: SCENARIO_KNOWLEDGE.lesson.map((item) => ({ ...item })),
    preparation: {
      bring: [...SCENARIO_KNOWLEDGE.preparation.bring],
      provided: SCENARIO_KNOWLEDGE.preparation.provided,
      parentObservation: SCENARIO_KNOWLEDGE.preparation.parentObservation,
    },
    commonConcerns: SCENARIO_KNOWLEDGE.commonConcerns,
    sessions: sessionList.sessions,
    enrollableSessions: sessionList.enrollableSessions,
    drafts: draftRows.map(mapDraftRow),
    enrollments: enrollmentRows.map(mapEnrollmentRow),
    ...envelope(),
  };
}

/** Adjust remaining seats for a session in isolated domain verification tests. */
export function setSessionRemainingSeats(
  sessionId: string,
  remainingSeats: number,
): void {
  const db = getSandboxDb();
  ensureInitialized(db);
  runInTransaction(db, () => {
    db.prepare(
      `UPDATE trial_sessions
          SET remaining_seats = ?
        WHERE session_id = ?`,
    ).run(Math.max(0, Math.floor(remainingSeats)), sessionId);
  });
}
