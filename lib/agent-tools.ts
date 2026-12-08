import type { LlmTool } from 'agora-agents';
import { createSessionToken } from './session-auth';

export interface ScenarioToolsOptions {
  baseUrl?: string;
  channelName?: string;
  requesterId?: string;
  secret?: string;
}

/** Build Agora synchronous HTTP tools when an HTTPS origin and participant session are available. */
export function getScenarioTools(options?: ScenarioToolsOptions): LlmTool[] {
  const baseUrl = options?.baseUrl?.trim();
  const channelName = options?.channelName?.trim();
  const requesterId = options?.requesterId?.trim();

  if (
    !baseUrl ||
    !baseUrl.startsWith('https://') ||
    !channelName ||
    !requesterId
  ) {
    return [];
  }

  const normalizedOrigin = baseUrl.replace(/\/+$/, '');
  const sessionToken = createSessionToken({
    channelName,
    participantId: requesterId,
    secret: options?.secret,
  });

  const sharedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Demo-Session': sessionToken,
  };

  return [
    {
      type: 'function',
      function: {
        name: 'list_trial_sessions',
        description:
          'Check player age eligibility (ages 8–12 only) and query upcoming weekend basketball trial sessions with live sandbox seat counts.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            playerAge: {
              type: 'integer',
              description: 'Player age in years (must be 8 to 12 to be eligible).',
            },
            dateFrom: {
              type: 'string',
              description: 'Optional inclusive start date in YYYY-MM-DD format.',
            },
            dateTo: {
              type: 'string',
              description: 'Optional inclusive end date in YYYY-MM-DD format.',
            },
            dayPreference: {
              type: 'string',
              enum: ['Saturday', 'Sunday', 'either'],
              description: 'Optional weekend day preference.',
            },
          },
          required: ['playerAge'],
        },
      },
      server: {
        method: 'POST',
        url: `${normalizedOrigin}/api/tools/list_trial_sessions`,
        headers: sharedHeaders,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          playerAge: '{{args.playerAge}}',
          dateFrom: '{{args.dateFrom}}',
          dateTo: '{{args.dateTo}}',
          dayPreference: '{{args.dayPreference}}',
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_guardian_draft',
        description: 'Read review details for a sandbox draft prepared in the browser intake form.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            sessionId: {
              type: 'string',
              description: 'Exact sessionId returned by list_trial_sessions.',
            },
          },
          required: ['sessionId'],
        },
      },
      server: {
        method: 'POST',
        url: `${normalizedOrigin}/api/tools/get_guardian_draft`,
        headers: sharedHeaders,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          sessionId: '{{args.sessionId}}',
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'enroll_trial',
        description:
          'Confirm a sandbox trial enrollment atomically using a reviewed guardianDraftId, draftRevision, and unique confirmationId after explicit guardian confirmation.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            sessionId: {
              type: 'string',
              description: 'Exact sessionId matching the reviewed draft.',
            },
            guardianDraftId: {
              type: 'string',
              description: 'GRD-... draft ID returned by get_guardian_draft.',
            },
            draftRevision: {
              type: 'integer',
              description: 'Current revision integer from get_guardian_draft.',
            },
            confirmationId: {
              type: 'string',
              description:
                'Unique idempotency key for this confirmed enrollment attempt.',
            },
          },
          required: [
            'sessionId',
            'guardianDraftId',
            'draftRevision',
            'confirmationId',
          ],
        },
      },
      server: {
        method: 'POST',
        url: `${normalizedOrigin}/api/tools/enroll_trial`,
        headers: sharedHeaders,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          sessionId: '{{args.sessionId}}',
          guardianDraftId: '{{args.guardianDraftId}}',
          draftRevision: '{{args.draftRevision}}',
          confirmationId: '{{args.confirmationId}}',
        },
      },
    },
  ];
}
