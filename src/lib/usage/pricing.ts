// Real per-unit provider pricing, used to compute EXACT cost from
// exact usage (tokens/duration the provider actually returned) —
// not a round-number guess. USD rates are converted to INR at an
// approximate FX rate; update PRICING.usdToInr if it drifts far from
// reality.

import { CLAUDE_MODELS } from "../models";

export const PRICING = {
  usdToInr: 87,

  // Per-model Claude rates — three tiers now used across the app
  // (Haiku for high-frequency/low-complexity work, Sonnet as the
  // default, Opus for infrequent high-stakes reasoning). Keyed by the
  // exact model string sent to the API, so cost is computed from
  // whichever model actually ran, not a single assumed rate.
  anthropic: {
    [CLAUDE_MODELS.premium]: { inputPerMillionUsd: 5.0, outputPerMillionUsd: 25.0 },
    [CLAUDE_MODELS.standard]: { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 },
    [CLAUDE_MODELS.fast]: { inputPerMillionUsd: 1.0, outputPerMillionUsd: 5.0 },
  } as Record<string, { inputPerMillionUsd: number; outputPerMillionUsd: number }>,

  // Anthropic's web search tool: $10 per 1,000 searches, billed on top of
  // the tokens the search results add. Not in token usage — until
  // 2026-09-19 it wasn't logged at all, so the log undercounted every
  // web-search feature against the real bill.
  anthropicWebSearch: {
    perSearchUsd: 0.01,
  },

  // Vapi — ~$0.09/minute blended cost, as shown on the actual Vapi
  // dashboard for the assistant/voice/model combination in use.
  vapi: {
    perMinuteUsd: 0.09,
  },

  // Gemini 2.5 Flash Image ("nano-banana") — standard tier. Google
  // bills this per output image (1290 tokens at $30/million output
  // tokens for images up to 1024x1024), published as a flat $0.039/image.
  geminiImage: {
    perImageUsd: 0.039,
  },

  // Gemini 3.8 Flash reading a WhatsApp voice note (29 Nov 2026 — 2.5
  // Flash was retired for new users). Per token. Sources checked 29 Nov
  // 2026 put audio input at $0.75/million and output at $3.75/million,
  // introductory until 31 Dec 2026 with an increase after that they don't
  // agree on. Input is kept at $1.00 — above every figure seen, so the log
  // never undercounts. Tokens come from the response's own usageMetadata.
  geminiAudio: {
    inputPerMillionUsd: 1.0,
    outputPerMillionUsd: 3.75,
  },

  // Veo 3.1, standard tier, 720p/1080p — $0.40/second. This app's Veo
  // calls don't set an explicit duration, so Veo generates its default
  // clip length (8s, same fixed length Runway's adapter requests too).
  veo: {
    perSecondUsd: 0.4,
    defaultDurationSeconds: 8,
  },

  // ElevenLabs text-to-speech, pay-as-you-go API pricing for the
  // eleven_multilingual_v2 model — $0.10 per 1,000 characters, same
  // rate across subscription tiers.
  elevenlabs: {
    perThousandCharsUsd: 0.1,
  },

  // Perplexity Sonar API — used only for COMPLEX/DEEP research (see
  // researchRouter.ts). Verified 2026-08-22 from docs.perplexity.ai,
  // cross-checked against independent trackers, seeded into
  // provider_costs (migration 145) as the durable record; these
  // in-code constants are the fast-path copy, kept manually in sync
  // rather than read from the DB on every call — Option A, confirmed:
  // prices change rarely enough that a DB round-trip on every AI call
  // isn't worth it.
  perplexity: {
    sonarPro: {
      inputPerMillionUsd: 3.0,
      outputPerMillionUsd: 15.0,
      // Real fee genuinely varies $6-$14/1,000 requests by
      // search_context_size (low/medium/high) — this app doesn't set
      // an explicit context size, so the TOP of that range is used
      // deliberately, to never undercharge.
      perRequestUsd: 0.014,
    },
    sonarDeepResearch: {
      inputPerMillionUsd: 2.0,
      // Deep Research separately bills $8/M base output, +$2/M
      // citation tokens, +$3/M reasoning tokens — not representable
      // from a single completion's input/output token counts alone.
      // Approximated by billing all output at the higher $3/M
      // reasoning rate, a deliberate overestimate. No call site uses
      // this model yet (see researchRouter.ts) — revisit if/when Deep
      // Research is wired to a real feature.
      outputPerMillionUsd: 3.0,
      perSearchUsd: 0.005,
    },
  },
};

