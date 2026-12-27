import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import {
  executeWithResilience,
  fetchWithResilience,
  getProviderMetrics,
  isCircuitOpen,
} from './aiResilience';

export type AiProviderId = 'gemini' | 'openai' | 'anthropic';

export type AiTaskKind =
  | 'drama_discovery'
  | 'episode_duration_extraction'
  | 'episode_identity_verification'
  | 'schedule_validation'
  | 'owner_command'
  | 'routine_classification'
  | 'conflict_resolution';

export interface AiProviderCapabilityProfile {
  textReasoning: boolean;
  structuredOutput: boolean;
  functionCalling: boolean;
  webSearchGrounding: boolean;
  metadataExtraction: boolean;
  longContextAnalysis: boolean;
  jsonValidation: boolean;
  multistepPlanning: boolean;
  researchSummarization: boolean;
  scheduleValidation: boolean;
}

export interface AiProviderStatus {
  id: AiProviderId;
  name: string;
  envVarsRequired: string[];
  configured: boolean;
  status: 'operational' | 'rate_limited' | 'degraded' | 'needs_credentials' | 'error';
  modelsAvailable: string[];
  defaultModel: string;
  capabilities: AiProviderCapabilityProfile;
  circuitState: 'closed' | 'open' | 'half_open';
  circuitOpenUntil: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  totalRequests: number;
  successRatePct: number | null;
  avgLatencyMs: number;
  notes: string;
}

export interface AiRoutingConfig {
  primaryProvider: AiProviderId;
  primaryModel: string;
  backupProvider: AiProviderId | 'none';
  backupModel: string;
  researchProvider: AiProviderId;
  researchModel: string;
  verificationProvider: AiProviderId | 'none';
  verificationModel: string;
  costPreference: 'balanced' | 'quality' | 'speed';
  autoRoutingEnabled: boolean;
  crossModelVerificationEnabled: boolean;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.resolve(DATA_DIR, 'ai-provider-config.json');

const DEFAULT_CONFIG: AiRoutingConfig = {
  primaryProvider: 'gemini',
  primaryModel: 'gemini-helium',
  backupProvider: 'openai',
  backupModel: 'gpt-4o-mini',
  researchProvider: 'gemini',
  researchModel: 'gemini-helium',
  verificationProvider: 'openai',
  verificationModel: 'gpt-4o-mini',
  costPreference: 'balanced',
  autoRoutingEnabled: true,
  crossModelVerificationEnabled: false,
  updatedAt: new Date().toISOString(),
};

export function loadAiRoutingConfig(): AiRoutingConfig {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<AiRoutingConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
      };
    }
  } catch {
    // ignore corrupt config
  }
  return { ...DEFAULT_CONFIG };
}

export function saveAiRoutingConfig(patch: Partial<AiRoutingConfig>): AiRoutingConfig {
  const cur = loadAiRoutingConfig();
  const validProviders: AiProviderId[] = ['gemini', 'openai', 'anthropic'];
  const next: AiRoutingConfig = {
    ...cur,
    primaryProvider:
      patch.primaryProvider && validProviders.includes(patch.primaryProvider)
        ? patch.primaryProvider
        : cur.primaryProvider,
    primaryModel:
      typeof patch.primaryModel === 'string' && patch.primaryModel.trim()
        ? patch.primaryModel.trim().slice(0, 80)
        : cur.primaryModel,
    backupProvider:
      patch.backupProvider === 'none' || (patch.backupProvider && validProviders.includes(patch.backupProvider))
        ? patch.backupProvider
        : cur.backupProvider,
    backupModel:
      typeof patch.backupModel === 'string' && patch.backupModel.trim()
        ? patch.backupModel.trim().slice(0, 80)
        : cur.backupModel,
    researchProvider:
      patch.researchProvider && validProviders.includes(patch.researchProvider)
        ? patch.researchProvider
        : cur.researchProvider,
    researchModel:
      typeof patch.researchModel === 'string' && patch.researchModel.trim()
        ? patch.researchModel.trim().slice(0, 80)
        : cur.researchModel,
    verificationProvider:
      patch.verificationProvider === 'none' ||
      (patch.verificationProvider && validProviders.includes(patch.verificationProvider))
        ? patch.verificationProvider
        : cur.verificationProvider,
    verificationModel:
      typeof patch.verificationModel === 'string' && patch.verificationModel.trim()
        ? patch.verificationModel.trim().slice(0, 80)
        : cur.verificationModel,
    costPreference:
      patch.costPreference === 'quality' || patch.costPreference === 'speed' || patch.costPreference === 'balanced'
        ? patch.costPreference
        : cur.costPreference,
    autoRoutingEnabled:
      typeof patch.autoRoutingEnabled === 'boolean' ? patch.autoRoutingEnabled : cur.autoRoutingEnabled,
    crossModelVerificationEnabled:
      typeof patch.crossModelVerificationEnabled === 'boolean'
        ? patch.crossModelVerificationEnabled
        : cur.crossModelVerificationEnabled,
    updatedAt: new Date().toISOString(),
  };
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_PATH);
  return next;
}

