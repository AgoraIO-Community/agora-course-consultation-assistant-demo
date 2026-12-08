import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';
import { verifySessionToken } from '../lib/session-auth';

async function main() {
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.deepEqual(
    getScenarioTools({
      baseUrl: 'http://localhost:3000',
      channelName: 'ch',
      requesterId: 'u1',
    }),
    [],
  );
  assert.match(getScenarioPrompt(), /conversation-only|No external tools/);
  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(landing, /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/);

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

  const httpsTools = getScenarioTools({
    baseUrl: 'https://demo.example.test/',
    channelName: 'trial-channel',
    requesterId: 'voice-user',
  });
  assert.deepEqual(
    httpsTools.map((tool) => tool.function.name),
    ['list_trial_sessions', 'get_guardian_draft', 'enroll_trial'],
  );
  for (const tool of httpsTools) {
    assert.equal(tool.type, 'function');
    assert.equal(tool.server.method, 'POST');
    assert.ok(tool.server.url.startsWith('https://demo.example.test/api/tools/'));
    const headers = tool.server.headers ?? {};
    for (const value of Object.values(headers)) {
      assert.doesNotMatch(value, /\{\{args\./);
    }
    const claims = verifySessionToken(headers['X-Demo-Session']);
    assert.equal(claims?.channelName, 'trial-channel');
    assert.equal(claims?.participantId, 'voice-user');
    assert.equal(tool.server.body?.toolCallId, '{{tool_call_id}}');
  }

  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalLegacyOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalToolBaseUrl = process.env.SCENARIO_TOOL_BASE_URL;
  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;
  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return { start: async () => { starts += 1; return 'test-agent-id'; } };
  }) as unknown as typeof Agent.prototype.createSession;
  try {
    // 1. Plain http://localhost fallback (ignores legacy TOP_TEN_SCENARIO_TOOL_BASE_URL).
    delete process.env.SCENARIO_TOOL_BASE_URL;
    for (const origin of [undefined, 'https://legacy-tools.example.test']) {
      if (origin) process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = origin;
      else delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-only-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200, 'A voice conversation must start on localhost: ' + JSON.stringify(result));
      assert.equal(result.agent_id, 'test-agent-id');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.equal(actual.fillerWords, undefined);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, ['voice-user']);
      assert.equal(actual.instructions, getScenarioPrompt(config.id));
    }

    // 2. HTTPS tool activation via SCENARIO_TOOL_BASE_URL only.
    delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    for (const scenario of [
      { url: 'http://localhost/api/invite-agent', envBase: 'https://tunnel.example.test' },
      { url: 'https://prod.example.test/api/invite-agent', envBase: undefined },
    ]) {
      if (scenario.envBase) process.env.SCENARIO_TOOL_BASE_URL = scenario.envBase;
      else delete process.env.SCENARIO_TOOL_BASE_URL;

      const response = await POST(new NextRequest(scenario.url, {
        method: 'POST',
        body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'https-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200);
      assert.equal(result.agent_id, 'test-agent-id');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, Boolean(scenario.envBase));
      assert.equal(actual.llm?.tools?.length ?? 0, scenario.envBase ? 3 : 0);
      if (scenario.envBase) {
        assert.equal(actual.fillerWords?.enable, true);
        assert.equal(actual.fillerWords?.trigger?.mode, 'fixed_time');
        assert.equal(actual.fillerWords?.trigger?.fixed_time_config?.response_wait_ms, 1500);
        assert.match(actual.instructions ?? '', /# Sandbox tool boundary/);
      }
    }
    assert.equal(starts, 4);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalLegacyOrigin === undefined) delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    else process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalLegacyOrigin;
    if (originalToolBaseUrl === undefined) delete process.env.SCENARIO_TOOL_BASE_URL;
    else process.env.SCENARIO_TOOL_BASE_URL = originalToolBaseUrl;
  }
  console.log('Localhost fallback and HTTPS tool activation checks passed: ' + config.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