/**
 * Prompt caching multipliers, applied to a model's own input rate.
 *
 * Writing a cache entry costs a quarter more than sending the tokens
 * plainly; reading one costs a tenth. That is why a cached prefix has to
 * be read at least twice to be worth creating — and why pricing a read
 * at the full input rate, as this function did before the chat's tool
 * block was cached, would have hidden the entire saving.
 */
export const CACHE_MULTIPLIER = { write: 1.25, read: 0.1 } as const;

export function costOfClaudeCallInr(
  inputTokens: number,
  outputTokens: number,
  model: string = CLAUDE_MODELS.standard,
  cache: { creationTokens?: number; readTokens?: number } = {}
): number {
  const rate = PRICING.anthropic[model] ?? PRICING.anthropic[CLAUDE_MODELS.standard];
  const perInputToken = rate.inputPerMillionUsd / 1_000_000;
  const usd =
    inputTokens * perInputToken +
    (outputTokens / 1_000_000) * rate.outputPerMillionUsd +
    (cache.creationTokens ?? 0) * perInputToken * CACHE_MULTIPLIER.write +
    (cache.readTokens ?? 0) * perInputToken * CACHE_MULTIPLIER.read;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

export function costOfWebSearchesInr(searches: number): number {
  return Math.round(searches * PRICING.anthropicWebSearch.perSearchUsd * PRICING.usdToInr * 10000) / 10000;
}

/** What one Messages API reply cost: its tokens, plus any web searches it ran. */
export function costOfClaudeResponseInr(usage: any, model: string = CLAUDE_MODELS.standard): number {
  const tokens = costOfClaudeCallInr(usage?.input_tokens ?? 0, usage?.output_tokens ?? 0, model);
  return Math.round((tokens + costOfWebSearchesInr(Number(usage?.server_tool_use?.web_search_requests ?? 0))) * 10000) / 10000;
}

export function costOfVapiCallInr(durationSeconds: number): number {
  const minutes = durationSeconds / 60;
  const usd = minutes * PRICING.vapi.perMinuteUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

// What a business is billed for calling minutes beyond their plan's
// free allowance — the real Vapi cost per minute plus plan_limits'
// calling_margin_inr per minute (migration 079).
export function costOfCallingOverageInr(extraMinutes: number, marginInrPerMinute: number): number {
  const vapiCostInr = extraMinutes * PRICING.vapi.perMinuteUsd * PRICING.usdToInr;
  const margin = extraMinutes * marginInrPerMinute;
  return Math.round((vapiCostInr + margin) * 10000) / 10000;
}

export function costOfGeminiImageInr(imageCount: number = 1): number {
  const usd = imageCount * PRICING.geminiImage.perImageUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

export function costOfGeminiAudioInr(inputTokens: number, outputTokens: number): number {
  const rate = PRICING.geminiAudio;
  const usd = (Math.max(0, inputTokens) / 1_000_000) * rate.inputPerMillionUsd + (Math.max(0, outputTokens) / 1_000_000) * rate.outputPerMillionUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

export function costOfVeoVideoInr(durationSeconds: number = PRICING.veo.defaultDurationSeconds): number {
  const usd = durationSeconds * PRICING.veo.perSecondUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

export function costOfElevenLabsInr(characterCount: number): number {
  const usd = (characterCount / 1000) * PRICING.elevenlabs.perThousandCharsUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}

export function costOfPerplexityCallInr(inputTokens: number, outputTokens: number, model: "sonar-pro" | "sonar-deep-research" = "sonar-pro"): number {
  if (model === "sonar-deep-research") {
    const rate = PRICING.perplexity.sonarDeepResearch;
    const usd = (inputTokens / 1_000_000) * rate.inputPerMillionUsd + (outputTokens / 1_000_000) * rate.outputPerMillionUsd + rate.perSearchUsd;
    return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
  }
  const rate = PRICING.perplexity.sonarPro;
  const usd = (inputTokens / 1_000_000) * rate.inputPerMillionUsd + (outputTokens / 1_000_000) * rate.outputPerMillionUsd + rate.perRequestUsd;
  return Math.round(usd * PRICING.usdToInr * 10000) / 10000;
}