function buildProviderStatus(
  id: AiProviderId,
  name: string,
  envVarsRequired: string[],
  configured: boolean,
  modelsAvailable: string[],
  defaultModel: string,
  capabilities: AiProviderCapabilityProfile,
  baseNotes: string
): AiProviderStatus {
  const m = getProviderMetrics(`ai_${id}`);
  let status: AiProviderStatus['status'] = configured ? 'operational' : 'needs_credentials';
  if (configured) {
    if (m.circuitState === 'open') {
      status = m.lastErrorCategory === 'rate_limit' ? 'rate_limited' : 'degraded';
    } else if (m.consecutiveFailures >= 2) {
      status = 'degraded';
    } else if (m.lastErrorCategory === 'auth') {
      status = 'error';
    }
  }
  const successRatePct =
    m.totalRequests > 0 ? Math.round((m.successCount / m.totalRequests) * 100) : null;
  return {
    id,
    name,
    envVarsRequired,
    configured,
    status,
    modelsAvailable,
    defaultModel,
    capabilities,
    circuitState: m.circuitState,
    circuitOpenUntil: m.circuitOpenUntil,
    lastSuccessAt: m.lastSuccessAt,
    lastFailureAt: m.lastFailureAt,
    lastError: m.lastError,
    totalRequests: m.totalRequests,
    successRatePct,
    avgLatencyMs: m.avgLatencyMs,
    notes: configured
      ? status === 'rate_limited'
        ? `Configured, currently rate-limited / quota exhausted. ${baseNotes}`
        : baseNotes
      : `Missing server environment secret (${envVarsRequired.join(', ')}). Configure in Settings > Secrets.`,
  };
}

export function getAiProvidersStatus(): AiProviderStatus[] {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  return [
    buildProviderStatus(
      'gemini',
      'Google Gemini API',
      ['GEMINI_API_KEY'],
      hasGemini,
      ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      'gemini-helium',
      {
        textReasoning: true,
        structuredOutput: true,
        functionCalling: true,
        webSearchGrounding: true,
        metadataExtraction: true,
        longContextAnalysis: true,
        jsonValidation: true,
        multistepPlanning: true,
        researchSummarization: true,
        scheduleValidation: true,
      },
      'Server-side @google/genai Interactions API with Google Search grounding.'
    ),
    buildProviderStatus(
      'openai',
      'OpenAI API (ChatGPT models)',
      ['OPENAI_API_KEY'],
      hasOpenAi,
      ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
      'gpt-4o-mini',
      {
        textReasoning: true,
        structuredOutput: true,
        functionCalling: true,
        webSearchGrounding: false,
        metadataExtraction: true,
        longContextAnalysis: true,
        jsonValidation: true,
        multistepPlanning: true,
        researchSummarization: true,
        scheduleValidation: true,
      },
      'Requires a separate OpenAI API key with billing (consumer ChatGPT subscription does not include API access).'
    ),
    buildProviderStatus(
      'anthropic',
      'Anthropic API (Optional Extensible Slot)',
      ['ANTHROPIC_API_KEY'],
      hasAnthropic,
      ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
      'claude-3-5-haiku-latest',
      {
        textReasoning: true,
        structuredOutput: true,
        functionCalling: true,
        webSearchGrounding: false,
        metadataExtraction: true,
        longContextAnalysis: true,
        jsonValidation: true,
        multistepPlanning: true,
        researchSummarization: true,
        scheduleValidation: true,
      },
      'Optional third provider slot; activates automatically when ANTHROPIC_API_KEY is configured.'
    ),
  ];
}

function selectRouteForTask(taskKind: AiTaskKind): Array<{ provider: AiProviderId; model: string }> {
  const cfg = loadAiRoutingConfig();
  const statuses = new Map(getAiProvidersStatus().map((p) => [p.id, p]));
  const chain: Array<{ provider: AiProviderId; model: string }> = [];

  const pushIfUsable = (provider: AiProviderId | 'none', model: string) => {
    if (provider === 'none') return;
    if (!statuses.get(provider)?.configured) return;
    if (chain.some((c) => c.provider === provider && c.model === model)) return;
    chain.push({ provider, model });
  };

  if (taskKind === 'drama_discovery') {
    pushIfUsable(cfg.researchProvider, cfg.researchModel);
  } else if (taskKind === 'conflict_resolution' || taskKind === 'episode_identity_verification') {
    pushIfUsable(cfg.verificationProvider, cfg.verificationModel);
    pushIfUsable(cfg.primaryProvider, cfg.primaryModel);
  } else {
    pushIfUsable(cfg.primaryProvider, cfg.primaryModel);
  }
  pushIfUsable(cfg.backupProvider, cfg.backupModel);
  // Ensure any remaining configured provider can serve as failover
  for (const st of statuses.values()) {
    if (st.configured && !chain.some((c) => c.provider === st.id)) {
      chain.push({ provider: st.id, model: st.defaultModel });
    }
  }
  return chain;
}

async function callGeminiText(params: {
  model: string;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
  enableGoogleSearch?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return executeWithResilience({
    providerId: 'ai_gemini',
    label: `gemini:${params.model}`,
    timeoutMs: params.timeoutMs ?? 15_000,
    maxRetries: 0, // fail fast on 429/timeout so failover or fallback triggers immediately
    fn: async () => {
      const req: Record<string, unknown> = {
        model: params.model,
        system_instruction: params.systemInstruction,
        input: params.input,
        store: false,
      };
      if (params.enableGoogleSearch) {
        req.tools = [{ type: 'google_search' }];
      }
      if (params.jsonSchema) {
        req.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema: params.jsonSchema,
        };
      }
      const interaction = (await ai.interactions.create(req as never)) as {
        output_text?: string;
      };
      return (interaction.output_text || '').trim();
    },
  });
}

async function callOpenAiText(params: {
  model: string;
  systemInstruction: string;
  input: string;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured.');
  const body: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.input },
    ],
  };
  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }
  const resp = await fetchWithResilience('ai_openai', 'https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    timeoutMs: params.timeoutMs ?? 15_000,
    maxRetries: 1,
  });
  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return (data.choices?.[0]?.message?.content || '').trim();
}

export interface RoutedAiResult {
  ok: boolean;
  providerUsed: AiProviderId | null;
  modelUsed: string | null;
  text: string;
  failoverUsed: boolean;
  attempted: Array<{ provider: AiProviderId; model: string; error?: string }>;
  verificationNote?: string;
  error?: string;
}

/**
 * Routes a task across configured AI providers with circuit breakers and real failover.
 * Never fabricates responses when all configured providers fail or lack credentials.
 */
export async function runRoutedAiTask(params: {
  taskKind: AiTaskKind;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
  enableGoogleSearch?: boolean;
  timeoutMs?: number;
  forceDisabledProviders?: AiProviderId[];
}): Promise<RoutedAiResult> {
  const disabled = new Set(params.forceDisabledProviders || []);
  const route = selectRouteForTask(params.taskKind).filter((r) => !disabled.has(r.provider));
  const attempted: RoutedAiResult['attempted'] = [];

  if (route.length === 0) {
    return {
      ok: false,
      providerUsed: null,
      modelUsed: null,
      text: '',
      failoverUsed: false,
      attempted,
      error: 'No configured AI provider is currently enabled (configure GEMINI_API_KEY or OPENAI_API_KEY in Settings > Secrets).',
    };
  }

  for (let i = 0; i < route.length; i++) {
    const hop = route[i];
    const gate = isCircuitOpen(`ai_${hop.provider}`);
    if (gate.open) {
      attempted.push({
        provider: hop.provider,
        model: hop.model,
        error: `Skipped (circuit open, retry in ${gate.retryAfterSec}s): ${gate.reason || 'recent failure'}`,
      });
      continue;
    }
    try {
      let text = '';
      if (hop.provider === 'gemini') {
        text = await callGeminiText({
          model: hop.model,
          systemInstruction: params.systemInstruction,
          input: params.input,
          jsonSchema: params.jsonSchema,
          enableGoogleSearch: params.enableGoogleSearch,
          timeoutMs: params.timeoutMs,
        });
      } else if (hop.provider === 'openai') {
        text = await callOpenAiText({
          model: hop.model,
          systemInstruction: params.systemInstruction,
          input: params.input,
          jsonMode: Boolean(params.jsonSchema),
          timeoutMs: params.timeoutMs,
        });
      } else {
        throw new Error(`Provider adapter "${hop.provider}" is not active yet.`);
      }
      attempted.push({ provider: hop.provider, model: hop.model });
      return {
        ok: true,
        providerUsed: hop.provider,
        modelUsed: hop.model,
        text,
        failoverUsed: i > 0,
        attempted,
      };
    } catch (err) {
      attempted.push({
        provider: hop.provider,
        model: hop.model,
        error: err instanceof Error ? err.message.slice(0, 220) : String(err).slice(0, 220),
      });
    }
  }

  return {
    ok: false,
    providerUsed: null,
    modelUsed: null,
    text: '',
    failoverUsed: attempted.length > 1,
    attempted,
    error: attempted.map((a) => `${a.provider}/${a.model}: ${a.error}`).join(' | '),
  };
}
